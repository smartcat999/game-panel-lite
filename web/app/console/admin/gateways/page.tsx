"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowLeft,
  Globe,
  KeyRound,
  LayoutGrid,
  List,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { LogIcon } from "../../../components/console/icons";
import { useConsole } from "../../ConsoleProvider";
import {
  GatewayMetricsCard,
  GatewayMetricsModal,
  GatewayStatusBadge,
} from "../../../components/console/admin/GatewayCharts";
import { validateName } from "../../../components/console/admin/validation";
import { openFloatingToolbox } from "../../../components/console/FloatingToolbox";
import { formatRateBytes, relativeTime } from "../../lib/format";
import { tenantRoute, tenantServerRoute } from "../../lib/routes";
import { errorMessage } from "../../lib/session";
import { patchUrlParams, readUrlEnum, readUrlParam } from "../../lib/urlState";
import { subscribeResourceWatch } from "../../lib/ws";
import type {
  ExposureItem,
  GatewayItem,
  GatewayMetricSample,
  GatewayMetricsResponse,
  GatewayProvider,
  KubeList,
  RelayLeaseItem,
} from "../../lib/types";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  Mono,
  MoreMenu,
  PageHeader,
  PageTabs,
  Segmented,
  Select,
  Skeleton,
  Switch,
  focusRing,
} from "../../../components/console/ui";

const GATEWAY_VIEW_KEY = "gp_console_gateway_view";
type ViewMode = "cards" | "table";
type ProviderFilter = "all" | "direct" | "envoy" | "cloudlb";
type GatewayDetailTab = "overview" | "mappings" | "nodes" | "settings";

const PROVIDER_META: Record<GatewayProvider, { label: string; regionPlaceholder: string }> = {
  direct: { label: "节点直连", regionPlaceholder: "选填" },
  envoy: { label: "Envoy 边缘转发", regionPlaceholder: "选填" },
  "tencent-clb": { label: "腾讯云负载均衡", regionPlaceholder: "ap-shanghai" },
  "aliyun-nlb": { label: "阿里云负载均衡", regionPlaceholder: "cn-shanghai" },
};

function providerLabel(provider: GatewayProvider): string {
  return PROVIDER_META[provider]?.label || provider;
}

function validateAddress(v: string): string {
  const s = v.trim();
  if (!s) return "请填写公网连接域名或 IP";
  if (/[\s/\\]/.test(s)) return "连接地址不能包含空格或斜杠";
  return "";
}

function validatePortBounds(minRaw: string, maxRaw: string): string {
  if (!/^\d+$/.test(minRaw.trim()) || !/^\d+$/.test(maxRaw.trim())) {
    return "端口范围需填写整数（1024–65535）";
  }
  const min = parseInt(minRaw.trim(), 10);
  const max = parseInt(maxRaw.trim(), 10);
  if (min < 1024 || max > 65535 || min > max) {
    return "端口范围需满足 1024 ≤ 起始端口 ≤ 结束端口 ≤ 65535";
  }
  return "";
}

function validateMaxPorts(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (!/^\d+$/.test(s)) return "端口上限需填写非负整数，留空表示不限";
  return "";
}

function validateDurationField(raw: string, label: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (!/^\d+(?:ms|s|m|h)$/.test(s)) return `${label}需填写合法时长（如 5s 或 60s）`;
  return "";
}

function validateRelayEndpoint(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (!/^wss?:\/\/\S+$/i.test(s)) return "中继接入地址需以 ws:// 或 wss:// 开头且不含空格";
  return "";
}

function validateRelayPortBounds(
  relayMinRaw: string,
  relayMaxRaw: string,
  gwProvider: GatewayProvider,
  gwMinRaw: string,
  gwMaxRaw: string,
): string {
  const baseErr = validatePortBounds(relayMinRaw, relayMaxRaw);
  if (baseErr) return `中继${baseErr}`;
  if (gwProvider === "direct") return "";
  const rMin = parseInt(relayMinRaw.trim(), 10);
  const rMax = parseInt(relayMaxRaw.trim(), 10);
  const gMin = parseInt(gwMinRaw.trim(), 10);
  const gMax = parseInt(gwMaxRaw.trim(), 10);
  if (Number.isFinite(gMin) && Number.isFinite(gMax) && rMin <= gMax && gMin <= rMax) {
    return `中继端口范围（${rMin}–${rMax}）不能与接入端口范围（${gMin}–${gMax}）重叠`;
  }
  return "";
}

const DEFAULT_RELAY_IMAGE =
  "registry.cn-hangzhou.aliyuncs.com/gamepanel-lite/gamepanel-relay-server:latest";

function defaultXdsEndpoint(): string {
  if (typeof window === "undefined") return "127.0.0.1:18000";
  const host = window.location.hostname || "127.0.0.1";
  return host.includes(":") ? `[${host}]:18000` : `${host}:18000`;
}

function defaultApiEndpoint(): string {
  if (typeof window === "undefined") return "http://127.0.0.1:8080";
  return window.location.origin;
}

function parseRelayListenPort(endpoint?: string): number {
  const raw = (endpoint || "").trim();
  if (!raw) return 18443;
  try {
    const parsed = new URL(raw);
    if (parsed.port) {
      const n = parseInt(parsed.port, 10);
      if (Number.isFinite(n) && n >= 1 && n <= 65535) return n;
    }
    return parsed.protocol === "wss:" ? 443 : 18443;
  } catch {
    return 18443;
  }
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, "'\"'\"'")}'`;
}

function parseXdsEndpoint(raw: string): { host: string; port: number } {
  const s = raw.trim().replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
  if (!s) return { host: "127.0.0.1", port: 18000 };
  if (s.startsWith("[")) {
    const end = s.indexOf("]");
    if (end > 0) {
      const host = s.slice(1, end);
      const port = parseInt(s.slice(end + 1).replace(/^:/, ""), 10);
      return { host: host || "::1", port: Number.isFinite(port) && port > 0 && port <= 65535 ? port : 18000 };
    }
  }
  const colonIdx = s.lastIndexOf(":");
  if (colonIdx > 0 && s.indexOf(":") === colonIdx) {
    const host = s.slice(0, colonIdx).trim();
    const port = parseInt(s.slice(colonIdx + 1), 10);
    return {
      host: host || "127.0.0.1",
      port: Number.isFinite(port) && port > 0 && port <= 65535 ? port : 18000,
    };
  }
  return { host: s, port: 18000 };
}

function buildGatewayDockerCommand(opts: {
  gatewayName: string;
  provider: GatewayProvider;
  xdsEndpointRaw: string;
  apiEndpointRaw: string;
  token: string;
  relay?: GatewayItem["relay"];
}): string {
  const { gatewayName, provider, xdsEndpointRaw, apiEndpointRaw, token, relay } = opts;
  const parts: string[] = [
    "sudo sysctl -w net.core.rmem_max=16777216 net.core.wmem_max=16777216 >/dev/null 2>&1 || true",
  ];
  if (provider === "envoy") {
    const { host, port } = parseXdsEndpoint(xdsEndpointRaw);
    const bootstrap = {
      node: { id: gatewayName, cluster: "gamepanel-gateway" },
      admin: { address: { socket_address: { address: "127.0.0.1", port_value: 9901 } } },
      overload_manager: {
        refresh_interval: "0.25s",
        resource_monitors: [
          {
            name: "envoy.resource_monitors.global_downstream_max_connections",
            typed_config: {
              "@type": "type.googleapis.com/envoy.extensions.resource_monitors.downstream_connections.v3.DownstreamConnectionsConfig",
              max_active_downstream_connections: 50000,
            },
          },
        ],
      },
      stats_flush_interval: "10s",
      stats_sinks: [
        {
          name: "envoy.stat_sinks.metrics_service",
          typed_config: {
            "@type": "type.googleapis.com/envoy.config.metrics.v3.MetricsServiceConfig",
            transport_api_version: "V3",
            grpc_service: {
              envoy_grpc: { cluster_name: "xds_cluster" },
              initial_metadata: [{ key: "authorization", value: `Bearer ${token}` }],
            },
          },
        },
      ],
      dynamic_resources: {
        ads_config: {
          api_type: "GRPC",
          transport_api_version: "V3",
          grpc_services: [
            {
              envoy_grpc: { cluster_name: "xds_cluster" },
              initial_metadata: [{ key: "authorization", value: `Bearer ${token}` }],
            },
          ],
        },
        cds_config: { ads: {}, resource_api_version: "V3" },
        lds_config: { ads: {}, resource_api_version: "V3" },
      },
      static_resources: {
        clusters: [
          {
            name: "xds_cluster",
            type: "STRICT_DNS",
            connect_timeout: "5s",
            lb_policy: "ROUND_ROBIN",
            typed_extension_protocol_options: {
              "envoy.extensions.upstreams.http.v3.HttpProtocolOptions": {
                "@type": "type.googleapis.com/envoy.extensions.upstreams.http.v3.HttpProtocolOptions",
                explicit_http_config: { http2_protocol_options: {} },
              },
            },
            load_assignment: {
              cluster_name: "xds_cluster",
              endpoints: [
                {
                  lb_endpoints: [
                    {
                      endpoint: {
                        address: { socket_address: { address: host, port_value: port } },
                      },
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    };
    parts.push(
      `(docker rm -f gamepanel-gateway-${gatewayName} >/dev/null 2>&1 || true)`,
      `docker run -d --name gamepanel-gateway-${gatewayName} --restart unless-stopped --network host ` +
        `envoyproxy/envoy:v1.32-latest --concurrency 4 --component-log-level misc:error --config-yaml ${shellQuote(JSON.stringify(bootstrap))}`,
    );
  }
  if (relay?.enabled) {
    const relayPort = parseRelayListenPort(relay.endpoint);
    const apiUrl = apiEndpointRaw.trim().replace(/\/+$/, "") || defaultApiEndpoint();
    parts.push(
      `docker pull ${DEFAULT_RELAY_IMAGE}`,
      `(docker rm -f gamepanel-relay-${gatewayName} >/dev/null 2>&1 || true)`,
      `docker run -d --name gamepanel-relay-${gatewayName} --restart unless-stopped --network host ` +
        `-e GP_RELAY_LISTEN=0.0.0.0:${relayPort} ` +
        `-e GP_RELAY_BIND_HOST=0.0.0.0 ` +
        `-e GP_RELAY_CONTROL_PLANE_URL=${shellQuote(apiUrl)} ` +
        `-e GP_RELAY_GATEWAY_NAME=${shellQuote(gatewayName)} ` +
        `-e GP_RELAY_GATEWAY_TOKEN=${shellQuote(token)} ` +
        DEFAULT_RELAY_IMAGE,
    );
  }
  return parts.join(" && ");
}

function exposurePhaseMeta(phase?: string): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  switch (phase) {
    case "Programmed":
      return { label: "已生效", tone: "success" };
    case "Pending":
      return { label: "同步中", tone: "warning" };
    case "Releasing":
      return { label: "回收中", tone: "neutral" };
    case "Failed":
      return { label: "同步失败", tone: "danger" };
    default:
      return { label: phase || "—", tone: "neutral" };
  }
}

function defaultRelayEndpointFor(address: string): string {
  const addr = address.trim();
  return addr ? `ws://${addr}:18443/relay/v1/connect` : "";
}

function customRelayEndpointOf(gw: GatewayItem): string {
  const ep = (gw.relay?.endpoint || "").trim();
  if (!ep || ep === defaultRelayEndpointFor(gw.address || "")) return "";
  return ep;
}

function CardStat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] text-[#8A90A6]">{label}</div>
      <div className="mt-0.5 truncate text-sm text-[#14161F]">{children}</div>
    </div>
  );
}

export default function AdminGatewaysPage() {
  const { gateways: ctxGateways, nodes, instances, token, loading, setTenant, apiFetch, toast, reload } =
    useConsole();
  const router = useRouter();

  const [liveGateways, setLiveGateways] = useState<GatewayItem[]>([]);
  const [clusterExposures, setClusterExposures] = useState<ExposureItem[]>([]);
  const [clusterRelays, setClusterRelays] = useState<RelayLeaseItem[]>([]);
  const [filter, setFilter] = useState<ProviderFilter>("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ViewMode>("cards");

  const [selectedGatewayName, setSelectedGatewayName] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<GatewayDetailTab>("overview");
  const [urlHydrated, setUrlHydrated] = useState(false);

  const [metricsGateway, setMetricsGateway] = useState<GatewayItem | null>(null);
  const [metricsWindow, setMetricsWindow] = useState<"15m" | "1h" | "6h">("15m");
  const [metricsSamples, setMetricsSamples] = useState<GatewayMetricSample[]>([]);
  const [metricsLoading, setMetricsLoading] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTarget, setEditingTarget] = useState<GatewayItem | null>(null);
  const [formName, setFormName] = useState("");
  const [formProvider, setFormProvider] = useState<GatewayProvider>("direct");
  const [formAddress, setFormAddress] = useState("");
  const [formRegion, setFormRegion] = useState("");
  const [formPortMin, setFormPortMin] = useState("20000");
  const [formPortMax, setFormPortMax] = useState("40000");
  const [formMaxPorts, setFormMaxPorts] = useState("");
  const [formConnectTimeout, setFormConnectTimeout] = useState("");
  const [formUdpIdleTimeout, setFormUdpIdleTimeout] = useState("");
  const [formLoadBalancerId, setFormLoadBalancerId] = useState("");
  const [formVpcId, setFormVpcId] = useState("");
  const [formRelayEnabled, setFormRelayEnabled] = useState(false);
  const [formRelayEndpoint, setFormRelayEndpoint] = useState("");
  const [formRelayPortMin, setFormRelayPortMin] = useState("30001");
  const [formRelayPortMax, setFormRelayPortMax] = useState("39999");
  const [formDisabled, setFormDisabled] = useState(false);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [blurred, setBlurred] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  const [toggleTarget, setToggleTarget] = useState<GatewayItem | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GatewayItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [rotateTarget, setRotateTarget] = useState<GatewayItem | null>(null);
  const [tokenBusy, setTokenBusy] = useState<string | null>(null);
  const [issued, setIssued] = useState<{
    gateway: string;
    provider: GatewayProvider;
    token: string;
    portMin?: number;
    portMax?: number;
    relay?: GatewayItem["relay"];
  } | null>(null);
  const [xdsEndpoint, setXdsEndpoint] = useState(() => defaultXdsEndpoint());
  const [apiEndpoint, setApiEndpoint] = useState(() => defaultApiEndpoint());

  const nameErrId = useId();
  const addrErrId = useId();
  const regionErrId = useId();
  const lbErrId = useId();
  const vpcErrId = useId();
  const portsErrId = useId();
  const maxPortsErrId = useId();
  const connTimeoutErrId = useId();
  const udpIdleErrId = useId();
  const relayEndpointErrId = useId();
  const relayPortsErrId = useId();

  const gateways = liveGateways.length > 0 ? liveGateways : ctxGateways;
  const selectedGateway = useMemo(
    () => gateways.find((g) => g.metadata.name === selectedGatewayName) || null,
    [gateways, selectedGatewayName],
  );

  useEffect(() => {
    const urlProvider = readUrlEnum<ProviderFilter>(
      "provider",
      ["all", "direct", "envoy", "cloudlb"],
      "all",
    );
    if (urlProvider !== "all") setFilter(urlProvider);

    const urlView = readUrlParam("view");
    if (urlView === "cards" || urlView === "table") {
      setView(urlView);
      return;
    }
    try {
      const saved = window.localStorage.getItem(GATEWAY_VIEW_KEY);
      if (saved === "cards" || saved === "table") setView(saved);
    } catch {
      // ignore storage errors
    }
  }, []);

  const changeFilter = (next: ProviderFilter) => {
    setFilter(next);
    patchUrlParams({ provider: next === "all" ? null : next });
  };

  const changeView = (v: ViewMode) => {
    setView(v);
    try {
      window.localStorage.setItem(GATEWAY_VIEW_KEY, v);
    } catch {
      // ignore storage errors
    }
    patchUrlParams({ view: v === "cards" ? null : v });
  };

  const syncGatewayUrl = useCallback((gwName: string | null, tab?: GatewayDetailTab | null) => {
    patchUrlParams({
      gateway: gwName || null,
      tab: gwName && tab && tab !== "overview" ? tab : null,
    });
  }, []);

  const loadGatewaySnapshots = useCallback(async () => {
    try {
      const [gwRes, expRes, relayRes] = await Promise.all([
        apiFetch("/apis/core.gamepanel.io/v1/gateways?limit=200"),
        apiFetch("/apis/core.gamepanel.io/v1/exposures?limit=500"),
        apiFetch("/apis/core.gamepanel.io/v1/relayleases?limit=500"),
      ]);
      if (gwRes.ok) {
        const list = (await gwRes.json()) as KubeList<GatewayItem>;
        setLiveGateways(list.items || []);
      }
      if (expRes.ok) {
        const list = (await expRes.json()) as KubeList<ExposureItem>;
        setClusterExposures(list.items || []);
      }
      if (relayRes.ok) {
        const list = (await relayRes.json()) as KubeList<RelayLeaseItem>;
        setClusterRelays(list.items || []);
      }
    } catch {
      // Best-effort hydration
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadGatewaySnapshots();
    const id = window.setInterval(() => {
      void loadGatewaySnapshots();
    }, 15000);
    return () => window.clearInterval(id);
  }, [loadGatewaySnapshots]);

  useEffect(() => {
    if (!token) return;
    const stopGw = subscribeResourceWatch<GatewayItem>({
      path: "/apis/core.gamepanel.io/v1/gateways",
      token,
      onReconnect: () => void loadGatewaySnapshots(),
      onEvent: () => void loadGatewaySnapshots(),
    });
    const stopExp = subscribeResourceWatch<ExposureItem>({
      path: "/apis/core.gamepanel.io/v1/exposures",
      token,
      onReconnect: () => void loadGatewaySnapshots(),
      onEvent: (ev) => {
        const obj = ev.object;
        const key = `${obj?.metadata?.tenant || ""}/${obj?.metadata?.name || ""}`;
        if (!obj?.metadata?.name) return;
        setClusterExposures((prev) => {
          if (ev.type === "DELETED") {
            return prev.filter((x) => `${x.metadata.tenant || ""}/${x.metadata.name}` !== key);
          }
          const idx = prev.findIndex((x) => `${x.metadata.tenant || ""}/${x.metadata.name}` === key);
          if (idx === -1) return [obj, ...prev];
          const next = [...prev];
          next[idx] = obj;
          return next;
        });
      },
    });
    return () => {
      stopGw();
      stopExp();
    };
  }, [token, loadGatewaySnapshots]);

  const loadGatewayMetrics = useCallback(
    async (gwName: string, win: "15m" | "1h" | "6h") => {
      setMetricsLoading(true);
      try {
        const res = await apiFetch(
          `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(gwName)}/metrics?window=${win}`,
        );
        if (!res.ok) return;
        const body = (await res.json().catch(() => ({}))) as Partial<GatewayMetricsResponse>;
        setMetricsSamples(Array.isArray(body.samples) ? body.samples : []);
      } finally {
        setMetricsLoading(false);
      }
    },
    [apiFetch],
  );

  const activeMetricsGatewayName =
    metricsGateway?.metadata.name ||
    (selectedGateway &&
    (selectedGateway.provider === "envoy" || Boolean(selectedGateway.relay?.enabled)) &&
    detailTab === "overview"
      ? selectedGateway.metadata.name
      : null);

  useEffect(() => {
    if (!activeMetricsGatewayName) return;
    void loadGatewayMetrics(activeMetricsGatewayName, metricsWindow);
    const id = window.setInterval(() => {
      void loadGatewayMetrics(activeMetricsGatewayName, metricsWindow);
    }, 10000);
    return () => window.clearInterval(id);
  }, [activeMetricsGatewayName, metricsWindow, loadGatewayMetrics]);

  const populateFormFields = useCallback((gw: GatewayItem) => {
    setFormName(gw.metadata.name);
    setFormProvider(gw.provider);
    setFormAddress(gw.address);
    setFormRegion(gw.region || gw.parameters?.region || gw.parameters?.regionId || "");
    setFormPortMin(gw.portRange?.min ? String(gw.portRange.min) : "20000");
    setFormPortMax(gw.portRange?.max ? String(gw.portRange.max) : "40000");
    setFormMaxPorts(gw.maxPorts !== undefined && gw.maxPorts !== null ? String(gw.maxPorts) : "");
    setFormConnectTimeout(gw.parameters?.connectTimeout || "");
    setFormUdpIdleTimeout(gw.parameters?.udpIdleTimeout || "");
    setFormLoadBalancerId(gw.parameters?.loadBalancerId || "");
    setFormVpcId(gw.parameters?.vpcId || "");
    setFormRelayEnabled(Boolean(gw.relay?.enabled));
    setFormRelayEndpoint(customRelayEndpointOf(gw));
    const fallbackRelayMin = gw.portRange?.max && gw.portRange.max >= 30000 && gw.portRange.max < 39999
      ? gw.portRange.max + 1
      : 30001;
    setFormRelayPortMin(gw.relay?.portRange?.min ? String(gw.relay.portRange.min) : String(fallbackRelayMin));
    setFormRelayPortMax(gw.relay?.portRange?.max ? String(gw.relay.portRange.max) : "39999");
    setFormDisabled(Boolean(gw.disabled));
    setDirty({});
    setBlurred({});
    setSubmitted(false);
  }, []);

  useEffect(() => {
    if (urlHydrated || gateways.length === 0 || typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const urlGw = sp.get("gateway");
    const urlTab = sp.get("tab") as GatewayDetailTab | null;
    setUrlHydrated(true);
    if (!urlGw) return;
    const matched = gateways.find((g) => g.metadata.name === urlGw);
    if (matched) {
      const validTab: GatewayDetailTab =
        urlTab === "mappings" || urlTab === "nodes" || urlTab === "settings" ? urlTab : "overview";
      setSelectedGatewayName(matched.metadata.name);
      setDetailTab(validTab);
      populateFormFields(matched);
    }
  }, [gateways, populateFormFields, urlHydrated]);

  const usageByGateway = useMemo(() => {
    const map = new Map<string, { nodes: number; exposures: number; ports: number }>();
    const ensure = (gw: string) => {
      let cur = map.get(gw);
      if (!cur) {
        cur = { nodes: 0, exposures: 0, ports: 0 };
        map.set(gw, cur);
      }
      return cur;
    };
    for (const n of nodes) {
      const gwName = n.spec?.gatewayName?.trim();
      if (gwName) ensure(gwName).nodes += 1;
    }
    for (const e of clusterExposures) {
      const gwName = e.spec?.gatewayName?.trim();
      if (!gwName) continue;
      const entry = ensure(gwName);
      entry.exposures += 1;
      entry.ports += e.spec?.ports?.length || 0;
    }
    return map;
  }, [nodes, clusterExposures]);

  const filteredGateways = useMemo(() => {
    const q = query.trim().toLowerCase();
    return gateways.filter((g) => {
      if (filter === "direct" && g.provider !== "direct") return false;
      if (filter === "envoy" && g.provider !== "envoy") return false;
      if (filter === "cloudlb" && g.provider !== "tencent-clb" && g.provider !== "aliyun-nlb") return false;
      if (!q) return true;
      return (
        g.metadata.name.toLowerCase().includes(q) ||
        g.address.toLowerCase().includes(q) ||
        (g.region || "").toLowerCase().includes(q)
      );
    });
  }, [gateways, filter, query]);

  const connectedEnvoyCount = useMemo(
    () => gateways.filter((g) => !g.disabled && g.provider === "envoy" && (g.runtime?.connectedReplicas ?? 0) > 0).length,
    [gateways],
  );
  const enabledCount = useMemo(() => gateways.filter((g) => !g.disabled).length, [gateways]);

  function openCreate() {
    setEditingTarget(null);
    setFormName("");
    setFormProvider("direct");
    setFormAddress("");
    setFormRegion("");
    setFormPortMin("20000");
    setFormPortMax("40000");
    setFormMaxPorts("");
    setFormConnectTimeout("");
    setFormUdpIdleTimeout("");
    setFormLoadBalancerId("");
    setFormVpcId("");
    setFormRelayEnabled(false);
    setFormRelayEndpoint("");
    setFormRelayPortMin("30001");
    setFormRelayPortMax("39999");
    setFormDisabled(false);
    setDirty({});
    setBlurred({});
    setSubmitted(false);
    setModalOpen(true);
  }

  function openEdit(gw: GatewayItem) {
    setEditingTarget(gw);
    populateFormFields(gw);
    setModalOpen(true);
  }

  function openGatewayDetail(gw: GatewayItem, initialTab: GatewayDetailTab = "overview") {
    setSelectedGatewayName(gw.metadata.name);
    setDetailTab(initialTab);
    populateFormFields(gw);
    syncGatewayUrl(gw.metadata.name, initialTab);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const activeEditTarget = selectedGateway && detailTab === "settings" ? selectedGateway : editingTarget;
  const isCloudLB = formProvider === "tencent-clb" || formProvider === "aliyun-nlb";
  const nameErr = activeEditTarget ? "" : validateName(formName, "接入名称");
  const addrErr = validateAddress(formAddress);
  const regionErr = isCloudLB && !formRegion.trim() ? "请填写云负载均衡所在地域" : "";
  const lbErr = isCloudLB && !formLoadBalancerId.trim() ? "请填写负载均衡实例 ID" : "";
  const vpcErr = formProvider === "aliyun-nlb" && !formVpcId.trim() ? "请填写专有网络 VPC ID" : "";
  const portsErr = formProvider === "direct" ? "" : validatePortBounds(formPortMin, formPortMax);
  const maxPortsErr = formProvider === "direct" ? "" : validateMaxPorts(formMaxPorts);
  const connTimeoutErr = formProvider === "envoy" ? validateDurationField(formConnectTimeout, "连接超时") : "";
  const udpIdleErr = formProvider === "envoy" ? validateDurationField(formUdpIdleTimeout, "UDP 会话超时") : "";
  const relayEndpointErr = formRelayEnabled ? validateRelayEndpoint(formRelayEndpoint) : "";
  const relayPortsErr = formRelayEnabled
    ? validateRelayPortBounds(formRelayPortMin, formRelayPortMax, formProvider, formPortMin, formPortMax)
    : "";

  const showErrFor = (key: string, err: string) => Boolean(err && ((dirty[key] && blurred[key]) || submitted));
  const showNameErr = showErrFor("name", nameErr);
  const showAddrErr = showErrFor("address", addrErr);
  const showRegionErr = showErrFor("region", regionErr);
  const showLbErr = showErrFor("lbId", lbErr);
  const showVpcErr = showErrFor("vpcId", vpcErr);
  const showPortsErr = Boolean(
    portsErr && ((dirty.portMin && blurred.portMin) || (dirty.portMax && blurred.portMax) || submitted),
  );
  const showMaxPortsErr = showErrFor("maxPorts", maxPortsErr);
  const showConnTimeoutErr = showErrFor("connectTimeout", connTimeoutErr);
  const showUdpIdleErr = showErrFor("udpIdleTimeout", udpIdleErr);
  const showRelayEndpointErr = showErrFor("relayEndpoint", relayEndpointErr);
  const showRelayPortsErr = Boolean(
    relayPortsErr && ((dirty.relayPortMin && blurred.relayPortMin) || (dirty.relayPortMax && blurred.relayPortMax) || submitted),
  );

  const editingUsage = activeEditTarget ? usageByGateway.get(activeEditTarget.metadata.name) : undefined;
  const providerLocked = Boolean(editingUsage && (editingUsage.nodes > 0 || editingUsage.exposures > 0));

  function hasGatewayFormChanges(target: GatewayItem | null, checkDisabled: boolean): boolean {
    if (!target) return true;
    if (formProvider !== target.provider) return true;
    if (formAddress.trim() !== (target.address || "").trim()) return true;
    const origRegion = (target.region || target.parameters?.region || target.parameters?.regionId || "").trim();
    if (formRegion.trim() !== origRegion) return true;
    if (checkDisabled && formDisabled !== Boolean(target.disabled)) return true;
    if (formProvider !== "direct") {
      const origPortMin = target.portRange?.min ? String(target.portRange.min) : "20000";
      const origPortMax = target.portRange?.max ? String(target.portRange.max) : "40000";
      const origMaxPorts =
        target.maxPorts !== undefined && target.maxPorts !== null ? String(target.maxPorts) : "";
      if (
        formPortMin.trim() !== origPortMin ||
        formPortMax.trim() !== origPortMax ||
        formMaxPorts.trim() !== origMaxPorts
      ) {
        return true;
      }
    }
    if (formProvider === "envoy") {
      if (formConnectTimeout.trim() !== (target.parameters?.connectTimeout || "").trim()) return true;
      if (formUdpIdleTimeout.trim() !== (target.parameters?.udpIdleTimeout || "").trim()) return true;
    } else if (formProvider === "tencent-clb") {
      if (formLoadBalancerId.trim() !== (target.parameters?.loadBalancerId || "").trim()) return true;
    } else if (formProvider === "aliyun-nlb") {
      if (formLoadBalancerId.trim() !== (target.parameters?.loadBalancerId || "").trim()) return true;
      if (formVpcId.trim() !== (target.parameters?.vpcId || "").trim()) return true;
    }
    const origRelayEnabled = Boolean(target.relay?.enabled);
    if (formRelayEnabled !== origRelayEnabled) return true;
    if (formRelayEnabled) {
      if (formRelayEndpoint.trim() !== customRelayEndpointOf(target)) return true;
      const origRelayMin = target.relay?.portRange?.min ? String(target.relay.portRange.min) : "30001";
      const origRelayMax = target.relay?.portRange?.max ? String(target.relay.portRange.max) : "39999";
      if (formRelayPortMin.trim() !== origRelayMin || formRelayPortMax.trim() !== origRelayMax) return true;
    }
    return false;
  }

  function closeEditModal() {
    if (saving) return;
    setModalOpen(false);
    if (selectedGateway) {
      populateFormFields(selectedGateway);
    }
  }

  async function submitGatewayForm(e: FormEvent, target: GatewayItem | null, closeModalAfter: boolean) {
    e.preventDefault();
    setSubmitted(true);
    const firstInvalidId = [
      nameErr ? "gw-name" : "",
      addrErr ? "gw-address" : "",
      regionErr ? "gw-region" : "",
      lbErr ? "gw-lb-id" : "",
      vpcErr ? "gw-vpc-id" : "",
      portsErr ? "gw-port-min" : "",
      maxPortsErr ? "gw-max-ports" : "",
      connTimeoutErr ? "gw-connect-timeout" : "",
      udpIdleErr ? "gw-udp-idle-timeout" : "",
      relayEndpointErr ? (closeModalAfter ? "gw-modal-relay-endpoint" : "gw-relay-endpoint") : "",
      relayPortsErr ? (closeModalAfter ? "gw-modal-relay-port-min" : "gw-relay-port-min") : "",
    ].find(Boolean);
    if (firstInvalidId) {
      document.getElementById(firstInvalidId)?.focus();
      return;
    }

    const payload: Record<string, unknown> = {
      ...(target || {}),
      apiVersion: "core.gamepanel.io/v1",
      kind: "Gateway",
      metadata: {
        ...(target?.metadata || {}),
        name: formName.trim(),
      },
      provider: formProvider,
      address: formAddress.trim(),
      region: formRegion.trim(),
      disabled: target ? (closeModalAfter ? formDisabled : Boolean(target.disabled)) : false,
      ...(formProvider !== "direct" && formMaxPorts.trim() !== ""
        ? { maxPorts: parseInt(formMaxPorts.trim(), 10) }
        : { maxPorts: null }),
    };
    delete payload.runtime;

    if (formProvider === "direct") {
      payload.portRange = null;
      payload.parameters = {};
    } else {
      payload.portRange = { min: parseInt(formPortMin.trim(), 10), max: parseInt(formPortMax.trim(), 10) };
      if (formProvider === "envoy") {
        const nextParams: Record<string, string> = {};
        if (formConnectTimeout.trim()) nextParams.connectTimeout = formConnectTimeout.trim();
        if (formUdpIdleTimeout.trim()) nextParams.udpIdleTimeout = formUdpIdleTimeout.trim();
        payload.parameters = nextParams;
      } else if (formProvider === "tencent-clb") {
        payload.parameters = { loadBalancerId: formLoadBalancerId.trim() };
      } else {
        payload.parameters = { loadBalancerId: formLoadBalancerId.trim(), vpcId: formVpcId.trim() };
      }
    }
    payload.relay = formRelayEnabled
      ? {
          enabled: true,
          endpoint: formRelayEndpoint.trim() || (formAddress.trim() ? `ws://${formAddress.trim()}:18443/relay/v1/connect` : ""),
          portRange: { min: parseInt(formRelayPortMin.trim(), 10), max: parseInt(formRelayPortMax.trim(), 10) },
        }
      : { enabled: false };

    setSaving(true);
    try {
      const targetUrl = target
        ? `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(target.metadata.name)}`
        : "/apis/core.gamepanel.io/v1/gateways";
      const res = await apiFetch(targetUrl, {
        method: target ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(await errorMessage(res, target ? "更新网络接入失败" : "添加网络接入失败"));
      const updatedGw = (await res.json().catch(() => null)) as GatewayItem | null;
      const gwName = formName.trim();
      toast("success", target ? `网络接入 ${target.metadata.name} 已更新` : `网络接入 ${gwName} 已添加`);
      if (closeModalAfter) setModalOpen(false);
      if (target && !closeModalAfter && updatedGw) {
        populateFormFields(updatedGw);
      }
      await Promise.all([reload(), loadGatewaySnapshots()]);
      if (!target && (formProvider === "envoy" || formRelayEnabled)) {
        const createdGw: GatewayItem = updatedGw ?? {
          metadata: { name: gwName },
          provider: formProvider,
          address: formAddress.trim(),
          portRange:
            formProvider === "direct"
              ? undefined
              : { min: parseInt(formPortMin.trim(), 10), max: parseInt(formPortMax.trim(), 10) },
          relay: formRelayEnabled
            ? {
                enabled: true,
                endpoint:
                  formRelayEndpoint.trim() ||
                  (formAddress.trim() ? `ws://${formAddress.trim()}:18443/relay/v1/connect` : ""),
                portRange: {
                  min: parseInt(formRelayPortMin.trim(), 10),
                  max: parseInt(formRelayPortMax.trim(), 10),
                },
              }
            : { enabled: false },
        };
        await issueGatewayToken(createdGw);
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "保存网络接入失败");
    } finally {
      setSaving(false);
    }
  }

  async function issueGatewayToken(gw: GatewayItem) {
    const gatewayName = gw.metadata.name;
    setTokenBusy(gatewayName);
    try {
      const res = await apiFetch("/apis/iam.gamepanel.io/v1/sessions", {
        method: "POST",
        body: JSON.stringify({ kind: "Gateway", identifier: gatewayName }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "签发网关接入凭证失败"));
      const sess = (await res.json()) as { token?: string };
      const rawToken = (sess.token || "").trim();
      if (!rawToken) throw new Error("服务端未返回网关接入凭证");
      setXdsEndpoint((cur) => cur || defaultXdsEndpoint());
      setApiEndpoint((cur) => cur || defaultApiEndpoint());
      setIssued({
        gateway: gatewayName,
        provider: gw.provider,
        token: rawToken,
        portMin: gw.portRange?.min,
        portMax: gw.portRange?.max,
        relay: gw.relay,
      });
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "签发网关接入凭证失败");
    } finally {
      setTokenBusy(null);
    }
  }

  function requestGatewayToken(gw: GatewayItem) {
    if ((gw.runtime?.connectedReplicas ?? 0) > 0 || Boolean(gw.runtime?.lastSeenTime)) {
      setRotateTarget(gw);
      return;
    }
    void issueGatewayToken(gw);
  }

  async function handleToggleDisabled() {
    if (!toggleTarget) return;
    setToggleBusy(true);
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(toggleTarget.metadata.name)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ disabled: !toggleTarget.disabled }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, "更新状态失败"));
      toast("success", !toggleTarget.disabled ? `已停用 ${toggleTarget.metadata.name}` : `已启用 ${toggleTarget.metadata.name}`);
      setToggleTarget(null);
      await Promise.all([reload(), loadGatewaySnapshots()]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "更新状态失败");
    } finally {
      setToggleBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const gwName = deleteTarget.metadata.name;
    setDeleting(true);
    try {
      const res = await apiFetch(`/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(gwName)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, "删除网络接入失败"));
      toast("success", `已删除网络接入 ${gwName}`);
      setDeleteTarget(null);
      if (selectedGatewayName === gwName) {
        setSelectedGatewayName(null);
        syncGatewayUrl(null);
      }
      await Promise.all([reload(), loadGatewaySnapshots()]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "删除网络接入失败");
    } finally {
      setDeleting(false);
    }
  }

  const meta = PROVIDER_META[formProvider] || PROVIDER_META.direct;

  return (
    <div>
      {!selectedGateway ? (
        <>
          <PageHeader
            title="节点网络"
            description={`${enabledCount} 个启用中${connectedEnvoyCount > 0 ? ` · ${connectedEnvoyCount} 个边缘网关在线` : ""} · 共 ${gateways.length} 个网络接入`}
            actions={
              <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
                添加接入
              </Button>
            }
          />

          <PageTabs<"nodes" | "gateways">
            className="mb-5"
            label="节点网络模块"
            value="gateways"
            onChange={(next) => {
              if (next === "nodes") router.push("/console/admin/nodes");
            }}
            items={[
              { value: "nodes", label: "计算节点" },
              { value: "gateways", label: "网络接入" },
            ]}
          />

          {gateways.length > 0 && (
            <div className="mb-6 flex flex-wrap items-center gap-3">
              <Segmented<ProviderFilter>
                label="按接入方式筛选"
                value={filter}
                onChange={changeFilter}
                items={[
                  { value: "all", label: "全部" },
                  { value: "direct", label: "节点直连" },
                  { value: "envoy", label: "Envoy 转发" },
                  { value: "cloudlb", label: "云负载均衡" },
                ]}
              />
              <div className="relative ml-auto w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]"
                  aria-hidden
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索名称、连接地址或地域"
                  aria-label="搜索网络接入"
                  className="pl-9"
                />
              </div>
              <Segmented<ViewMode>
                label="显示方式"
                value={view}
                onChange={changeView}
                items={[
                  {
                    value: "cards",
                    label: (
                      <>
                        <LayoutGrid className="h-4 w-4" aria-hidden />
                        <span className="sr-only">卡片视图</span>
                      </>
                    ),
                  },
                  {
                    value: "table",
                    label: (
                      <>
                        <List className="h-4 w-4" aria-hidden />
                        <span className="sr-only">列表视图</span>
                      </>
                    ),
                  },
                ]}
              />
            </div>
          )}

          {loading && gateways.length === 0 ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {[0, 1].map((i) => (
                <Card key={i} className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Skeleton className="h-10 w-10 rounded-xl" />
                      <div className="space-y-2">
                        <Skeleton className="h-4 w-32" />
                        <Skeleton className="h-3 w-44" />
                      </div>
                    </div>
                    <Skeleton className="h-6 w-16 rounded-full" />
                  </div>
                  <div className="mt-5 space-y-2.5">
                    <Skeleton className="h-3.5 w-full" />
                    <Skeleton className="h-3.5 w-3/4" />
                  </div>
                  <div className="mt-5 flex items-center justify-between border-t border-[#EEF0F7] pt-3.5">
                    <Skeleton className="h-3.5 w-32" />
                    <Skeleton className="h-7 w-20 rounded-lg" />
                  </div>
                </Card>
              ))}
            </div>
          ) : gateways.length === 0 ? (
            <Card>
              <EmptyState
                image="/landing/features/connect.jpg"
                title="还没有配置网络接入"
                body="计算节点无独立公网 IP 时，可在此添加边缘转发或云负载均衡统一分配连接地址。"
                action={
                  <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
                    添加接入
                  </Button>
                }
              />
            </Card>
          ) : filteredGateways.length === 0 ? (
            <Card>
              <EmptyState image={null} title="没有符合条件的网络接入" body="尝试切换筛选条件或清空搜索关键词。" />
            </Card>
          ) : view === "cards" ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredGateways.map((gw) => {
                const u = usageByGateway.get(gw.metadata.name) || { nodes: 0, exposures: 0, ports: 0 };
                const rt = gw.runtime;
                const isEnvoy = gw.provider === "envoy";
                const peersText = rt?.connectedPeers?.length
                  ? `${rt.connectedReplicas ?? rt.connectedPeers.length} 个副本 · ${rt.connectedPeers.join(", ")}`
                  : "等待 xDS 连接";
                return (
                  <Card
                    key={gw.metadata.name}
                    className="flex flex-col transition-shadow hover:shadow-[0_20px_40px_-24px_rgba(43,58,232,0.45)]"
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => openGatewayDetail(gw, "overview")}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openGatewayDetail(gw, "overview");
                        }
                      }}
                      className="flex cursor-pointer flex-wrap items-center justify-between gap-3 border-b border-[#EEF0F7] px-6 py-5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EEF1FF] text-[#2B3AE8]">
                          <Globe className="h-5 w-5" />
                        </span>
                        <div className="min-w-0">
                          <h2 className="truncate text-base font-semibold text-[#14161F] hover:text-[#2B3AE8]">
                            {gw.metadata.name}
                          </h2>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8A90A6]">
                            <GatewayStatusBadge gw={gw} />
                            {gw.relay?.enabled && (
                              <Badge tone={rt?.relay?.state === "Connected" ? "success" : "warning"}>
                                {rt?.relay?.state === "Connected"
                                  ? `中继已连接${rt.relay.activeLeases ? ` · ${rt.relay.activeLeases} 隧道` : ""}`
                                  : "中继待连接"}
                              </Badge>
                            )}
                            <span>
                              {u.nodes} 台节点 · {u.exposures} 台服务器
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="text-right text-xs text-[#8A90A6]">
                        <div className="font-medium text-[#5B6075]">{providerLabel(gw.provider)}</div>
                        <div className="mt-0.5">{gw.region ? `地域：${gw.region}` : "默认地域"}</div>
                      </div>
                    </div>

                    <div
                      role="button"
                      tabIndex={-1}
                      onClick={() => openGatewayDetail(gw, "overview")}
                      className="grid cursor-pointer grid-cols-1 gap-x-6 gap-y-4 px-4 py-4 sm:grid-cols-2 sm:px-6 sm:py-5"
                    >
                      <CardStat label="公网连接地址">
                        <span className="inline-flex max-w-full items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                          <Mono className="truncate">{gw.address}</Mono>
                          <CopyButton text={gw.address} label="复制连接地址" />
                        </span>
                      </CardStat>
                      <CardStat label="公网端口池">
                        {gw.provider === "direct" ? (
                          "复用节点端口"
                        ) : gw.portRange ? (
                          <span>
                            <Mono>{gw.portRange.min}–{gw.portRange.max}</Mono>
                            <span className="ml-1.5 text-xs text-[#8A90A6]">
                              {gw.maxPorts !== undefined && gw.maxPorts !== null
                                ? `(${u.ports}/${gw.maxPorts})`
                                : `(已用 ${u.ports})`}
                            </span>
                          </span>
                        ) : (
                          "—"
                        )}
                      </CardStat>
                      <CardStat label="实时转发速率">
                        {isEnvoy || gw.relay?.enabled ? (
                          <Mono>{`↓ ${formatRateBytes(rt?.networkRxBytesPerSec)} · ↑ ${formatRateBytes(rt?.networkTxBytesPerSec)}`}</Mono>
                        ) : (
                          <span className="text-[#8A90A6]">不经过转发代理</span>
                        )}
                      </CardStat>
                      <CardStat label="活跃连接 / 会话">
                        {isEnvoy || gw.relay?.enabled ? (
                          <Mono>{`TCP ${rt?.activeTcpConnections ?? 0} · UDP ${rt?.activeUdpSessions ?? 0}`}</Mono>
                        ) : (
                          <span>{u.exposures} 路映射</span>
                        )}
                      </CardStat>
                      <CardStat label={isEnvoy ? "控制面接入" : "配置状态"}>
                        {isEnvoy ? (
                          rt?.lastSyncError ? (
                            <span className="text-xs font-medium text-[#B42318]" title={rt.lastSyncError}>
                              {rt.lastSyncError}
                            </span>
                          ) : (
                            <Mono className="text-xs">{peersText}</Mono>
                          )
                        ) : rt?.lastSyncError ? (
                          <span className="text-xs font-medium text-[#B42318]" title={rt.lastSyncError}>
                            {rt.lastSyncError}
                          </span>
                        ) : (
                          "正常"
                        )}
                      </CardStat>
                      <CardStat label="最近同步">
                        {isEnvoy
                          ? rt?.lastSeenTime
                            ? `${relativeTime(rt.lastSeenTime)}活跃${rt.ackedVersion ? ` · v${rt.ackedVersion}` : ""}`
                            : "等待首次同步"
                          : `${u.ports} 个生效端口`}
                      </CardStat>
                    </div>

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF0F7] px-6 py-3.5">
                      <IconButton
                        label={`删除网络接入 ${gw.metadata.name}`}
                        onClick={() => setDeleteTarget(gw)}
                        className="hover:!bg-[#FEF3F2] hover:!text-[#D92D20]"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </IconButton>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <IconButton label={`编辑配置 ${gw.metadata.name}`} onClick={() => openEdit(gw)}>
                          <Pencil className="h-4 w-4" aria-hidden />
                        </IconButton>
                        <IconButton
                          label={`查看网关日志 ${gw.metadata.name}`}
                          onClick={() => openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name })}
                        >
                          <LogIcon className="h-4 w-4" aria-hidden />
                        </IconButton>
                        {isEnvoy && (
                          <IconButton
                            label={`查看转发监控 ${gw.metadata.name}`}
                            onClick={() => setMetricsGateway(gw)}
                          >
                            <Activity className="h-4 w-4" aria-hidden />
                          </IconButton>
                        )}
                        <IconButton
                          label={`${gw.disabled ? "恢复启用" : "停用"} ${gw.metadata.name}`}
                          onClick={() => setToggleTarget(gw)}
                        >
                          {gw.disabled ? (
                            <PlayCircle className="h-4 w-4" aria-hidden />
                          ) : (
                            <PauseCircle className="h-4 w-4" aria-hidden />
                          )}
                        </IconButton>
                        {(isEnvoy || Boolean(gw.relay?.enabled)) && (
                          <IconButton
                            label={`签发或重置接入凭证 ${gw.metadata.name}`}
                            disabled={tokenBusy === gw.metadata.name}
                            onClick={() => requestGatewayToken(gw)}
                          >
                            <KeyRound className="h-4 w-4" aria-hidden />
                          </IconButton>
                        )}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          ) : (
            <Card className="overflow-visible">
              <div tabIndex={0} role="region" aria-label="网络接入列表" className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <caption className="sr-only">网络接入列表</caption>
                  <thead className="sticky top-0 z-10 bg-white">
                    <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                      <th scope="col" className="px-6 py-3.5 font-medium">名称</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">状态</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">公网入口</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">实时转发与端口</th>
                      <th scope="col" className="px-6 py-3.5 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredGateways.map((gw) => {
                      const u = usageByGateway.get(gw.metadata.name) || { nodes: 0, exposures: 0, ports: 0 };
                      const rt = gw.runtime;
                      const isEnvoy = gw.provider === "envoy";
                      return (
                        <tr
                          key={gw.metadata.name}
                          onClick={() => openGatewayDetail(gw, "overview")}
                          className="cursor-pointer border-b border-[#EEF0F7] transition-colors last:border-0 hover:bg-[#F6F8FF]"
                        >
                          <th scope="row" className="px-6 py-4 font-normal">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openGatewayDetail(gw, "overview");
                              }}
                              className={`text-left font-semibold text-[#14161F] hover:text-[#2B3AE8] ${focusRing} rounded`}
                            >
                              {gw.metadata.name}
                            </button>
                            <div className="mt-0.5 text-xs text-[#8A90A6]">
                              {u.nodes} 台节点 · {u.exposures} 台服务器
                            </div>
                          </th>
                          <td className="px-4 py-4">
                            <GatewayStatusBadge gw={gw} />
                          </td>
                          <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                            <div className="text-xs text-[#5B6075]">{providerLabel(gw.provider)}</div>
                            <span className="mt-0.5 inline-flex items-center gap-0.5">
                              <Mono className="text-[#14161F]">{gw.address}</Mono>
                              <CopyButton text={gw.address} label="复制连接地址" />
                            </span>
                          </td>
                          <td className="px-4 py-4">
                            {isEnvoy ? (
                              <>
                                <div className="font-mono text-xs text-[#14161F] tabular-nums">
                                  ↓ {formatRateBytes(rt?.networkRxBytesPerSec)} · ↑{" "}
                                  {formatRateBytes(rt?.networkTxBytesPerSec)}
                                </div>
                                <div className="mt-0.5 text-xs text-[#8A90A6] tabular-nums">
                                  TCP {rt?.activeTcpConnections ?? 0} · UDP {rt?.activeUdpSessions ?? 0} ·{" "}
                                  {gw.portRange ? `${gw.portRange.min}–${gw.portRange.max}` : ""}
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="text-[#14161F]">
                                  {gw.provider === "direct"
                                    ? "复用节点端口"
                                    : gw.portRange
                                      ? `${gw.portRange.min}–${gw.portRange.max}`
                                      : "—"}
                                </div>
                                <div className="mt-0.5 text-xs text-[#8A90A6]">已映射 {u.ports} 个端口</div>
                              </>
                            )}
                          </td>
                          <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                            <MoreMenu
                              label={`更多操作 (${gw.metadata.name})`}
                              items={[
                                ...(isEnvoy
                                  ? [
                                      {
                                        label: "查看监控",
                                        icon: <Activity className="h-4 w-4" aria-hidden />,
                                        onSelect: () => setMetricsGateway(gw),
                                      },
                                    ]
                                  : []),
                                {
                                  label: "查看日志",
                                  icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                  onSelect: () =>
                                    openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name }),
                                },
                                {
                                  label: "编辑配置",
                                  icon: <Pencil className="h-4 w-4" aria-hidden />,
                                  onSelect: () => openEdit(gw),
                                },
                                ...(isEnvoy || Boolean(gw.relay?.enabled)
                                  ? [
                                      {
                                        label:
                                          (gw.runtime?.connectedReplicas ?? 0) > 0
                                            ? "重置接入凭证"
                                            : "签发接入凭证",
                                        icon: <KeyRound className="h-4 w-4" aria-hidden />,
                                        onSelect: () => requestGatewayToken(gw),
                                      },
                                    ]
                                  : []),
                                {
                                  label: gw.disabled ? "恢复启用" : "停用",
                                  onSelect: () => setToggleTarget(gw),
                                },
                                {
                                  label: "删除",
                                  danger: true,
                                  onSelect: () => setDeleteTarget(gw),
                                },
                              ]}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      ) : (
        (() => {
          const gw = selectedGateway;
          const isEnvoy = gw.provider === "envoy";
          const rt = gw.runtime;
          const gwExposures = clusterExposures.filter((e) => e.spec?.gatewayName === gw.metadata.name);
          const gwRelays = clusterRelays.filter(
            (r) =>
              (r.gatewayName || "") === gw.metadata.name ||
              (!r.gatewayName && Boolean(gw.address) && r.relayHost === gw.address),
          );
          const gwNodes = nodes.filter((n) => n.spec?.gatewayName === gw.metadata.name);
          const allocatedPortsCount = gwExposures.reduce((sum, e) => sum + (e.spec?.ports?.length || 0), 0);

          return (
            <div>
              <button
                type="button"
                onClick={() => {
                  setSelectedGatewayName(null);
                  syncGatewayUrl(null);
                }}
                className={`mb-5 inline-flex items-center gap-1.5 rounded-full text-sm font-medium text-[#5B6075] hover:text-[#2B3AE8] ${focusRing}`}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                网络接入
              </button>

              <PageHeader
                title={
                  <span className="inline-flex flex-wrap items-center gap-3">
                    <span>{gw.metadata.name}</span>
                    <GatewayStatusBadge gw={gw} />
                  </span>
                }
                description={
                  <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{providerLabel(gw.provider)}</span>
                    <span className="text-[#CBD0E0]">|</span>
                    <span>
                      公网入口：<Mono>{gw.address}</Mono>
                    </span>
                    <span className="text-[#CBD0E0]">|</span>
                    <span>
                      {gwNodes.length} 台节点 · {gwExposures.length} 台服务器 · {allocatedPortsCount} 个映射端口
                      {gwRelays.length > 0 ? ` · ${gwRelays.length} 个桌面中继端口` : ""}
                    </span>
                  </span>
                }
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      icon={<LogIcon className="h-4 w-4" aria-hidden />}
                      onClick={() => openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name })}
                    >
                      网关日志
                    </Button>
                    {(isEnvoy || Boolean(gw.relay?.enabled)) && (
                      <Button
                        variant={(rt?.connectedReplicas ?? 0) > 0 ? "secondary" : "primary"}
                        icon={<KeyRound className="h-4 w-4" aria-hidden />}
                        loading={tokenBusy === gw.metadata.name}
                        onClick={() => requestGatewayToken(gw)}
                      >
                        {(rt?.connectedReplicas ?? 0) > 0 ? "部署与凭证" : "签发接入凭证"}
                      </Button>
                    )}
                  </div>
                }
              />

              <PageTabs<GatewayDetailTab>
                className="mb-6"
                label="接入详情"
                value={detailTab}
                onChange={(t) => {
                  setDetailTab(t);
                  if (t === "settings") populateFormFields(gw);
                  syncGatewayUrl(gw.metadata.name, t);
                }}
                items={[
                  { value: "overview", label: "概览" },
                  { value: "mappings", label: "端口映射" },
                  { value: "nodes", label: "关联节点" },
                  { value: "settings", label: "设置" },
                ]}
              />

              {detailTab === "overview" && (() => {
                const relayEnabled = Boolean(gw.relay?.enabled);
                const relayConnected = relayEnabled && rt?.relay?.state === "Connected";
                const relayRx = relayConnected ? (rt?.relay?.networkRxBytesPerSec ?? 0) : 0;
                const relayTx = relayConnected ? (rt?.relay?.networkTxBytesPerSec ?? 0) : 0;
                const relayTcp = relayConnected ? (rt?.relay?.activeTcpConnections ?? 0) : 0;
                const relayUdp = relayConnected ? (rt?.relay?.activeUdpSessions ?? 0) : 0;
                const envoyRx = Math.max(0, (rt?.networkRxBytesPerSec ?? 0) - relayRx);
                const envoyTx = Math.max(0, (rt?.networkTxBytesPerSec ?? 0) - relayTx);
                const envoyTcp = Math.max(0, (rt?.activeTcpConnections ?? 0) - relayTcp);
                const envoyUdp = Math.max(0, (rt?.activeUdpSessions ?? 0) - relayUdp);
                const primaryPoolTotal =
                  gw.portRange && gw.portRange.max >= gw.portRange.min
                    ? gw.maxPorts !== undefined && gw.maxPorts !== null && gw.maxPorts > 0
                      ? gw.maxPorts
                      : gw.portRange.max - gw.portRange.min + 1
                    : 0;
                const primaryPoolPct =
                  primaryPoolTotal > 0
                    ? Math.min(100, allocatedPortsCount > 0 ? Math.max(4, (allocatedPortsCount / primaryPoolTotal) * 100) : 0)
                    : 0;
                const relayPoolTotal =
                  gw.relay?.portRange && gw.relay.portRange.max >= gw.relay.portRange.min
                    ? gw.relay.portRange.max - gw.relay.portRange.min + 1
                    : 0;
                const relayPoolPct =
                  relayPoolTotal > 0
                    ? Math.min(100, gwRelays.length > 0 ? Math.max(4, (gwRelays.length / relayPoolTotal) * 100) : 0)
                    : 0;
                const relayEndpoint =
                  gw.relay?.endpoint || `ws://${gw.address}:18443/relay/v1/connect`;
                const customTimeoutTags = [
                  gw.parameters?.connectTimeout ? `连接超时 ${gw.parameters.connectTimeout}` : "",
                  gw.parameters?.udpIdleTimeout ? `UDP 超时 ${gw.parameters.udpIdleTimeout}` : "",
                ].filter(Boolean);

                return (
                  <div className="space-y-4">
                    <Card>
                      {(isEnvoy || relayEnabled) && (
                        <GatewayMetricsCard
                          gw={gw}
                          samples={metricsSamples}
                          loading={metricsLoading}
                          windowValue={metricsWindow}
                          onWindowChange={setMetricsWindow}
                        />
                      )}
                      <div
                        className={`grid grid-cols-1 gap-4 px-6 py-4 sm:grid-cols-2 lg:grid-cols-3 ${
                          isEnvoy || relayEnabled ? "border-t border-[#EEF0F7]" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs text-[#8A90A6]">公网连接地址</div>
                          <div className="mt-1 inline-flex items-center gap-0.5 text-sm font-medium text-[#14161F]">
                            <Mono>{gw.address}</Mono>
                            <CopyButton text={gw.address} label="复制公网地址" />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs text-[#8A90A6]">所属地域</div>
                          <div className="mt-1 truncate text-sm font-medium text-[#14161F]">
                            {gw.region || "默认地域"}
                          </div>
                        </div>
                        {(gw.provider === "tencent-clb" || gw.provider === "aliyun-nlb") &&
                        gw.parameters?.loadBalancerId ? (
                          <div className="min-w-0">
                            <div className="text-xs text-[#8A90A6]">云负载均衡 ID</div>
                            <div className="mt-1 truncate text-sm font-medium text-[#14161F]">
                              <Mono>
                                {gw.parameters.loadBalancerId}
                                {gw.parameters.vpcId ? ` · VPC ${gw.parameters.vpcId}` : ""}
                              </Mono>
                            </div>
                          </div>
                        ) : (
                          <div className="min-w-0">
                            <div className="text-xs text-[#8A90A6]">接入方式</div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm font-medium text-[#14161F]">
                              <span>{providerLabel(gw.provider)}</span>
                              {customTimeoutTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="inline-flex items-center rounded-md border border-[#E6E9F4] bg-[#F5F7FC] px-2 py-0.5 font-mono text-[11.5px] font-normal text-[#4A5068]"
                                >
                                  {tag}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </Card>

                    <Card className="overflow-hidden">
                      <CardHeader
                        title="数据面组件"
                        description={
                          relayEnabled
                            ? "同机共部署的云服转发与桌面端公网中继引擎"
                            : "当前网络接入的数据面转发引擎"
                        }
                      />
                      <div tabIndex={0} role="region" aria-label="数据面组件" className="overflow-x-auto">
                        <table className="w-full min-w-[880px] table-fixed text-left text-sm">
                          <colgroup>
                            <col className="w-[156px]" />
                            <col className="w-[100px]" />
                            <col />
                            <col className="w-[184px]" />
                            <col className="w-[290px]" />
                          </colgroup>
                          <thead>
                            <tr className="border-b border-[#EEF0F7] bg-[#FAFBFD] text-xs text-[#8A90A6]">
                              <th scope="col" className="px-6 py-3 font-medium">组件</th>
                              <th scope="col" className="px-4 py-3 font-medium">状态</th>
                              <th scope="col" className="px-4 py-3 font-medium">入口 / 同步信息</th>
                              <th scope="col" className="px-4 py-3 font-medium">端口池</th>
                              <th scope="col" className="px-6 py-3 font-medium">实时负载</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EEF0F7]">
                            <tr>
                              <td className="px-6 py-4 font-semibold whitespace-nowrap text-[#14161F]">
                                {isEnvoy ? "Envoy 云服转发" : providerLabel(gw.provider)}
                              </td>
                              <td className="px-4 py-4 whitespace-nowrap">
                                <GatewayStatusBadge gw={gw} />
                              </td>
                              <td className="px-4 py-4 text-xs text-[#3D4258]">
                                {isEnvoy ? (
                                  rt?.lastSyncError ? (
                                    <span className="block truncate font-medium text-[#B42318]" title={rt.lastSyncError}>
                                      同步异常：{rt.lastSyncError}
                                    </span>
                                  ) : rt?.connectedPeers?.length ? (
                                    <span
                                      className="block truncate"
                                      title={`副本 ${rt.connectedPeers.join(", ")}${rt.ackedVersion ? ` · xDS v${rt.ackedVersion}` : " · 待下发"}`}
                                    >
                                      <Mono>
                                        {`副本 ${rt.connectedPeers.join(", ")}`}
                                        {rt.ackedVersion ? ` · xDS v${rt.ackedVersion}` : " · 待下发"}
                                      </Mono>
                                    </span>
                                  ) : (
                                    <span className="block truncate text-[#B54708]">等待 xDS 连接（18000/TCP）</span>
                                  )
                                ) : (
                                  <span className="block truncate" title={gw.address}>
                                    <Mono>{gw.address}</Mono>
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-4">
                                {gw.provider === "direct" ? (
                                  <span className="text-xs whitespace-nowrap text-[#8A90A6]">复用计算节点端口</span>
                                ) : gw.portRange ? (
                                  <div className="w-36">
                                    <div className="flex items-baseline justify-between gap-2 font-mono text-xs whitespace-nowrap text-[#14161F] tabular-nums">
                                      <span>{gw.portRange.min}–{gw.portRange.max}</span>
                                      <span className="text-[#8A90A6]">
                                        {gw.maxPorts !== undefined && gw.maxPorts !== null
                                          ? `${allocatedPortsCount}/${gw.maxPorts}`
                                          : `已用 ${allocatedPortsCount}`}
                                      </span>
                                    </div>
                                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#EEF0F7]">
                                      <div
                                        className="h-full rounded-full bg-[#2B3AE8]"
                                        style={{ width: `${primaryPoolPct}%` }}
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-xs text-[#8A90A6]">—</span>
                                )}
                              </td>
                              <td className="px-6 py-4 text-xs">
                                {isEnvoy ? (
                                  <div className="space-y-0.5 tabular-nums">
                                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                      <span className="font-mono text-[#14161F]">{`TCP ${envoyTcp} · UDP ${envoyUdp}`}</span>
                                      {rt?.lastSeenTime && (
                                        <span className="text-[11.5px] text-[#8A90A6]">
                                          {relativeTime(rt.lastSeenTime)}活跃
                                        </span>
                                      )}
                                    </div>
                                    <div className="font-mono whitespace-nowrap text-[#5B6075]">
                                      {`↓ ${formatRateBytes(envoyRx)} · ↑ ${formatRateBytes(envoyTx)}`}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="whitespace-nowrap text-[#5B6075]">
                                    {gwExposures.length} 路映射 · {allocatedPortsCount} 端口
                                  </span>
                                )}
                              </td>
                            </tr>

                            {relayEnabled && (
                              <tr>
                                <td className="px-6 py-4 font-semibold whitespace-nowrap text-[#14161F]">
                                  桌面端公网中继
                                </td>
                                <td className="px-4 py-4 whitespace-nowrap">
                                  <Badge tone={relayConnected ? "success" : "warning"}>
                                    {relayConnected ? "已连接" : "待连接"}
                                  </Badge>
                                </td>
                                <td className="px-4 py-4 text-xs text-[#3D4258]">
                                  <div className="flex min-w-0 items-center gap-0.5">
                                    <span className="min-w-0 truncate" title={relayEndpoint}>
                                      <Mono>{relayEndpoint}</Mono>
                                    </span>
                                    <CopyButton text={relayEndpoint} label="复制中继地址" />
                                  </div>
                                </td>
                                <td className="px-4 py-4">
                                  {gw.relay?.portRange ? (
                                    <div className="w-36">
                                      <div className="flex items-baseline justify-between gap-2 font-mono text-xs whitespace-nowrap text-[#14161F] tabular-nums">
                                        <span>{gw.relay.portRange.min}–{gw.relay.portRange.max}</span>
                                        <span className="text-[#8A90A6]">已用 {gwRelays.length}</span>
                                      </div>
                                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#EEF0F7]">
                                        <div
                                          className="h-full rounded-full bg-[#0E9384]"
                                          style={{ width: `${relayPoolPct}%` }}
                                        />
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-[#8A90A6]">—</span>
                                  )}
                                </td>
                                <td className="px-6 py-4 text-xs">
                                  {relayConnected ? (
                                    <div className="space-y-0.5 tabular-nums">
                                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                        <span className="font-mono text-[#14161F]">
                                          {`${rt?.relay?.activeLeases ?? 0} 隧道 · TCP ${relayTcp} · UDP ${relayUdp}`}
                                        </span>
                                        {rt?.relay?.lastSeenTime && (
                                          <span className="text-[11.5px] text-[#8A90A6]">
                                            {relativeTime(rt.relay.lastSeenTime)}活跃
                                          </span>
                                        )}
                                      </div>
                                      <div className="font-mono whitespace-nowrap text-[#5B6075]">
                                        {`↓ ${formatRateBytes(relayRx)} · ↑ ${formatRateBytes(relayTx)}`}
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="whitespace-nowrap text-[#B54708]">等待 relay-server 心跳上报</span>
                                  )}
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  </div>
                );
              })()}

              {detailTab === "mappings" && (
                <Card>
                  <CardHeader
                    title="公网端口映射明细"
                    description={`共 ${gwExposures.length} 台服务器 · ${allocatedPortsCount} 个转发端口${gwRelays.length > 0 ? ` · ${gwRelays.length} 个桌面中继端口` : ""}`}
                  />
                  {gwExposures.length === 0 && gwRelays.length === 0 ? (
                    <EmptyState
                      image={null}
                      title="暂无端口映射"
                      body="当关联计算节点上有运行中或待调度的服务器，或桌面端房间开启公网联机时，端口映射会自动出现在这里。"
                    />
                  ) : (
                    <div tabIndex={0} role="region" aria-label="公网端口映射明细" className="overflow-x-auto">
                      <table className="w-full min-w-[720px] text-left text-sm">
                        <caption className="sr-only">公网端口映射明细</caption>
                        <thead className="sticky top-0 z-10 bg-white">
                          <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                            <th scope="col" className="px-6 py-3.5 font-medium">实例 / 桌面房间</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">状态</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">公网入口</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">回源目标</th>
                            <th scope="col" className="px-6 py-3.5 font-medium">协议与端口链路</th>
                          </tr>
                        </thead>
                        <tbody>
                          {gwExposures.map((exp) => {
                            const ph = exposurePhaseMeta(exp.status?.phase);
                            const tenantName = exp.metadata.tenant || "default";
                            const host = exp.status?.host || gw.address;
                            const firstPort = exp.spec.ports?.[0];
                            const epText = firstPort ? `${host}:${firstPort.publishedPort}` : host;
                            const condMsg = exp.status?.conditions?.find((c) => c.type === "Ready")?.message;
                            return (
                              <tr
                                key={`exp/${tenantName}/${exp.metadata.name}`}
                                className="border-b border-[#EEF0F7] transition-colors last:border-0 hover:bg-[#FAFBFD]"
                              >
                                <th scope="row" className="px-6 py-4 font-normal">
                                  <Link
                                    href={tenantServerRoute(tenantName, exp.metadata.name)}
                                    onClick={() => setTenant(tenantName)}
                                    className="font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                                  >
                                    {exp.metadata.name}
                                  </Link>
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">工作区：{tenantName}</div>
                                </th>
                                <td className="px-4 py-4">
                                  <span title={exp.status?.phase === "Failed" ? condMsg : undefined}>
                                    <Badge tone={ph.tone}>{ph.label}</Badge>
                                  </span>
                                </td>
                                <td className="px-4 py-4">
                                  <span className="inline-flex items-center gap-0.5">
                                    <Mono className="text-[#14161F]">{epText}</Mono>
                                    <CopyButton text={epText} label="复制公网地址" />
                                  </span>
                                </td>
                                <td className="px-4 py-4">
                                  <Mono className="text-[#14161F]">
                                    {exp.spec.backendAddress || "未配置内网 IP"}
                                  </Mono>
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">{exp.spec.nodeName}</div>
                                </td>
                                <td className="px-6 py-4">
                                  <div className="space-y-1 font-mono text-xs text-[#14161F] tabular-nums">
                                    {exp.spec.ports.map((p) => (
                                      <div key={`${p.name}-${p.publishedPort}`}>
                                        {p.protocol} {p.publishedPort} → 节点 {p.nodePort} → 容器 {p.targetPort}
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {gwRelays.map((lease) => {
                            const tenantName = lease.metadata.tenant || "default";
                            const epText =
                              lease.publicAddress ||
                              (lease.publicPort ? `${lease.relayHost || gw.address}:${lease.publicPort}` : gw.address);
                            return (
                              <tr
                                key={`relay/${tenantName}/${lease.metadata.name}`}
                                className="border-b border-[#EEF0F7] transition-colors last:border-0 hover:bg-[#FAFBFD]"
                              >
                                <th scope="row" className="px-6 py-4 font-normal">
                                  <Link
                                    href={tenantRoute(tenantName, `/devices/${encodeURIComponent(lease.edgeNodeName)}`)}
                                    onClick={() => setTenant(tenantName)}
                                    className="font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                                  >
                                    {lease.instanceName}
                                  </Link>
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">工作区：{tenantName}</div>
                                </th>
                                <td className="px-4 py-4">
                                  <Badge tone="accent">桌面中继</Badge>
                                </td>
                                <td className="px-4 py-4">
                                  <span className="inline-flex items-center gap-0.5">
                                    <Mono className="text-[#14161F]">{epText}</Mono>
                                    <CopyButton text={epText} label="复制公网地址" />
                                  </span>
                                </td>
                                <td className="px-4 py-4">
                                  <Mono className="text-[#14161F]">{lease.edgeNodeName}</Mono>
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">桌面端反向隧道</div>
                                </td>
                                <td className="px-6 py-4">
                                  <div className="font-mono text-xs text-[#14161F] tabular-nums">
                                    {lease.protocol} {lease.publicPort} → 桌面端 127.0.0.1:{lease.localPort}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              )}

              {detailTab === "nodes" && (
                <Card>
                  <CardHeader title="关联计算节点" description={`共 ${gwNodes.length} 台绑定节点`} />
                  {gwNodes.length === 0 ? (
                    <EmptyState
                      image={null}
                      title="还没有绑定计算节点"
                      body="可在「计算节点 → 编辑配置」中选择此网络接入，让节点上的实例自动获取公网入口。"
                    />
                  ) : (
                    <div tabIndex={0} role="region" aria-label="关联计算节点" className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <caption className="sr-only">关联计算节点</caption>
                        <thead className="sticky top-0 z-10 bg-white">
                          <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                            <th scope="col" className="px-6 py-3.5 font-medium">节点名称</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">状态</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">回源内网地址</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">运行服务器</th>
                            <th scope="col" className="px-6 py-3.5 text-right font-medium">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {gwNodes.map((n) => {
                            const ready = (n.status?.phase || "") === "Ready";
                            const detectedInternal =
                              n.status?.addresses?.find((a) => a.type === "InternalIP")?.address || "";
                            const effectiveInternal = n.spec?.internalIP || detectedInternal;
                            const hosted = instances.filter((i) => i.spec?.nodeName === n.metadata.name).length;
                            return (
                              <tr
                                key={n.metadata.name}
                                className="border-b border-[#EEF0F7] transition-colors last:border-0 hover:bg-[#FAFBFD]"
                              >
                                <th scope="row" className="px-6 py-4 font-normal">
                                  <Link
                                    href={`/console/admin/nodes?node=${encodeURIComponent(n.metadata.name)}`}
                                    className="font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                                  >
                                    {n.metadata.name}
                                  </Link>
                                </th>
                                <td className="px-4 py-4">
                                  <Badge tone={ready ? "success" : "danger"}>{ready ? "在线" : "离线"}</Badge>
                                </td>
                                <td className="px-4 py-4">
                                  <Mono className="text-[#14161F]">{effectiveInternal || "—"}</Mono>
                                  {n.spec?.internalIP && (
                                    <div className="mt-0.5 text-xs text-[#8A90A6]">已指定覆盖地址</div>
                                  )}
                                </td>
                                <td className="px-4 py-4 text-[#5B6075]">{hosted} 台</td>
                                <td className="px-6 py-4 text-right">
                                  <Link
                                    href={`/console/admin/nodes?node=${encodeURIComponent(n.metadata.name)}`}
                                    className="text-xs font-medium text-[#2B3AE8] hover:underline"
                                  >
                                    查看节点
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              )}

              {detailTab === "settings" && (() => {
                const settingsDirty = hasGatewayFormChanges(gw, false);
                const derivedRelayEndpoint = defaultRelayEndpointFor(formAddress.trim() || gw.address);
                const effectiveRelayEndpoint = formRelayEndpoint.trim() || derivedRelayEndpoint;
                const deleteBlockedParts = [
                  gwNodes.length > 0 ? `${gwNodes.length} 台计算节点` : "",
                  gwExposures.length > 0 ? `${gwExposures.length} 台服务器映射` : "",
                ].filter(Boolean);
                const deleteBlocked = deleteBlockedParts.length > 0;

                return (
                  <div className="space-y-4">
                    <form
                      onSubmit={(e) => void submitGatewayForm(e, gw, false)}
                      noValidate
                      className="space-y-4"
                    >
                      <Card>
                        <CardHeader
                          title="基础与转发"
                          description="配置公网连接入口与云服务器映射端口池（需确保网关防火墙放行对应端口段）"
                        />
                        <div className="space-y-4 p-6">
                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <Field
                              label="公网连接地址"
                              htmlFor="gw-address"
                              error={showAddrErr ? <span id={addrErrId}>{addrErr}</span> : undefined}
                            >
                              <Input
                                id="gw-address"
                                required
                                value={formAddress}
                                onChange={(e) => {
                                  setFormAddress(e.target.value);
                                  setDirty((prev) => ({ ...prev, address: true }));
                                }}
                                onBlur={() => setBlurred((prev) => ({ ...prev, address: true }))}
                                aria-invalid={showAddrErr ? "true" : "false"}
                                aria-describedby={showAddrErr ? addrErrId : undefined}
                                className="font-mono"
                                autoComplete="off"
                              />
                            </Field>
                            <Field
                              label="所属地域"
                              htmlFor="gw-region"
                              error={showRegionErr ? <span id={regionErrId}>{regionErr}</span> : undefined}
                            >
                              <Input
                                id="gw-region"
                                required={isCloudLB}
                                value={formRegion}
                                onChange={(e) => {
                                  setFormRegion(e.target.value);
                                  setDirty((prev) => ({ ...prev, region: true }));
                                }}
                                onBlur={() => setBlurred((prev) => ({ ...prev, region: true }))}
                                placeholder={meta.regionPlaceholder}
                                autoComplete="off"
                              />
                            </Field>
                          </div>

                          {formProvider !== "direct" && (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                              <Field
                                label="公网端口池"
                                htmlFor="gw-port-min"
                                error={showPortsErr ? <span id={portsErrId}>{portsErr}</span> : undefined}
                              >
                                <div className="flex items-center gap-2">
                                  <Input
                                    id="gw-port-min"
                                    type="number"
                                    min={1024}
                                    max={65535}
                                    required
                                    value={formPortMin}
                                    onChange={(e) => {
                                      setFormPortMin(e.target.value);
                                      setDirty((prev) => ({ ...prev, portMin: true }));
                                    }}
                                    onBlur={() => setBlurred((prev) => ({ ...prev, portMin: true }))}
                                    className="font-mono"
                                  />
                                  <span className="shrink-0 text-sm text-[#8A90A6]">–</span>
                                  <Input
                                    id="gw-port-max"
                                    type="number"
                                    min={1024}
                                    max={65535}
                                    required
                                    aria-label="结束公网端口"
                                    value={formPortMax}
                                    onChange={(e) => {
                                      setFormPortMax(e.target.value);
                                      setDirty((prev) => ({ ...prev, portMax: true }));
                                    }}
                                    onBlur={() => setBlurred((prev) => ({ ...prev, portMax: true }))}
                                    className="font-mono"
                                  />
                                </div>
                              </Field>
                              {isCloudLB && (
                                <Field
                                  label="负载均衡实例 ID"
                                  htmlFor="gw-lb-id"
                                  error={showLbErr ? <span id={lbErrId}>{lbErr}</span> : undefined}
                                >
                                  <Input
                                    id="gw-lb-id"
                                    required
                                    value={formLoadBalancerId}
                                    onChange={(e) => {
                                      setFormLoadBalancerId(e.target.value);
                                      setDirty((prev) => ({ ...prev, lbId: true }));
                                    }}
                                    onBlur={() => setBlurred((prev) => ({ ...prev, lbId: true }))}
                                    className="font-mono"
                                    autoComplete="off"
                                  />
                                </Field>
                              )}
                            </div>
                          )}

                          {formProvider === "aliyun-nlb" && (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                              <Field
                                label="专有网络 VPC ID"
                                htmlFor="gw-vpc-id"
                                error={showVpcErr ? <span id={vpcErrId}>{vpcErr}</span> : undefined}
                              >
                                <Input
                                  id="gw-vpc-id"
                                  required
                                  value={formVpcId}
                                  onChange={(e) => {
                                    setFormVpcId(e.target.value);
                                    setDirty((prev) => ({ ...prev, vpcId: true }));
                                  }}
                                  onBlur={() => setBlurred((prev) => ({ ...prev, vpcId: true }))}
                                  className="font-mono"
                                  autoComplete="off"
                                />
                              </Field>
                            </div>
                          )}
                        </div>
                      </Card>

                      <Card>
                        <CardHeader
                          title="桌面端公网中继"
                          description="开启后，此接入节点可兼作 GamePanel Desktop 本机房间的公网联机入口"
                          actions={
                            <Switch
                              checked={formRelayEnabled}
                              onChange={setFormRelayEnabled}
                              label="开启桌面端公网中继"
                            />
                          }
                        />
                        <div className="grid grid-cols-1 gap-4 p-6 sm:grid-cols-2">
                          <Field
                            label="中继端口池"
                            htmlFor="gw-relay-port-min"
                            error={showRelayPortsErr ? <span id={relayPortsErrId}>{relayPortsErr}</span> : undefined}
                          >
                            <div className="flex items-center gap-2">
                              <Input
                                id="gw-relay-port-min"
                                type="number"
                                min={1024}
                                max={65535}
                                required={formRelayEnabled}
                                disabled={!formRelayEnabled}
                                value={formRelayPortMin}
                                onChange={(e) => {
                                  setFormRelayPortMin(e.target.value);
                                  setDirty((prev) => ({ ...prev, relayPortMin: true }));
                                }}
                                onBlur={() => setBlurred((prev) => ({ ...prev, relayPortMin: true }))}
                                aria-invalid={showRelayPortsErr ? "true" : "false"}
                                aria-describedby={showRelayPortsErr ? relayPortsErrId : undefined}
                                placeholder="30001"
                                className="font-mono"
                              />
                              <span className="shrink-0 text-sm text-[#8A90A6]">–</span>
                              <Input
                                id="gw-relay-port-max"
                                type="number"
                                min={1024}
                                max={65535}
                                required={formRelayEnabled}
                                disabled={!formRelayEnabled}
                                aria-label="结束中继端口"
                                value={formRelayPortMax}
                                onChange={(e) => {
                                  setFormRelayPortMax(e.target.value);
                                  setDirty((prev) => ({ ...prev, relayPortMax: true }));
                                }}
                                onBlur={() => setBlurred((prev) => ({ ...prev, relayPortMax: true }))}
                                aria-invalid={showRelayPortsErr ? "true" : "false"}
                                aria-describedby={showRelayPortsErr ? relayPortsErrId : undefined}
                                placeholder="39999"
                                className="font-mono"
                              />
                            </div>
                          </Field>

                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[#3D4258]">当前生效隧道入口</div>
                            <div
                              className={`mt-1.5 flex h-[38px] items-center justify-between gap-2 rounded-lg border border-[#EEF0F7] bg-[#FAFBFD] px-3 text-xs ${
                                formRelayEnabled ? "text-[#3D4258]" : "text-[#9AA0B4]"
                              }`}
                            >
                              <Mono className="truncate">
                                {effectiveRelayEndpoint || "请先填写公网连接地址"}
                              </Mono>
                              {formRelayEnabled && effectiveRelayEndpoint && (
                                <CopyButton text={effectiveRelayEndpoint} label="复制中继地址" />
                              )}
                            </div>
                            <p className="mt-1 text-xs text-[#8A90A6]">
                              {formRelayEndpoint.trim()
                                ? "已使用下方自定义覆盖地址"
                                : "默认自动跟随公网连接地址"}
                            </p>
                          </div>
                        </div>
                      </Card>

                      <Card>
                        <CardHeader
                          title="高级选项"
                          description="留空均使用系统默认推荐值，绝大多数场景无需修改"
                        />
                        <div className="space-y-4 p-6">
                          {formProvider !== "direct" && (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                              <Field
                                label="端口上限"
                                htmlFor="gw-max-ports"
                                error={showMaxPortsErr ? <span id={maxPortsErrId}>{maxPortsErr}</span> : undefined}
                              >
                                <Input
                                  id="gw-max-ports"
                                  type="number"
                                  min={0}
                                  value={formMaxPorts}
                                  onChange={(e) => {
                                    setFormMaxPorts(e.target.value);
                                    setDirty((prev) => ({ ...prev, maxPorts: true }));
                                  }}
                                  onBlur={() => setBlurred((prev) => ({ ...prev, maxPorts: true }))}
                                  placeholder="不限"
                                  className="font-mono"
                                />
                              </Field>
                              {formProvider === "envoy" && (
                                <>
                                  <Field
                                    label="回源连接超时"
                                    htmlFor="gw-connect-timeout"
                                    error={
                                      showConnTimeoutErr ? <span id={connTimeoutErrId}>{connTimeoutErr}</span> : undefined
                                    }
                                  >
                                    <Input
                                      id="gw-connect-timeout"
                                      value={formConnectTimeout}
                                      onChange={(e) => {
                                        setFormConnectTimeout(e.target.value);
                                        setDirty((prev) => ({ ...prev, connectTimeout: true }));
                                      }}
                                      onBlur={() => setBlurred((prev) => ({ ...prev, connectTimeout: true }))}
                                      placeholder="默认 5s"
                                      className="font-mono"
                                      autoComplete="off"
                                    />
                                  </Field>
                                  <Field
                                    label="UDP 会话保持超时"
                                    htmlFor="gw-udp-idle-timeout"
                                    error={showUdpIdleErr ? <span id={udpIdleErrId}>{udpIdleErr}</span> : undefined}
                                  >
                                    <Input
                                      id="gw-udp-idle-timeout"
                                      value={formUdpIdleTimeout}
                                      onChange={(e) => {
                                        setFormUdpIdleTimeout(e.target.value);
                                        setDirty((prev) => ({ ...prev, udpIdleTimeout: true }));
                                      }}
                                      onBlur={() => setBlurred((prev) => ({ ...prev, udpIdleTimeout: true }))}
                                      placeholder="默认 60s"
                                      className="font-mono"
                                      autoComplete="off"
                                    />
                                  </Field>
                                </>
                              )}
                            </div>
                          )}

                          <Field
                            label="自定义中继隧道地址"
                            htmlFor="gw-relay-endpoint"
                            hint="仅在使用域名 HTTPS 反代（wss://）时填写；留空自动跟随公网连接地址"
                            error={showRelayEndpointErr ? <span id={relayEndpointErrId}>{relayEndpointErr}</span> : undefined}
                          >
                            <Input
                              id="gw-relay-endpoint"
                              disabled={!formRelayEnabled}
                              value={formRelayEndpoint}
                              onChange={(e) => {
                                setFormRelayEndpoint(e.target.value);
                                setDirty((prev) => ({ ...prev, relayEndpoint: true }));
                              }}
                              onBlur={() => setBlurred((prev) => ({ ...prev, relayEndpoint: true }))}
                              aria-invalid={showRelayEndpointErr ? "true" : "false"}
                              aria-describedby={showRelayEndpointErr ? relayEndpointErrId : undefined}
                              placeholder={derivedRelayEndpoint || "留空自动跟随公网连接地址"}
                              className="font-mono"
                              autoComplete="off"
                            />
                          </Field>
                        </div>
                      </Card>

                      {settingsDirty && (
                        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D5DCFB] bg-white/95 px-5 py-3 shadow-[0_8px_24px_rgba(43,58,232,0.1)] backdrop-blur-sm">
                          <span className="text-sm text-[#3D4258]">有未保存的配置更改</span>
                          <div className="flex items-center gap-2">
                            <Button
                              variant="secondary"
                              type="button"
                              disabled={saving}
                              onClick={() => populateFormFields(gw)}
                            >
                              放弃更改
                            </Button>
                            <Button variant="primary" type="submit" loading={saving}>
                              保存配置
                            </Button>
                          </div>
                        </div>
                      )}
                    </form>

                    <Card>
                      <CardHeader title="危险操作" />
                      <div className="divide-y divide-[#EEF0F7]">
                        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
                          <div>
                            <div className="text-sm font-medium text-[#14161F]">
                              {gw.disabled ? "恢复网络接入" : "停用网络接入"}
                            </div>
                            <div className="mt-0.5 text-xs text-[#8A90A6]">
                              停用后将撤销公网转发映射，计算节点与游戏实例自身仍可继续运行。
                            </div>
                          </div>
                          <Button variant="secondary" onClick={() => setToggleTarget(gw)}>
                            {gw.disabled ? "恢复启用" : "停用接入"}
                          </Button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
                          <div>
                            <div className="text-sm font-medium text-[#B42318]">删除网络接入</div>
                            <div className="mt-0.5 text-xs text-[#8A90A6]">
                              {deleteBlocked
                                ? `当前仍关联 ${deleteBlockedParts.join("与")}，请先解绑后再删除。`
                                : "删除后无法恢复，将同时释放此接入的端口池配置。"}
                            </div>
                          </div>
                          <Button
                            variant="danger"
                            disabled={deleteBlocked}
                            title={deleteBlocked ? `需先解绑 ${deleteBlockedParts.join("与")}` : undefined}
                            icon={<Trash2 className="h-4 w-4" aria-hidden />}
                            onClick={() => setDeleteTarget(gw)}
                          >
                            删除接入
                          </Button>
                        </div>
                      </div>
                    </Card>
                  </div>
                );
              })()}
            </div>
          );
        })()
      )}

      <GatewayMetricsModal
        gw={metricsGateway}
        samples={metricsSamples}
        loading={metricsLoading}
        windowValue={metricsWindow}
        onWindowChange={setMetricsWindow}
        onClose={() => setMetricsGateway(null)}
      />

      <Modal
        open={modalOpen}
        onClose={closeEditModal}
        title={editingTarget ? `编辑网络接入 · ${editingTarget.metadata.name}` : "添加网络接入"}
        width="max-w-xl"
        footer={
          <>
            <Button variant="ghost" onClick={closeEditModal} disabled={saving}>
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="gateway-form"
              loading={saving}
              disabled={editingTarget ? !hasGatewayFormChanges(editingTarget, true) : false}
            >
              {editingTarget ? "保存修改" : "添加接入"}
            </Button>
          </>
        }
      >
        <form id="gateway-form" onSubmit={(e) => void submitGatewayForm(e, editingTarget, true)} noValidate>
          <div className="min-h-[380px] space-y-4">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Field
                label="名称"
                htmlFor="gw-name"
                error={showNameErr ? <span id={nameErrId}>{nameErr}</span> : undefined}
              >
                <Input
                  id="gw-name"
                  required
                  value={formName}
                  disabled={Boolean(editingTarget)}
                  onChange={(e) => {
                    setFormName(e.target.value);
                    setDirty((prev) => ({ ...prev, name: true }));
                  }}
                  onBlur={() => setBlurred((prev) => ({ ...prev, name: true }))}
                  aria-invalid={showNameErr ? "true" : "false"}
                  aria-describedby={showNameErr ? nameErrId : undefined}
                  placeholder="小写字母、数字和短横线"
                  autoComplete="off"
                />
              </Field>

              <Field label="接入方式" htmlFor="gw-provider">
                <Select
                  id="gw-provider"
                  value={formProvider}
                  disabled={providerLocked}
                  title={providerLocked ? "已有计算节点或运行中服务器关联，无法切换接入方式" : undefined}
                  onChange={(e) => {
                    setFormProvider(e.target.value as GatewayProvider);
                    setSubmitted(false);
                  }}
                >
                  <option value="direct">节点直连</option>
                  <option value="envoy">Envoy 边缘转发</option>
                  <option value="tencent-clb">腾讯云负载均衡</option>
                  <option value="aliyun-nlb">阿里云负载均衡</option>
                </Select>
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Field
                label="公网连接地址"
                htmlFor="gw-address"
                error={showAddrErr ? <span id={addrErrId}>{addrErr}</span> : undefined}
              >
                <Input
                  id="gw-address"
                  required
                  value={formAddress}
                  onChange={(e) => {
                    setFormAddress(e.target.value);
                    setDirty((prev) => ({ ...prev, address: true }));
                  }}
                  onBlur={() => setBlurred((prev) => ({ ...prev, address: true }))}
                  aria-invalid={showAddrErr ? "true" : "false"}
                  aria-describedby={showAddrErr ? addrErrId : undefined}
                  placeholder="域名或公网 IP"
                  className="font-mono"
                  autoComplete="off"
                />
              </Field>

              <Field
                label={isCloudLB ? "所属地域" : "所属地域（选填）"}
                htmlFor="gw-region"
                error={showRegionErr ? <span id={regionErrId}>{regionErr}</span> : undefined}
              >
                <Input
                  id="gw-region"
                  required={isCloudLB}
                  value={formRegion}
                  onChange={(e) => {
                    setFormRegion(e.target.value);
                    setDirty((prev) => ({ ...prev, region: true }));
                  }}
                  onBlur={() => setBlurred((prev) => ({ ...prev, region: true }))}
                  aria-invalid={showRegionErr ? "true" : "false"}
                  aria-describedby={showRegionErr ? regionErrId : undefined}
                  placeholder={meta.regionPlaceholder}
                  autoComplete="off"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <Field
                label="起始公网端口"
                htmlFor="gw-port-min"
                error={showPortsErr ? <span id={portsErrId}>{portsErr}</span> : undefined}
              >
                <Input
                  id="gw-port-min"
                  type={formProvider === "direct" ? "text" : "number"}
                  min={1024}
                  max={65535}
                  required={formProvider !== "direct"}
                  disabled={formProvider === "direct"}
                  value={formProvider === "direct" ? "" : formPortMin}
                  placeholder={formProvider === "direct" ? "同节点端口" : undefined}
                  onChange={(e) => {
                    setFormPortMin(e.target.value);
                    setDirty((prev) => ({ ...prev, portMin: true }));
                  }}
                  onBlur={() => setBlurred((prev) => ({ ...prev, portMin: true }))}
                  aria-invalid={showPortsErr ? "true" : "false"}
                  aria-describedby={showPortsErr ? portsErrId : undefined}
                  className="font-mono"
                />
              </Field>
              <Field label="结束公网端口" htmlFor="gw-port-max">
                <Input
                  id="gw-port-max"
                  type={formProvider === "direct" ? "text" : "number"}
                  min={1024}
                  max={65535}
                  required={formProvider !== "direct"}
                  disabled={formProvider === "direct"}
                  value={formProvider === "direct" ? "" : formPortMax}
                  placeholder={formProvider === "direct" ? "同节点端口" : undefined}
                  onChange={(e) => {
                    setFormPortMax(e.target.value);
                    setDirty((prev) => ({ ...prev, portMax: true }));
                  }}
                  onBlur={() => setBlurred((prev) => ({ ...prev, portMax: true }))}
                  aria-invalid={showPortsErr ? "true" : "false"}
                  aria-describedby={showPortsErr ? portsErrId : undefined}
                  className="font-mono"
                />
              </Field>
              <Field
                label="端口上限（选填）"
                htmlFor="gw-max-ports"
                error={showMaxPortsErr ? <span id={maxPortsErrId}>{maxPortsErr}</span> : undefined}
              >
                <Input
                  id="gw-max-ports"
                  type={formProvider === "direct" ? "text" : "number"}
                  min={0}
                  disabled={formProvider === "direct"}
                  value={formProvider === "direct" ? "" : formMaxPorts}
                  onChange={(e) => {
                    setFormMaxPorts(e.target.value);
                    setDirty((prev) => ({ ...prev, maxPorts: true }));
                  }}
                  onBlur={() => setBlurred((prev) => ({ ...prev, maxPorts: true }))}
                  aria-invalid={showMaxPortsErr ? "true" : "false"}
                  aria-describedby={showMaxPortsErr ? maxPortsErrId : undefined}
                  placeholder={formProvider === "direct" ? "—" : "不限"}
                  className="font-mono"
                />
              </Field>
            </div>

            {formProvider === "envoy" && (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <Field
                  label="回源连接超时（选填）"
                  htmlFor="gw-connect-timeout"
                  error={showConnTimeoutErr ? <span id={connTimeoutErrId}>{connTimeoutErr}</span> : undefined}
                >
                  <Input
                    id="gw-connect-timeout"
                    value={formConnectTimeout}
                    onChange={(e) => {
                      setFormConnectTimeout(e.target.value);
                      setDirty((prev) => ({ ...prev, connectTimeout: true }));
                    }}
                    onBlur={() => setBlurred((prev) => ({ ...prev, connectTimeout: true }))}
                    placeholder="默认 5s"
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
                <Field
                  label="UDP 会话保持超时（选填）"
                  htmlFor="gw-udp-idle-timeout"
                  error={showUdpIdleErr ? <span id={udpIdleErrId}>{udpIdleErr}</span> : undefined}
                >
                  <Input
                    id="gw-udp-idle-timeout"
                    value={formUdpIdleTimeout}
                    onChange={(e) => {
                      setFormUdpIdleTimeout(e.target.value);
                      setDirty((prev) => ({ ...prev, udpIdleTimeout: true }));
                    }}
                    onBlur={() => setBlurred((prev) => ({ ...prev, udpIdleTimeout: true }))}
                    placeholder="默认 60s（如 120s）"
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
              </div>
            )}

            {formProvider === "tencent-clb" && (
              <Field
                label="负载均衡实例 ID"
                htmlFor="gw-lb-id"
                error={showLbErr ? <span id={lbErrId}>{lbErr}</span> : undefined}
              >
                <Input
                  id="gw-lb-id"
                  required
                  value={formLoadBalancerId}
                  onChange={(e) => {
                    setFormLoadBalancerId(e.target.value);
                    setDirty((prev) => ({ ...prev, lbId: true }));
                  }}
                  onBlur={() => setBlurred((prev) => ({ ...prev, lbId: true }))}
                  aria-invalid={showLbErr ? "true" : "false"}
                  aria-describedby={showLbErr ? lbErrId : undefined}
                  placeholder="lb-xxxxxxxx"
                  className="font-mono"
                  autoComplete="off"
                />
              </Field>
            )}

            {formProvider === "aliyun-nlb" && (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <Field
                  label="负载均衡实例 ID"
                  htmlFor="gw-lb-id"
                  error={showLbErr ? <span id={lbErrId}>{lbErr}</span> : undefined}
                >
                  <Input
                    id="gw-lb-id"
                    required
                    value={formLoadBalancerId}
                    onChange={(e) => {
                      setFormLoadBalancerId(e.target.value);
                      setDirty((prev) => ({ ...prev, lbId: true }));
                    }}
                    onBlur={() => setBlurred((prev) => ({ ...prev, lbId: true }))}
                    aria-invalid={showLbErr ? "true" : "false"}
                    aria-describedby={showLbErr ? lbErrId : undefined}
                    placeholder="nlb-xxxxxxxx"
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
                <Field
                  label="专有网络 VPC ID"
                  htmlFor="gw-vpc-id"
                  error={showVpcErr ? <span id={vpcErrId}>{vpcErr}</span> : undefined}
                >
                  <Input
                    id="gw-vpc-id"
                    required
                    value={formVpcId}
                    onChange={(e) => {
                      setFormVpcId(e.target.value);
                      setDirty((prev) => ({ ...prev, vpcId: true }));
                    }}
                    onBlur={() => setBlurred((prev) => ({ ...prev, vpcId: true }))}
                    aria-invalid={showVpcErr ? "true" : "false"}
                    aria-describedby={showVpcErr ? vpcErrId : undefined}
                    placeholder="vpc-xxxxxxxx"
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
              </div>
            )}

            <div className="space-y-3.5 border-t border-[#EEF0F7] pt-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-[14px] font-medium text-[#14161F]">桌面端公网中继</div>
                  <div className="mt-0.5 text-xs text-[#8A90A6]">
                    开启后，此接入节点可兼作 GamePanel Desktop 本机房间的公网联机入口。
                  </div>
                </div>
                <Switch
                  checked={formRelayEnabled}
                  onChange={setFormRelayEnabled}
                  label="开启桌面端公网中继"
                />
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <Field
                  label="中继隧道地址"
                  htmlFor="gw-modal-relay-endpoint"
                  error={showRelayEndpointErr ? <span id={relayEndpointErrId}>{relayEndpointErr}</span> : undefined}
                >
                  <Input
                    id="gw-modal-relay-endpoint"
                    disabled={!formRelayEnabled}
                    value={formRelayEndpoint}
                    onChange={(e) => {
                      setFormRelayEndpoint(e.target.value);
                      setDirty((prev) => ({ ...prev, relayEndpoint: true }));
                    }}
                    onBlur={() => setBlurred((prev) => ({ ...prev, relayEndpoint: true }))}
                    aria-invalid={showRelayEndpointErr ? "true" : "false"}
                    aria-describedby={showRelayEndpointErr ? relayEndpointErrId : undefined}
                    placeholder={
                      formAddress.trim()
                        ? `ws://${formAddress.trim()}:18443/relay/v1/connect`
                        : "ws://106.55.4.182:18443/relay/v1/connect"
                    }
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-3.5">
                    <Field label="起始中继端口" htmlFor="gw-modal-relay-port-min">
                      <Input
                        id="gw-modal-relay-port-min"
                        type="number"
                        min={1024}
                        max={65535}
                        required={formRelayEnabled}
                        disabled={!formRelayEnabled}
                        value={formRelayPortMin}
                        onChange={(e) => {
                          setFormRelayPortMin(e.target.value);
                          setDirty((prev) => ({ ...prev, relayPortMin: true }));
                        }}
                        onBlur={() => setBlurred((prev) => ({ ...prev, relayPortMin: true }))}
                        aria-invalid={showRelayPortsErr ? "true" : "false"}
                        aria-describedby={showRelayPortsErr ? relayPortsErrId : undefined}
                        placeholder="30001"
                        className="font-mono"
                      />
                    </Field>
                    <Field label="结束中继端口" htmlFor="gw-modal-relay-port-max">
                      <Input
                        id="gw-modal-relay-port-max"
                        type="number"
                        min={1024}
                        max={65535}
                        required={formRelayEnabled}
                        disabled={!formRelayEnabled}
                        value={formRelayPortMax}
                        onChange={(e) => {
                          setFormRelayPortMax(e.target.value);
                          setDirty((prev) => ({ ...prev, relayPortMax: true }));
                        }}
                        onBlur={() => setBlurred((prev) => ({ ...prev, relayPortMax: true }))}
                        aria-invalid={showRelayPortsErr ? "true" : "false"}
                        aria-describedby={showRelayPortsErr ? relayPortsErrId : undefined}
                        placeholder="39999"
                        className="font-mono"
                      />
                    </Field>
                  </div>
                  {showRelayPortsErr && (
                    <p id={relayPortsErrId} className="text-[13px] text-[#B42318]">
                      {relayPortsErr}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {Boolean(editingTarget) && (
              <div className="flex items-center justify-between gap-4 border-t border-[#EEF0F7] pt-4">
                <div className="text-[14px] font-medium text-[#14161F]">停用此网络接入</div>
                <Switch checked={formDisabled} onChange={setFormDisabled} label="停用此网络接入" />
              </div>
            )}
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={
          toggleTarget?.disabled
            ? `启用网络接入 ${toggleTarget.metadata.name}？`
            : `停用网络接入 ${toggleTarget?.metadata.name ?? ""}？`
        }
        body={
          toggleTarget?.disabled
            ? "启用后，系统将为绑定该接入的运行中服务器重新同步公网连接地址。"
            : "停用后，通过该接入对外服务的服务器将停止公网映射，计算节点自身仍可继续运行。"
        }
        confirmLabel={toggleTarget?.disabled ? "确认启用" : "确认停用"}
        loading={toggleBusy}
        onConfirm={() => void handleToggleDisabled()}
        onClose={() => !toggleBusy && setToggleTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`删除网络接入 ${deleteTarget?.metadata.name ?? ""}？`}
        body="仅当没有任何计算节点或服务器端口映射引用该接入时才可删除。"
        confirmLabel="确认删除"
        danger
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => !deleting && setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(rotateTarget)}
        title={`重置 ${rotateTarget?.metadata.name ?? ""} 的接入凭证？`}
        body="重置后将生成新的专属接入凭证，旧凭证会立即失效（同时影响 Envoy 转发与桌面端中继），需在接入服务器重新执行启动命令。"
        confirmLabel="确认重置"
        danger
        loading={Boolean(tokenBusy)}
        onConfirm={async () => {
          if (!rotateTarget) return;
          const target = rotateTarget;
          await issueGatewayToken(target);
          setRotateTarget(null);
        }}
        onClose={() => !tokenBusy && setRotateTarget(null)}
      />

      <Modal
        open={Boolean(issued)}
        onClose={() => setIssued(null)}
        title={`接入凭证与一键部署 · ${issued?.gateway ?? ""}`}
        width="max-w-xl"
        footer={
          <Button variant="primary" onClick={() => setIssued(null)}>
            我已保存
          </Button>
        }
      >
        {issued && (() => {
          const isEnvoyIssued = issued.provider === "envoy";
          const relayEnabled = Boolean(issued.relay?.enabled);
          const deployCmd = buildGatewayDockerCommand({
            gatewayName: issued.gateway,
            provider: issued.provider,
            xdsEndpointRaw: xdsEndpoint,
            apiEndpointRaw: apiEndpoint,
            token: issued.token,
            relay: issued.relay,
          });
          const pMin = issued.portMin ?? 20000;
          const pMax = issued.portMax ?? 40000;
          const relayPort = parseRelayListenPort(issued.relay?.endpoint);
          const rMin = issued.relay?.portRange?.min ?? 30001;
          const rMax = issued.relay?.portRange?.max ?? 39999;
          return (
            <div className="space-y-4">
              <div className={`grid grid-cols-1 gap-3.5 ${isEnvoyIssued && relayEnabled ? "sm:grid-cols-2" : ""}`}>
                {isEnvoyIssued && (
                  <Field label="控制面 xDS 地址" htmlFor="gw-xds-endpoint">
                    <Input
                      id="gw-xds-endpoint"
                      value={xdsEndpoint}
                      onChange={(e) => setXdsEndpoint(e.target.value)}
                      placeholder="100.88.0.2:18000"
                      className="font-mono"
                      autoComplete="off"
                    />
                  </Field>
                )}
                {relayEnabled && (
                  <Field label="控制面 API 地址" htmlFor="gw-api-endpoint">
                    <Input
                      id="gw-api-endpoint"
                      value={apiEndpoint}
                      onChange={(e) => setApiEndpoint(e.target.value)}
                      placeholder="http://100.88.0.2:28080"
                      className="font-mono"
                      autoComplete="off"
                    />
                  </Field>
                )}
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-[#5B6075]">网关接入凭证</div>
                <div className="flex items-start gap-2 rounded-xl bg-[#F7F8FC] p-3.5">
                  <Mono className="min-w-0 flex-1 break-all text-[13px] text-[#14161F]">{issued.token}</Mono>
                  <CopyButton text={issued.token} label="复制凭证" />
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-[#5B6075]">
                  {isEnvoyIssued && relayEnabled
                    ? "接入服务器一键启动命令（含 Envoy 转发与桌面端中继）"
                    : relayEnabled
                      ? "桌面端中继启动命令"
                      : "转发服务器启动命令"}
                </div>
                <div className="flex items-start gap-2 rounded-xl bg-[#F7F8FC] p-3.5">
                  <Mono className="min-w-0 flex-1 break-all text-[12px] text-[#14161F]">{deployCmd}</Mono>
                  <CopyButton text={deployCmd} label="复制启动命令" />
                </div>
              </div>
              <p className="text-[13px] text-[#B54708]">
                {isEnvoyIssued && relayEnabled
                  ? `请放行转发端口 TCP/UDP ${pMin}–${pMax}、中继控制端口 ${relayPort}/TCP 及中继端口 TCP/UDP ${rMin}–${rMax}；凭证仅显示一次。`
                  : relayEnabled
                    ? `请放行中继控制端口 ${relayPort}/TCP 及中继端口 TCP/UDP ${rMin}–${rMax}；凭证仅显示一次。`
                    : `请确保转发机已放行 TCP/UDP ${pMin}–${pMax} 端口；凭证仅显示一次。`}
              </p>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
