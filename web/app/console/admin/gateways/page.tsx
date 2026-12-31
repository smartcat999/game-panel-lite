"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowLeft,
  Eye,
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
import { getWebLocale, trfWeb, trWeb, useWebI18n } from "../../../lib/i18n";
import { useConsole } from "../../ConsoleProvider";
import {
  GatewayMetricsCard,
  GatewayMetricsModal,
  GatewayStatusBadge,
} from "../../../components/console/admin/GatewayCharts";
import {
  GatewayP2PComponentRow,
  GatewayP2PPeersModal,
  GatewayP2PRoomsTable,
  GatewayProbeModal,
} from "../../../components/console/admin/GatewayP2POps";
import { validateName } from "../../../components/console/admin/validation";
import { openFloatingToolbox } from "../../../components/console/FloatingToolbox";
import { formatBytes, formatRateBytes, relativeTime } from "../../lib/format";
import { tenantRoute, tenantServerRoute } from "../../lib/routes";
import { errorMessage } from "../../lib/session";
import { patchUrlParams, readUrlEnum, readUrlParam } from "../../lib/urlState";
import { subscribeResourceWatch } from "../../lib/ws";
import type {
  ExposureItem,
  GatewayItem,
  GatewayMetricSample,
  GatewayMetricsResponse,
  GatewayP2PMetricsResponse,
  GatewayProbeResult,
  GatewayProvider,
  KubeList,
  P2PActiveRoomItem,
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
  const label = PROVIDER_META[provider]?.label;
  return label ? trWeb(label) : provider;
}

function validateAddress(v: string): string {
  const s = v.trim();
  if (!s) return trWeb("请填写公网连接域名或 IP");
  if (/[\s/\\]/.test(s)) return trWeb("连接地址不能包含空格或斜杠");
  return "";
}

function validatePortBounds(minRaw: string, maxRaw: string): string {
  if (!/^\d+$/.test(minRaw.trim()) || !/^\d+$/.test(maxRaw.trim())) {
    return trWeb("端口范围需填写整数（1024–65535）");
  }
  const min = parseInt(minRaw.trim(), 10);
  const max = parseInt(maxRaw.trim(), 10);
  if (min < 1024 || max > 65535 || min > max) {
    return trWeb("端口范围需满足 1024 ≤ 起始端口 ≤ 结束端口 ≤ 65535");
  }
  return "";
}

function validateMaxPorts(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (!/^\d+$/.test(s)) return trWeb("端口上限需填写非负整数，留空表示不限");
  return "";
}

function validateDurationField(raw: string, label: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (!/^\d+(?:ms|s|m|h)$/.test(s)) return trfWeb("{label}需填写合法时长（如 5s 或 60s）", { label });
  return "";
}

function validateRelayEndpoint(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (!/^wss?:\/\/\S+$/i.test(s)) return trWeb("中继接入地址需以 ws:// 或 wss:// 开头且不含空格");
  return "";
}

function formatRelayEntryDisplay(endpoint: string, fallbackHost: string): { hostPort: string; schemeLabel: string } {
  const trimmed = endpoint.trim();
  if (trimmed) {
    try {
      const u = new URL(trimmed);
      return {
        hostPort: u.host || fallbackHost || trimmed,
        schemeLabel: u.protocol === "wss:" ? "WSS" : "WS",
      };
    } catch {
      // Fallback to raw display if not a standard URL
    }
  }
  return { hostPort: trimmed || fallbackHost || "—", schemeLabel: "WS" };
}

function validateRelayPortBounds(
  relayMinRaw: string,
  relayMaxRaw: string,
  gwProvider: GatewayProvider,
  gwMinRaw: string,
  gwMaxRaw: string,
): string {
  if (!/^\d+$/.test(relayMinRaw.trim()) || !/^\d+$/.test(relayMaxRaw.trim())) {
    return trWeb("中继端口范围需填写整数（1024–65535）");
  }
  const rMin = parseInt(relayMinRaw.trim(), 10);
  const rMax = parseInt(relayMaxRaw.trim(), 10);
  if (rMin < 1024 || rMax > 65535 || rMin > rMax) {
    return trWeb("中继端口范围需满足 1024 ≤ 起始端口 ≤ 结束端口 ≤ 65535");
  }
  if (gwProvider === "direct") return "";
  const gMin = parseInt(gwMinRaw.trim(), 10);
  const gMax = parseInt(gwMaxRaw.trim(), 10);
  if (Number.isFinite(gMin) && Number.isFinite(gMax) && rMin <= gMax && gMin <= rMax) {
    return trfWeb("中继端口范围（{relayMin}–{relayMax}）不能与接入端口范围（{gwMin}–{gwMax}）重叠", {
      relayMin: rMin,
      relayMax: rMax,
      gwMin: gMin,
      gwMax: gMax,
    });
  }
  return "";
}

const DEFAULT_RELAY_IMAGE =
  "registry.cn-hangzhou.aliyuncs.com/gamepanel-lite/gamepanel-relay-server:latest";
const DEFAULT_P2P_NODE_IMAGE =
  "registry.cn-hangzhou.aliyuncs.com/gamepanel-lite/gamepanel-p2p-node:latest";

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
  p2p?: GatewayItem["p2p"];
}): string {
  const { gatewayName, provider, xdsEndpointRaw, apiEndpointRaw, token, relay, p2p } = opts;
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
  if (p2p?.enabled) {
    const p2pPort = p2p.port || 11010;
    const p2pBw = p2p.bandwidthLimitMB || 10;
    const apiUrl = apiEndpointRaw.trim().replace(/\/+$/, "") || defaultApiEndpoint();
    parts.push(
      `docker pull ${DEFAULT_P2P_NODE_IMAGE}`,
      `(docker rm -f gamepanel-p2p-${gatewayName} >/dev/null 2>&1 || true)`,
      `docker run -d --name gamepanel-p2p-${gatewayName} --restart unless-stopped --network host ` +
        `-e GP_P2P_SIGNAL_PORT=${p2pPort} ` +
        `-e GP_P2P_BW_LIMIT_MB=${p2pBw} ` +
        `-e GP_P2P_CONTROL_PLANE_URL=${shellQuote(apiUrl)} ` +
        `-e GP_P2P_GATEWAY_NAME=${shellQuote(gatewayName)} ` +
        `-e GP_P2P_GATEWAY_TOKEN=${shellQuote(token)} ` +
        DEFAULT_P2P_NODE_IMAGE,
    );
  }
  return parts.join(" && ");
}

function exposurePhaseMeta(phase?: string): { label: string; tone: "success" | "warning" | "danger" | "neutral" } {
  switch (phase) {
    case "Programmed":
      return { label: trWeb("已生效"), tone: "success" };
    case "Pending":
      return { label: trWeb("同步中"), tone: "warning" };
    case "Releasing":
      return { label: trWeb("回收中"), tone: "neutral" };
    case "Failed":
      return { label: trWeb("同步失败"), tone: "danger" };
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

function formatHeartbeatTooltip(iso?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return trfWeb("最近心跳：{time}", {
    time: d.toLocaleTimeString(getWebLocale() === "en" ? "en-US" : "zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  });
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
  const { t, tf } = useWebI18n();
  const router = useRouter();

  const [liveGateways, setLiveGateways] = useState<GatewayItem[]>([]);
  const [clusterExposures, setClusterExposures] = useState<ExposureItem[]>([]);
  const [clusterRelays, setClusterRelays] = useState<RelayLeaseItem[]>([]);
  const [filter, setFilter] = useState<ProviderFilter>("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ViewMode>("cards");

  const [selectedGatewayName, setSelectedGatewayName] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<GatewayDetailTab>("overview");
  const [channelFilter, setChannelFilter] = useState<"ports" | "p2p">("ports");
  const [urlHydrated, setUrlHydrated] = useState(false);

  const [p2pMetrics, setP2PMetrics] = useState<GatewayP2PMetricsResponse | null>(null);
  const [drainingBusy, setDrainingBusy] = useState(false);
  const [inspectP2PRoom, setInspectP2PRoom] = useState<P2PActiveRoomItem | null>(null);
  const [probeOpen, setProbeOpen] = useState(false);
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeResult, setProbeResult] = useState<GatewayProbeResult | null>(null);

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
  const [formRelayDraining, setFormRelayDraining] = useState(false);
  const [formRelayEndpoint, setFormRelayEndpoint] = useState("");
  const [formRelayPortMin, setFormRelayPortMin] = useState("30001");
  const [formRelayPortMax, setFormRelayPortMax] = useState("39999");
  const [formP2PEnabled, setFormP2PEnabled] = useState(false);
  const [formP2PPort, setFormP2PPort] = useState("11010");
  const [formP2PDraining, setFormP2PDraining] = useState(false);
  const [formP2PRelayMode, setFormP2PRelayMode] = useState<"auto" | "coordinate-only">("auto");
  const [formP2PBwLimitMB, setFormP2PBwLimitMB] = useState("10");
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
    p2p?: GatewayItem["p2p"];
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

  const loadP2PMetrics = useCallback(
    async (gwName: string, win: "15m" | "1h" | "6h") => {
      try {
        const res = await apiFetch(
          `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(gwName)}/p2p-metrics?window=${win}`,
        );
        if (!res.ok) return;
        const body = (await res.json()) as GatewayP2PMetricsResponse;
        setP2PMetrics(body);
      } catch {
        // transient polling blip
      }
    },
    [apiFetch],
  );

  useEffect(() => {
    if (!selectedGateway || (detailTab !== "overview" && detailTab !== "mappings")) return;
    const gwName = selectedGateway.metadata.name;
    void loadP2PMetrics(gwName, metricsWindow);
    const id = window.setInterval(() => {
      void loadP2PMetrics(gwName, metricsWindow);
    }, 15000);
    return () => window.clearInterval(id);
  }, [selectedGateway, detailTab, metricsWindow, loadP2PMetrics]);

  const runGatewayProbe = useCallback(
    async (gwName: string) => {
      setProbeOpen(true);
      setProbeLoading(true);
      try {
        const res = await apiFetch(
          `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(gwName)}/p2p-probe`,
          { method: "POST" },
        );
        if (!res.ok) throw new Error(await errorMessage(res, t("连通性检测失败")));
        setProbeResult((await res.json()) as GatewayProbeResult);
      } catch (err) {
        toast("error", err instanceof Error ? err.message : t("连通性检测失败"));
      } finally {
        setProbeLoading(false);
      }
    },
    [apiFetch, t, toast],
  );

  const toggleGatewayRelayDrain = useCallback(
    async (gw: GatewayItem) => {
      setDrainingBusy(true);
      try {
        const nextDraining = !Boolean(gw.relay?.draining);
        const res = await apiFetch(
          `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(gw.metadata.name)}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              relay: {
                ...gw.relay,
                enabled: true,
                draining: nextDraining,
              },
            }),
          },
        );
        if (!res.ok) throw new Error(await errorMessage(res, t("更新中继调度状态失败")));
        toast("success", nextDraining ? t("已设为维护摘除") : t("已恢复中继调度"));
        await Promise.all([reload(), loadGatewaySnapshots()]);
      } catch (err) {
        toast("error", err instanceof Error ? err.message : t("更新中继调度状态失败"));
      } finally {
        setDrainingBusy(false);
      }
    },
    [apiFetch, loadGatewaySnapshots, reload, t, toast],
  );

  const toggleGatewayP2PDrain = useCallback(
    async (gw: GatewayItem) => {
      setDrainingBusy(true);
      try {
        const nextDraining = !Boolean(gw.p2p?.draining);
        const res = await apiFetch(
          `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(gw.metadata.name)}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              p2p: {
                ...gw.p2p,
                enabled: true,
                port: gw.p2p?.port || 11010,
                relayMode: gw.p2p?.relayMode || "auto",
                bandwidthLimitMB: gw.p2p?.bandwidthLimitMB || 10,
                draining: nextDraining,
              },
            }),
          },
        );
        if (!res.ok) throw new Error(await errorMessage(res, t("更新 P2P 调度状态失败")));
        toast("success", nextDraining ? t("已设为维护摘除") : t("已恢复 P2P 调度"));
        await Promise.all([reload(), loadGatewaySnapshots(), loadP2PMetrics(gw.metadata.name, metricsWindow)]);
      } catch (err) {
        toast("error", err instanceof Error ? err.message : t("更新 P2P 调度状态失败"));
      } finally {
        setDrainingBusy(false);
      }
    },
    [apiFetch, loadGatewaySnapshots, loadP2PMetrics, metricsWindow, reload, t, toast],
  );

  const disconnectGatewayP2PRoom = useCallback(
    async (gwName: string, room: P2PActiveRoomItem) => {
      if (!room.lobbyName) return;
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/gateways/${encodeURIComponent(gwName)}/p2p-rooms/${encodeURIComponent(room.lobbyName)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("强制下架房间失败")));
      toast("success", tf("已强制下架「{title}」", { title: room.title }));
      await loadP2PMetrics(gwName, metricsWindow);
    },
    [apiFetch, loadP2PMetrics, metricsWindow, t, tf, toast],
  );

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
    setFormRelayDraining(Boolean(gw.relay?.draining));
    setFormRelayEndpoint(customRelayEndpointOf(gw));
    const fallbackRelayMin = gw.portRange?.max && gw.portRange.max >= 30000 && gw.portRange.max < 39999
      ? gw.portRange.max + 1
      : 30001;
    setFormRelayPortMin(gw.relay?.portRange?.min ? String(gw.relay.portRange.min) : String(fallbackRelayMin));
    setFormRelayPortMax(gw.relay?.portRange?.max ? String(gw.relay.portRange.max) : "39999");
    setFormP2PEnabled(Boolean(gw.p2p?.enabled));
    setFormP2PPort(gw.p2p?.port ? String(gw.p2p.port) : "11010");
    setFormP2PDraining(Boolean(gw.p2p?.draining));
    setFormP2PRelayMode(gw.p2p?.relayMode === "coordinate-only" ? "coordinate-only" : "auto");
    setFormP2PBwLimitMB(gw.p2p?.bandwidthLimitMB ? String(gw.p2p.bandwidthLimitMB) : "10");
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
    setFormRelayDraining(false);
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
  const nameErr = activeEditTarget ? "" : validateName(formName, t("接入名称"));
  const addrErr = validateAddress(formAddress);
  const regionErr = isCloudLB && !formRegion.trim() ? t("请填写云负载均衡所在地域") : "";
  const lbErr = isCloudLB && !formLoadBalancerId.trim() ? t("请填写负载均衡实例 ID") : "";
  const vpcErr = formProvider === "aliyun-nlb" && !formVpcId.trim() ? t("请填写专有网络 VPC ID") : "";
  const portsErr = formProvider === "direct" ? "" : validatePortBounds(formPortMin, formPortMax);
  const maxPortsErr = formProvider === "direct" ? "" : validateMaxPorts(formMaxPorts);
  const connTimeoutErr = formProvider === "envoy" ? validateDurationField(formConnectTimeout, t("连接超时")) : "";
  const udpIdleErr = formProvider === "envoy" ? validateDurationField(formUdpIdleTimeout, t("UDP 会话超时")) : "";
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
      if (formRelayDraining !== Boolean(target.relay?.draining)) return true;
      if (formRelayEndpoint.trim() !== customRelayEndpointOf(target)) return true;
      const origRelayMin = target.relay?.portRange?.min ? String(target.relay.portRange.min) : "30001";
      const origRelayMax = target.relay?.portRange?.max ? String(target.relay.portRange.max) : "39999";
      if (formRelayPortMin.trim() !== origRelayMin || formRelayPortMax.trim() !== origRelayMax) return true;
    }
    const origP2PEnabled = Boolean(target.p2p?.enabled);
    if (formP2PEnabled !== origP2PEnabled) return true;
    if (formP2PEnabled) {
      if (formP2PPort.trim() !== String(target.p2p?.port || 11010)) return true;
      if (formP2PDraining !== Boolean(target.p2p?.draining)) return true;
      if (formP2PRelayMode !== (target.p2p?.relayMode === "coordinate-only" ? "coordinate-only" : "auto")) return true;
      if (formP2PBwLimitMB.trim() !== String(target.p2p?.bandwidthLimitMB || 10)) return true;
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
          draining: formRelayDraining,
          endpoint: formRelayEndpoint.trim() || (formAddress.trim() ? `ws://${formAddress.trim()}:18443/relay/v1/connect` : ""),
          portRange: { min: parseInt(formRelayPortMin.trim(), 10), max: parseInt(formRelayPortMax.trim(), 10) },
        }
      : { enabled: false };
    payload.p2p = formP2PEnabled
      ? {
          enabled: true,
          port: parseInt(formP2PPort.trim(), 10) || 11010,
          draining: formP2PDraining,
          relayMode: formP2PRelayMode,
          bandwidthLimitMB: parseInt(formP2PBwLimitMB.trim(), 10) || 10,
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
      if (!res.ok) throw new Error(await errorMessage(res, target ? t("更新网络接入失败") : t("添加网络接入失败")));
      const updatedGw = (await res.json().catch(() => null)) as GatewayItem | null;
      const gwName = formName.trim();
      toast(
        "success",
        target
          ? tf("网络接入 {name} 已更新", { name: target.metadata.name })
          : tf("网络接入 {name} 已添加", { name: gwName }),
      );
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
      toast("error", err instanceof Error ? err.message : t("保存网络接入失败"));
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
      if (!res.ok) throw new Error(await errorMessage(res, t("签发网关接入凭证失败")));
      const sess = (await res.json()) as { token?: string };
      const rawToken = (sess.token || "").trim();
      if (!rawToken) throw new Error(t("服务端未返回网关接入凭证"));
      setXdsEndpoint((cur) => cur || defaultXdsEndpoint());
      setApiEndpoint((cur) => cur || defaultApiEndpoint());
      setIssued({
        gateway: gatewayName,
        provider: gw.provider,
        token: rawToken,
        portMin: gw.portRange?.min,
        portMax: gw.portRange?.max,
        relay: gw.relay,
        p2p: gw.p2p,
      });
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("签发网关接入凭证失败"));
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
      if (!res.ok) throw new Error(await errorMessage(res, t("更新状态失败")));
      toast(
        "success",
        !toggleTarget.disabled
          ? tf("已停用 {name}", { name: toggleTarget.metadata.name })
          : tf("已启用 {name}", { name: toggleTarget.metadata.name }),
      );
      setToggleTarget(null);
      await Promise.all([reload(), loadGatewaySnapshots()]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("更新状态失败"));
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
      if (!res.ok) throw new Error(await errorMessage(res, t("删除网络接入失败")));
      toast("success", tf("已删除网络接入 {name}", { name: gwName }));
      setDeleteTarget(null);
      if (selectedGatewayName === gwName) {
        setSelectedGatewayName(null);
        syncGatewayUrl(null);
      }
      await Promise.all([reload(), loadGatewaySnapshots()]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("删除网络接入失败"));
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
            title={t("节点网络")}
            description={
              connectedEnvoyCount > 0
                ? tf("{enabled} 个启用中 · {online} 个边缘网关在线 · 共 {total} 个网络接入", {
                    enabled: enabledCount,
                    online: connectedEnvoyCount,
                    total: gateways.length,
                  })
                : tf("{enabled} 个启用中 · 共 {total} 个网络接入", {
                    enabled: enabledCount,
                    total: gateways.length,
                  })
            }
            actions={
              <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
                {t("添加接入")}
              </Button>
            }
          />

          <PageTabs<"nodes" | "gateways">
            className="mb-5"
            label={t("节点网络模块")}
            value="gateways"
            onChange={(next) => {
              if (next === "nodes") router.push("/console/admin/nodes");
            }}
            items={[
              { value: "nodes", label: t("计算节点") },
              { value: "gateways", label: t("网络接入") },
            ]}
          />

          {gateways.length > 0 && (
            <div className="mb-5 flex flex-wrap items-center gap-2.5 sm:mb-6 sm:gap-3">
              <div className="order-2 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-1">
                <Segmented<ProviderFilter>
                  label={t("按接入方式筛选")}
                  value={filter}
                  onChange={changeFilter}
                  items={[
                    { value: "all", label: t("全部") },
                    { value: "direct", label: t("节点直连") },
                    { value: "envoy", label: t("Envoy 转发") },
                    { value: "cloudlb", label: t("云负载均衡") },
                  ]}
                />
              </div>
              <div className="order-1 flex w-full items-center gap-2 sm:order-2 sm:ml-auto sm:w-auto">
                <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("搜索名称、连接地址或地域")}
                    aria-label={t("搜索网络接入")}
                    className="pl-9"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => changeView(view === "cards" ? "table" : "cards")}
                  aria-label={view === "cards" ? t("切换为列表视图") : t("切换为卡片视图")}
                  title={view === "cards" ? t("切换为列表视图") : t("切换为卡片视图")}
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#D5DAEE] bg-white text-[#5B6075] transition-colors hover:border-[#B8C0E6] hover:text-[#14161F] sm:hidden"
                >
                  {view === "cards" ? (
                    <List className="h-4 w-4" aria-hidden />
                  ) : (
                    <LayoutGrid className="h-4 w-4" aria-hidden />
                  )}
                </button>
              </div>
              <div className="hidden sm:order-3 sm:block">
                <Segmented<ViewMode>
                  label={t("显示方式")}
                  value={view}
                  onChange={changeView}
                  items={[
                    {
                      value: "cards",
                      label: (
                        <>
                          <LayoutGrid className="h-4 w-4" aria-hidden />
                          <span className="sr-only">{t("卡片视图")}</span>
                        </>
                      ),
                    },
                    {
                      value: "table",
                      label: (
                        <>
                          <List className="h-4 w-4" aria-hidden />
                          <span className="sr-only">{t("列表视图")}</span>
                        </>
                      ),
                    },
                  ]}
                />
              </div>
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
                title={t("还没有配置网络接入")}
                body={t("计算节点无独立公网 IP 时，可在此添加边缘转发或云负载均衡统一分配连接地址。")}
                action={
                  <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
                    {t("添加接入")}
                  </Button>
                }
              />
            </Card>
          ) : filteredGateways.length === 0 ? (
            <Card>
              <EmptyState
                image={null}
                title={t("没有符合条件的网络接入")}
                body={t("尝试切换筛选条件或清空搜索关键词。")}
              />
            </Card>
          ) : view === "cards" ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredGateways.map((gw) => {
                const u = usageByGateway.get(gw.metadata.name) || { nodes: 0, exposures: 0, ports: 0 };
                const rt = gw.runtime;
                const isEnvoy = gw.provider === "envoy";
                const peersText = rt?.connectedPeers?.length
                  ? tf("{count} 个副本 · {peers}", {
                      count: rt.connectedReplicas ?? rt.connectedPeers.length,
                      peers: rt.connectedPeers.join(", "),
                    })
                  : t("等待 xDS 连接");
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
                              <Badge tone={gw.relay.draining ? "warning" : rt?.relay?.state === "Connected" ? "success" : "warning"}>
                                {gw.relay.draining
                                  ? t("中继已摘除")
                                  : rt?.relay?.state === "Connected"
                                    ? rt.relay.activeLeases
                                      ? tf("中继已连接 · {count} 隧道", { count: rt.relay.activeLeases })
                                      : t("中继已连接")
                                    : t("中继待连接")}
                              </Badge>
                            )}
                            <span>
                              {tf("{nodes} 台节点 · {exposures} 台服务器", {
                                nodes: u.nodes,
                                exposures: u.exposures,
                              })}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="text-right text-xs text-[#8A90A6]">
                        <div className="font-medium text-[#5B6075]">{providerLabel(gw.provider)}</div>
                        <div className="mt-0.5">
                          {gw.region ? tf("地域：{region}", { region: gw.region }) : t("默认地域")}
                        </div>
                      </div>
                    </div>

                    <div
                      role="button"
                      tabIndex={-1}
                      onClick={() => openGatewayDetail(gw, "overview")}
                      className="grid cursor-pointer grid-cols-1 gap-x-6 gap-y-4 px-4 py-4 sm:grid-cols-2 sm:px-6 sm:py-5"
                    >
                      <CardStat label={t("公网连接地址")}>
                        <span className="inline-flex max-w-full items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                          <Mono className="truncate">{gw.address}</Mono>
                          <CopyButton text={gw.address} label={t("复制连接地址")} />
                        </span>
                      </CardStat>
                      <CardStat label={t("公网端口池")}>
                        {gw.provider === "direct" ? (
                          t("复用节点端口")
                        ) : gw.portRange ? (
                          <span>
                            <Mono>{gw.portRange.min}–{gw.portRange.max}</Mono>
                            <span className="ml-1.5 text-xs text-[#8A90A6]">
                              {gw.maxPorts !== undefined && gw.maxPorts !== null
                                ? `(${u.ports}/${gw.maxPorts})`
                                : tf("(已用 {count})", { count: u.ports })}
                            </span>
                          </span>
                        ) : (
                          "—"
                        )}
                      </CardStat>
                      <CardStat label={t("实时转发速率")}>
                        {isEnvoy || gw.relay?.enabled ? (
                          <Mono>{`↓ ${formatRateBytes(rt?.networkRxBytesPerSec)} · ↑ ${formatRateBytes(rt?.networkTxBytesPerSec)}`}</Mono>
                        ) : (
                          <span className="text-[#8A90A6]">{t("不经过转发代理")}</span>
                        )}
                      </CardStat>
                      <CardStat label={t("活跃连接")}>
                        {isEnvoy || gw.relay?.enabled ? (
                          <Mono>{`TCP ${rt?.activeTcpConnections ?? 0} · UDP ${rt?.activeUdpSessions ?? 0}`}</Mono>
                        ) : (
                          <span>{tf("{count} 路映射", { count: u.exposures })}</span>
                        )}
                      </CardStat>
                      <CardStat label={isEnvoy ? t("控制面接入") : t("配置状态")}>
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
                          t("正常")
                        )}
                      </CardStat>
                      <CardStat label={isEnvoy ? t("配置版本") : t("生效端口")}>
                        {isEnvoy ? (
                          rt?.lastSeenTime ? (
                            <span title={formatHeartbeatTooltip(rt.lastSeenTime)}>
                              <Mono>{rt.ackedVersion ? `xDS v${rt.ackedVersion}` : t("已同步")}</Mono>
                            </span>
                          ) : (
                            t("等待首次同步")
                          )
                        ) : (
                          tf("{count} 个端口", { count: u.ports })
                        )}
                      </CardStat>
                    </div>

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF0F7] px-6 py-3.5">
                      <IconButton
                        label={tf("删除网络接入 {name}", { name: gw.metadata.name })}
                        onClick={() => setDeleteTarget(gw)}
                        className="hover:!bg-[#FEF3F2] hover:!text-[#D92D20]"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </IconButton>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <IconButton label={tf("编辑配置 {name}", { name: gw.metadata.name })} onClick={() => openEdit(gw)}>
                          <Pencil className="h-4 w-4" aria-hidden />
                        </IconButton>
                        <IconButton
                          label={tf("查看网关日志 {name}", { name: gw.metadata.name })}
                          onClick={() => openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name })}
                        >
                          <LogIcon className="h-4 w-4" aria-hidden />
                        </IconButton>
                        {isEnvoy && (
                          <IconButton
                            label={tf("查看转发监控 {name}", { name: gw.metadata.name })}
                            onClick={() => setMetricsGateway(gw)}
                          >
                            <Activity className="h-4 w-4" aria-hidden />
                          </IconButton>
                        )}
                        <IconButton
                          label={
                            gw.disabled
                              ? tf("恢复启用 {name}", { name: gw.metadata.name })
                              : tf("停用 {name}", { name: gw.metadata.name })
                          }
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
                            label={tf("签发或重置接入凭证 {name}", { name: gw.metadata.name })}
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
              <div tabIndex={0} role="region" aria-label={t("网络接入列表")} className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <caption className="sr-only">{t("网络接入列表")}</caption>
                  <thead className="sticky top-0 z-10 bg-white">
                    <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                      <th scope="col" className="px-6 py-3.5 font-medium">{t("名称")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{t("状态")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{t("公网入口")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{t("实时转发与端口")}</th>
                      <th scope="col" className="px-6 py-3.5 text-right font-medium">{t("操作")}</th>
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
                              {tf("{nodes} 台节点 · {exposures} 台服务器", {
                                nodes: u.nodes,
                                exposures: u.exposures,
                              })}
                            </div>
                          </th>
                          <td className="px-4 py-4">
                            <GatewayStatusBadge gw={gw} />
                          </td>
                          <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                            <div className="text-xs text-[#5B6075]">{providerLabel(gw.provider)}</div>
                            <span className="mt-0.5 inline-flex items-center gap-0.5">
                              <Mono className="text-[#14161F]">{gw.address}</Mono>
                              <CopyButton text={gw.address} label={t("复制连接地址")} />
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
                                    ? t("复用节点端口")
                                    : gw.portRange
                                      ? `${gw.portRange.min}–${gw.portRange.max}`
                                      : "—"}
                                </div>
                                <div className="mt-0.5 text-xs text-[#8A90A6]">
                                  {tf("已映射 {count} 个端口", { count: u.ports })}
                                </div>
                              </>
                            )}
                          </td>
                          <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                            <MoreMenu
                              label={tf("更多操作 ({name})", { name: gw.metadata.name })}
                              items={[
                                ...(isEnvoy
                                  ? [
                                      {
                                        label: t("查看监控"),
                                        icon: <Activity className="h-4 w-4" aria-hidden />,
                                        onSelect: () => setMetricsGateway(gw),
                                      },
                                    ]
                                  : []),
                                {
                                  label: t("查看日志"),
                                  icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                  onSelect: () =>
                                    openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name }),
                                },
                                {
                                  label: t("编辑配置"),
                                  icon: <Pencil className="h-4 w-4" aria-hidden />,
                                  onSelect: () => openEdit(gw),
                                },
                                ...(isEnvoy || Boolean(gw.relay?.enabled)
                                  ? [
                                      {
                                        label:
                                          (gw.runtime?.connectedReplicas ?? 0) > 0
                                            ? t("重置接入凭证")
                                            : t("签发接入凭证"),
                                        icon: <KeyRound className="h-4 w-4" aria-hidden />,
                                        onSelect: () => requestGatewayToken(gw),
                                      },
                                    ]
                                  : []),
                                {
                                  label: gw.disabled ? t("恢复启用") : t("停用"),
                                  onSelect: () => setToggleTarget(gw),
                                },
                                {
                                  label: t("删除"),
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
                {t("网络接入")}
              </button>

              <PageHeader
                mobileStackActions
                title={
                  <span className="inline-flex flex-wrap items-center gap-2.5 sm:gap-3">
                    <span>{gw.metadata.name}</span>
                    <GatewayStatusBadge gw={gw} />
                  </span>
                }
                description={
                  <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{providerLabel(gw.provider)}</span>
                    <span className="text-[#CBD0E0]">|</span>
                    <span>
                      {t("公网入口：")}
                      <Mono>{gw.address}</Mono>
                    </span>
                    <span className="text-[#CBD0E0]">|</span>
                    <span>
                      {tf("{nodes} 台节点 · {exposures} 台服务器 · {ports} 个映射端口", {
                        nodes: gwNodes.length,
                        exposures: gwExposures.length,
                        ports: allocatedPortsCount,
                      })}
                      {gwRelays.length > 0 ? ` · ${tf("{count} 个桌面中继端口", { count: gwRelays.length })}` : ""}
                    </span>
                  </span>
                }
                actions={
                  <>
                    {/* Mobile: fixed 2 direct actions + overflow MoreMenu (infinite scalability) */}
                    <div className="flex w-full items-center gap-2 sm:hidden">
                      {isEnvoy || Boolean(gw.relay?.enabled) || Boolean(gw.p2p?.enabled) ? (
                        <>
                          <Button
                            variant={(rt?.connectedReplicas ?? 0) > 0 ? "secondary" : "primary"}
                            className="min-w-0 flex-1"
                            icon={<KeyRound className="h-4 w-4" aria-hidden />}
                            loading={tokenBusy === gw.metadata.name}
                            onClick={() => requestGatewayToken(gw)}
                          >
                            {(rt?.connectedReplicas ?? 0) > 0 ? t("接入凭证") : t("签发凭证")}
                          </Button>
                          <Button
                            variant="secondary"
                            className="min-w-0 flex-1"
                            icon={<Activity className="h-4 w-4" aria-hidden />}
                            onClick={() => void runGatewayProbe(gw.metadata.name)}
                          >
                            {t("连通性检测")}
                          </Button>
                          <MoreMenu
                            label={t("更多网关操作")}
                            className="h-9 w-9 shrink-0 rounded-lg border border-[#D5DAEE] bg-white hover:bg-[#F5F7FD]"
                            items={[
                              {
                                label: t("网关日志"),
                                icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                onSelect: () => openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name }),
                              },
                            ]}
                          />
                        </>
                      ) : (
                        <>
                          <Button
                            variant="secondary"
                            className="min-w-0 flex-1"
                            icon={<Activity className="h-4 w-4" aria-hidden />}
                            onClick={() => void runGatewayProbe(gw.metadata.name)}
                          >
                            {t("连通性检测")}
                          </Button>
                          <Button
                            variant="secondary"
                            className="min-w-0 flex-1"
                            icon={<LogIcon className="h-4 w-4" aria-hidden />}
                            onClick={() => openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name })}
                          >
                            {t("网关日志")}
                          </Button>
                        </>
                      )}
                    </div>
                    {/* Desktop: all actions expanded */}
                    <div className="hidden sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                      <Button
                        variant="secondary"
                        icon={<Activity className="h-4 w-4" aria-hidden />}
                        onClick={() => void runGatewayProbe(gw.metadata.name)}
                      >
                        {t("连通性检测")}
                      </Button>
                      <Button
                        variant="secondary"
                        icon={<LogIcon className="h-4 w-4" aria-hidden />}
                        onClick={() => openFloatingToolbox({ tool: "logs", gateway: gw.metadata.name })}
                      >
                        {t("网关日志")}
                      </Button>
                      {(isEnvoy || Boolean(gw.relay?.enabled) || Boolean(gw.p2p?.enabled)) && (
                        <Button
                          variant={(rt?.connectedReplicas ?? 0) > 0 ? "secondary" : "primary"}
                          icon={<KeyRound className="h-4 w-4" aria-hidden />}
                          loading={tokenBusy === gw.metadata.name}
                          onClick={() => requestGatewayToken(gw)}
                        >
                          {(rt?.connectedReplicas ?? 0) > 0 ? t("接入凭证") : t("签发凭证")}
                        </Button>
                      )}
                    </div>
                  </>
                }
              />

              <PageTabs<GatewayDetailTab>
                className="mb-6"
                label={t("接入详情")}
                value={detailTab}
                onChange={(nextTab) => {
                  setDetailTab(nextTab);
                  if (nextTab === "settings") populateFormFields(gw);
                  syncGatewayUrl(gw.metadata.name, nextTab);
                }}
                items={[
                  { value: "overview", label: t("概览") },
                  { value: "mappings", label: t("连接") },
                  { value: "nodes", label: t("节点") },
                  { value: "settings", label: t("设置") },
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
                  gw.parameters?.connectTimeout
                    ? tf("连接超时 {timeout}", { timeout: gw.parameters.connectTimeout })
                    : "",
                  gw.parameters?.udpIdleTimeout
                    ? tf("UDP 超时 {timeout}", { timeout: gw.parameters.udpIdleTimeout })
                    : "",
                ].filter(Boolean);

                const showForwardingCharts = isEnvoy || relayEnabled;
                const showP2PCharts = Boolean(gw.p2p?.enabled) || Boolean(p2pMetrics?.healthy);

                return (
                  <div className="space-y-4">
                    <Card>
                      {(showForwardingCharts || showP2PCharts) && (
                        <GatewayMetricsCard
                          gw={gw}
                          samples={metricsSamples}
                          loading={metricsLoading}
                          windowValue={metricsWindow}
                          onWindowChange={setMetricsWindow}
                          showForwarding={showForwardingCharts}
                          showP2P={showP2PCharts}
                          p2pMetrics={p2pMetrics}
                        />
                      )}
                      <div
                        className={`grid grid-cols-1 gap-4 px-6 py-4 sm:grid-cols-2 lg:grid-cols-3 ${
                          showForwardingCharts || showP2PCharts ? "border-t border-[#EEF0F7]" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs text-[#8A90A6]">{t("公网连接地址")}</div>
                          <div className="mt-1 inline-flex items-center gap-0.5 text-sm font-medium text-[#14161F]">
                            <Mono>{gw.address}</Mono>
                            <CopyButton text={gw.address} label={t("复制公网地址")} />
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs text-[#8A90A6]">{t("所属地域")}</div>
                          <div className="mt-1 truncate text-sm font-medium text-[#14161F]">
                            {gw.region || t("默认地域")}
                          </div>
                        </div>
                        {(gw.provider === "tencent-clb" || gw.provider === "aliyun-nlb") &&
                        gw.parameters?.loadBalancerId ? (
                          <div className="min-w-0">
                            <div className="text-xs text-[#8A90A6]">{t("云负载均衡 ID")}</div>
                            <div className="mt-1 truncate text-sm font-medium text-[#14161F]">
                              <Mono>
                                {gw.parameters.loadBalancerId}
                                {gw.parameters.vpcId ? ` · VPC ${gw.parameters.vpcId}` : ""}
                              </Mono>
                            </div>
                          </div>
                        ) : (
                          <div className="min-w-0">
                            <div className="text-xs text-[#8A90A6]">{t("接入方式")}</div>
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
                      <CardHeader title={t("接入服务")} />
                      {/* Mobile: Key-Value Detail Rows (Plan 2 — zero truncation & clear layering) */}
                      <div className="divide-y divide-[#EEF0F7] md:hidden">
                        {/* 1. Primary forwarder component */}
                        <div className="space-y-2 p-4">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[14px] font-semibold text-[#14161F]">
                                {isEnvoy ? t("Envoy 云服转发") : providerLabel(gw.provider)}
                              </span>
                              <span title={formatHeartbeatTooltip(rt?.lastSeenTime)} className="shrink-0">
                                <GatewayStatusBadge gw={gw} />
                              </span>
                            </div>
                            <MoreMenu
                              label={tf("{service}操作", {
                                service: isEnvoy ? t("Envoy 云服转发") : providerLabel(gw.provider),
                              })}
                              className="h-8 w-8 shrink-0 bg-transparent hover:bg-[#F1F3FB]"
                              items={[
                                {
                                  label: t("查看端口映射"),
                                  icon: <Eye className="h-4 w-4" aria-hidden />,
                                  onSelect: () => {
                                    setChannelFilter("ports");
                                    setDetailTab("mappings");
                                    syncGatewayUrl(gw.metadata.name, "mappings");
                                  },
                                },
                                ...(isEnvoy
                                  ? [
                                      {
                                        label: t("查看转发监控"),
                                        icon: <Activity className="h-4 w-4" aria-hidden />,
                                        onSelect: () => setMetricsGateway(gw),
                                      },
                                    ]
                                  : []),
                                {
                                  label: t("查看组件日志"),
                                  icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                  onSelect: () =>
                                    openFloatingToolbox({
                                      tool: "logs",
                                      gateway: gw.metadata.name,
                                      service: isEnvoy ? "gateway-envoy" : undefined,
                                    }),
                                },
                              ]}
                            />
                          </div>
                          <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                            <div className="flex items-center justify-between gap-3 py-2">
                              <dt className="shrink-0 text-[#8A90A6]">{t("入口")}</dt>
                              <dd className="min-w-0 text-right text-[#3D4258]">
                                <div className="flex items-center justify-end gap-1">
                                  <span className="truncate" title={gw.address}>
                                    <Mono>{gw.address}</Mono>
                                  </span>
                                  <CopyButton text={gw.address} label={t("复制公网地址")} />
                                </div>
                                {isEnvoy ? (
                                  rt?.lastSyncError ? (
                                    <div className="mt-0.5 truncate font-medium text-[#B42318]" title={rt.lastSyncError}>
                                      {tf("同步异常：{error}", { error: rt.lastSyncError })}
                                    </div>
                                  ) : rt?.connectedPeers?.length ? (
                                    <div
                                      className="mt-0.5 truncate font-mono text-[11px] text-[#8A90A6]"
                                      title={
                                        rt.ackedVersion
                                          ? tf("控制面副本 {peers} · 配置 v{version}", {
                                              peers: rt.connectedPeers.join(", "),
                                              version: rt.ackedVersion,
                                            })
                                          : tf("控制面副本 {peers}", { peers: rt.connectedPeers.join(", ") })
                                      }
                                    >
                                      TCP/UDP · {tf("{count} 个副本", { count: rt.connectedPeers.length })}
                                    </div>
                                  ) : (
                                    <div className="mt-0.5 truncate text-[11px] text-[#B54708]">{t("等待控制面连接")}</div>
                                  )
                                ) : (
                                  <div className="mt-0.5 truncate font-mono text-[11px] text-[#8A90A6]">TCP/UDP</div>
                                )}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-3 py-2">
                              <dt className="shrink-0 text-[#8A90A6]">{t("容量")}</dt>
                              <dd className="min-w-0 truncate text-right font-mono tabular-nums text-[#3D4258]">
                                {gw.provider === "direct"
                                  ? t("复用计算节点端口")
                                  : gw.portRange
                                    ? `${gw.portRange.min}–${gw.portRange.max} · ${
                                        gw.maxPorts !== undefined && gw.maxPorts !== null
                                          ? `${allocatedPortsCount}/${gw.maxPorts}`
                                          : tf("已用 {count}", { count: allocatedPortsCount })
                                      }`
                                    : "—"}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                              <dt className="shrink-0 text-[#8A90A6]">{t("实时负载")}</dt>
                              <dd className="min-w-0 truncate text-right font-mono tabular-nums text-[#14161F]">
                                {isEnvoy
                                  ? `TCP ${envoyTcp} · UDP ${envoyUdp} · ↓${formatRateBytes(envoyRx)} ↑${formatRateBytes(envoyTx)}`
                                  : `${tf("{count} 路映射", { count: gwExposures.length })} · ${tf("{count} 端口", { count: allocatedPortsCount })}`}
                              </dd>
                            </div>
                          </dl>
                        </div>

                        {/* 2. Desktop Relay component */}
                        {relayEnabled && (
                          <div className="space-y-2 p-4">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="truncate text-[14px] font-semibold text-[#14161F]">
                                  {t("桌面端公网中继")}
                                </span>
                                <span
                                  title={formatHeartbeatTooltip(rt?.relay?.lastSeenTime)}
                                  className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${
                                    gw.relay?.draining || !relayConnected ? "text-[#B54708]" : "text-[#067647]"
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      gw.relay?.draining || !relayConnected ? "bg-[#F59E0B]" : "bg-[#1F9D55]"
                                    }`}
                                    aria-hidden
                                  />
                                  {gw.relay?.draining ? t("已摘除") : relayConnected ? t("正常") : t("待连接")}
                                </span>
                              </div>
                              <MoreMenu
                                label={t("桌面端公网中继操作")}
                                className="h-8 w-8 shrink-0 bg-transparent hover:bg-[#F1F3FB]"
                                items={[
                                  {
                                    label: t("查看中继隧道"),
                                    icon: <Eye className="h-4 w-4" aria-hidden />,
                                    onSelect: () => {
                                      setChannelFilter("ports");
                                      setDetailTab("mappings");
                                      syncGatewayUrl(gw.metadata.name, "mappings");
                                    },
                                  },
                                  {
                                    label: t("查看中继日志"),
                                    icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                    onSelect: () =>
                                      openFloatingToolbox({
                                        tool: "logs",
                                        gateway: gw.metadata.name,
                                        service: "gateway-relay",
                                      }),
                                  },
                                  {
                                    label: gw.relay?.draining ? t("恢复调度") : t("维护摘除"),
                                    icon: gw.relay?.draining ? (
                                      <PlayCircle className="h-4 w-4" aria-hidden />
                                    ) : (
                                      <PauseCircle className="h-4 w-4" aria-hidden />
                                    ),
                                    disabled: drainingBusy,
                                    onSelect: () => void toggleGatewayRelayDrain(gw),
                                  },
                                ]}
                              />
                            </div>
                            <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-[#8A90A6]">{t("入口")}</dt>
                                {(() => {
                                  const rd = formatRelayEntryDisplay(relayEndpoint, gw.address);
                                  return (
                                    <dd className="min-w-0 text-right text-[#14161F]">
                                      <div className="flex items-center justify-end gap-1 font-mono">
                                        <span className="truncate" title={relayEndpoint}>
                                          <Mono>{rd.hostPort}</Mono>
                                        </span>
                                        <CopyButton text={relayEndpoint} label={t("复制中继地址")} />
                                      </div>
                                      <div className="mt-0.5 truncate font-mono text-[11px] text-[#8A90A6]">
                                        {rd.schemeLabel} · TCP/UDP
                                      </div>
                                    </dd>
                                  );
                                })()}
                              </div>
                              <div className="flex items-center justify-between gap-3 py-2">
                                <dt className="shrink-0 text-[#8A90A6]">{t("容量")}</dt>
                                <dd className="min-w-0 truncate text-right font-mono tabular-nums text-[#3D4258]">
                                  {gw.relay?.portRange
                                    ? `${gw.relay.portRange.min}–${gw.relay.portRange.max} · ${tf("已用 {count}", { count: gwRelays.length })}`
                                    : "—"}
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                                <dt className="shrink-0 text-[#8A90A6]">{t("实时负载")}</dt>
                                <dd className="min-w-0 truncate text-right font-mono tabular-nums text-[#14161F]">
                                  {relayConnected ? (
                                    `TCP ${relayTcp} · UDP ${relayUdp} · ↓${formatRateBytes(relayRx)} ↑${formatRateBytes(relayTx)}`
                                  ) : (
                                    <span className="font-sans text-[#B54708]">{t("等待 relay-server 心跳上报")}</span>
                                  )}
                                </dd>
                              </div>
                            </dl>
                          </div>
                        )}

                        {/* 3. Smart P2P component (read-only view matching GatewayP2PComponentRow) */}
                        {(Boolean(gw.p2p?.enabled) || Boolean(p2pMetrics?.healthy)) && (() => {
                          const p2pPort = gw.p2p?.port || p2pMetrics?.signalPort || 11010;
                          const p2pEndpoint = `${gw.address}:${p2pPort}`;
                          const p2pDraining = Boolean(gw.p2p?.draining);
                          const p2pHealthy = Boolean(p2pMetrics?.healthy);
                          const p2pDirectPct =
                            p2pMetrics && p2pMetrics.onlinePeers > 0 ? Math.round(p2pMetrics.directRatePercent) : 0;
                          return (
                            <div className="space-y-2 p-4">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-[14px] font-semibold text-[#14161F]">
                                      {t("智能 P2P 联机")}
                                    </span>
                                    <span
                                      className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${
                                        p2pDraining || !p2pHealthy ? "text-[#B54708]" : "text-[#067647]"
                                      }`}
                                    >
                                      <span
                                        className={`h-1.5 w-1.5 rounded-full ${
                                          p2pDraining || !p2pHealthy ? "bg-[#F59E0B]" : "bg-[#1F9D55]"
                                        }`}
                                        aria-hidden
                                      />
                                      {p2pDraining ? t("已摘除") : p2pHealthy ? t("正常") : t("待连接")}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 truncate font-mono text-[11px] text-[#8A90A6]">
                                    {p2pMetrics?.engineVersion
                                      ? `EasyTier v${p2pMetrics.engineVersion.replace(/^v/i, "")}`
                                      : "EasyTier"}
                                  </div>
                                </div>
                                <MoreMenu
                                  label={t("智能 P2P 联机操作")}
                                  className="h-8 w-8 shrink-0 bg-transparent hover:bg-[#F1F3FB]"
                                  items={[
                                    {
                                      label: t("查看活跃房间"),
                                      icon: <Eye className="h-4 w-4" aria-hidden />,
                                      onSelect: () => {
                                        setChannelFilter("p2p");
                                        setDetailTab("mappings");
                                        syncGatewayUrl(gw.metadata.name, "mappings");
                                      },
                                    },
                                    {
                                      label: t("查看引擎日志"),
                                      icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                      onSelect: () =>
                                        openFloatingToolbox({
                                          tool: "logs",
                                          gateway: gw.metadata.name,
                                          service: "gateway-p2p",
                                        }),
                                    },
                                    {
                                      label: p2pDraining ? t("恢复调度") : t("维护摘除"),
                                      icon: p2pDraining ? (
                                        <PlayCircle className="h-4 w-4" aria-hidden />
                                      ) : (
                                        <PauseCircle className="h-4 w-4" aria-hidden />
                                      ),
                                      disabled: drainingBusy,
                                      onSelect: () => void toggleGatewayP2PDrain(gw),
                                    },
                                  ]}
                                />
                              </div>
                              <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                                <div className="flex items-center justify-between gap-3 py-2">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("入口")}</dt>
                                  <dd className="flex min-w-0 items-center gap-1 font-mono text-[#14161F]">
                                    <span className="truncate" title={`${p2pEndpoint} (TCP/UDP)`}>
                                      <Mono>{p2pEndpoint}</Mono>
                                    </span>
                                    <CopyButton text={p2pEndpoint} label={t("复制 P2P 入口")} />
                                  </dd>
                                </div>
                                <div className="flex items-center justify-between gap-3 py-2">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("容量")}</dt>
                                  <dd className="min-w-0 truncate text-right font-mono tabular-nums text-[#3D4258]">
                                    {tf("{count} 房", { count: p2pMetrics?.activeRooms ?? 0 })} ·{" "}
                                    {p2pMetrics && p2pMetrics.onlinePeers > 0
                                      ? tf("直连 {percent}%", { percent: p2pDirectPct })
                                      : t("空闲")}
                                  </dd>
                                </div>
                                <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("实时负载")}</dt>
                                  <dd className="min-w-0 truncate text-right font-mono tabular-nums text-[#14161F]">
                                    {p2pHealthy ? (
                                      tf("在线 {peers} 端 · 中继 {rate} · 今日 {today}", {
                                        peers: p2pMetrics?.onlinePeers ?? 0,
                                        rate: formatRateBytes(p2pMetrics?.forwardedBytesPerSec ?? 0),
                                        today: formatBytes(p2pMetrics?.todayForwardedBytes ?? 0),
                                      })
                                    ) : (
                                      <span className="font-sans text-[#B54708]">{t("等待引擎心跳上报")}</span>
                                    )}
                                  </dd>
                                </div>
                              </dl>
                            </div>
                          );
                        })()}
                      </div>

                      <div tabIndex={0} role="region" aria-label={t("接入服务")} className="hidden overflow-x-auto md:block">
                        <table className="w-full min-w-[920px] table-fixed text-left text-sm">
                          <colgroup>
                            <col className="w-[152px]" />
                            <col className="w-[100px]" />
                            <col />
                            <col className="w-[176px]" />
                            <col className="w-[260px]" />
                            <col className="w-[84px]" />
                          </colgroup>
                          <thead>
                            <tr className="border-b border-[#EEF0F7] bg-[#FAFBFD] text-xs text-[#8A90A6]">
                              <th scope="col" className="whitespace-nowrap px-6 py-3 font-medium">{t("服务")}</th>
                              <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">{t("状态")}</th>
                              <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">{t("入口")}</th>
                              <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">{t("容量")}</th>
                              <th scope="col" className="whitespace-nowrap px-4 py-3 font-medium">{t("实时负载")}</th>
                              <th scope="col" className="whitespace-nowrap px-6 py-3 text-right font-medium">{t("操作")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EEF0F7]">
                            <tr>
                              <td className="px-6 py-4 font-semibold whitespace-nowrap text-[#14161F]">
                                {isEnvoy ? t("Envoy 云服转发") : providerLabel(gw.provider)}
                              </td>
                              <td className="px-4 py-4 whitespace-nowrap">
                                <span title={formatHeartbeatTooltip(rt?.lastSeenTime)}>
                                  <GatewayStatusBadge gw={gw} />
                                </span>
                              </td>
                              <td className="px-4 py-4 text-xs text-[#3D4258]">
                                <div className="flex min-w-0 items-center gap-0.5">
                                  <span className="min-w-0 truncate" title={gw.address}>
                                    <Mono>{gw.address}</Mono>
                                  </span>
                                  <CopyButton text={gw.address} label={t("复制公网地址")} />
                                </div>
                                {isEnvoy ? (
                                  rt?.lastSyncError ? (
                                    <div
                                      className="mt-0.5 truncate text-[11.5px] font-medium text-[#B42318]"
                                      title={rt.lastSyncError}
                                    >
                                      {tf("同步异常：{error}", { error: rt.lastSyncError })}
                                    </div>
                                  ) : rt?.connectedPeers?.length ? (
                                    <div
                                      className="mt-0.5 truncate font-mono text-[11.5px] text-[#8A90A6]"
                                      title={
                                        rt.ackedVersion
                                          ? tf("控制面副本 {peers} · 配置 v{version}", {
                                              peers: rt.connectedPeers.join(", "),
                                              version: rt.ackedVersion,
                                            })
                                          : tf("控制面副本 {peers}", { peers: rt.connectedPeers.join(", ") })
                                      }
                                    >
                                      TCP/UDP · {tf("{count} 个副本", { count: rt.connectedPeers.length })}
                                    </div>
                                  ) : (
                                    <div className="mt-0.5 truncate text-[11.5px] text-[#B54708]">{t("等待控制面连接")}</div>
                                  )
                                ) : (
                                  <div className="mt-0.5 truncate font-mono text-[11.5px] text-[#8A90A6]">TCP/UDP</div>
                                )}
                              </td>
                              <td className="px-4 py-4">
                                {gw.provider === "direct" ? (
                                  <span className="text-xs whitespace-nowrap text-[#8A90A6]">{t("复用计算节点端口")}</span>
                                ) : gw.portRange ? (
                                  <div className="w-36">
                                    <div className="flex items-baseline justify-between gap-2 font-mono text-xs whitespace-nowrap text-[#14161F] tabular-nums">
                                      <span>{gw.portRange.min}–{gw.portRange.max}</span>
                                      <span className="text-[#8A90A6]">
                                        {gw.maxPorts !== undefined && gw.maxPorts !== null
                                          ? `${allocatedPortsCount}/${gw.maxPorts}`
                                          : tf("已用 {count}", { count: allocatedPortsCount })}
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
                              <td className="px-4 py-4 text-xs">
                                {isEnvoy ? (
                                  <div className="space-y-1 font-mono tabular-nums">
                                    <div className="grid grid-cols-2 gap-x-3 text-[#14161F]">
                                      <span className="min-w-0 truncate">TCP {envoyTcp}</span>
                                      <span className="min-w-0 truncate">UDP {envoyUdp}</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-x-3 text-[#5B6075]">
                                      <span className="min-w-0 truncate">↓ {formatRateBytes(envoyRx)}</span>
                                      <span className="min-w-0 truncate">↑ {formatRateBytes(envoyTx)}</span>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-2 gap-x-3 font-mono text-[#5B6075] tabular-nums">
                                    <span className="min-w-0 truncate">{tf("{count} 路映射", { count: gwExposures.length })}</span>
                                    <span className="min-w-0 truncate">{tf("{count} 端口", { count: allocatedPortsCount })}</span>
                                  </div>
                                )}
                              </td>
                              <td className="px-6 py-4 text-right whitespace-nowrap">
                                <MoreMenu
                                  label={tf("{service}操作", {
                                    service: isEnvoy ? t("Envoy 云服转发") : providerLabel(gw.provider),
                                  })}
                                  className="h-8 w-8 bg-transparent hover:bg-[#F1F3FB]"
                                  items={[
                                    {
                                      label: t("查看端口映射"),
                                      icon: <Eye className="h-4 w-4" aria-hidden />,
                                      onSelect: () => {
                                        setChannelFilter("ports");
                                        setDetailTab("mappings");
                                        syncGatewayUrl(gw.metadata.name, "mappings");
                                      },
                                    },
                                    ...(isEnvoy
                                      ? [
                                          {
                                            label: t("查看转发监控"),
                                            icon: <Activity className="h-4 w-4" aria-hidden />,
                                            onSelect: () => setMetricsGateway(gw),
                                          },
                                        ]
                                      : []),
                                    {
                                      label: t("查看组件日志"),
                                      icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                      onSelect: () =>
                                        openFloatingToolbox({
                                          tool: "logs",
                                          gateway: gw.metadata.name,
                                          service: isEnvoy ? "gateway-envoy" : undefined,
                                        }),
                                    },
                                  ]}
                                />
                              </td>
                            </tr>

                            {relayEnabled && (
                              <tr>
                                <td className="px-6 py-4 font-semibold whitespace-nowrap text-[#14161F]">
                                  {t("桌面端公网中继")}
                                </td>
                                <td className="px-4 py-4 whitespace-nowrap">
                                  <span title={formatHeartbeatTooltip(rt?.relay?.lastSeenTime)}>
                                    <Badge tone={gw.relay?.draining ? "warning" : relayConnected ? "success" : "warning"}>
                                      {gw.relay?.draining ? t("已摘除") : relayConnected ? t("正常") : t("待连接")}
                                    </Badge>
                                  </span>
                                  {!relayConnected && rt?.relay?.lastSeenTime && (
                                    <div className="mt-1 text-[11px] text-[#8A90A6]">
                                      {relativeTime(rt.relay.lastSeenTime)}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-4 text-xs text-[#3D4258]">
                                  {(() => {
                                    const rd = formatRelayEntryDisplay(relayEndpoint, gw.address);
                                    return (
                                      <>
                                        <div className="flex min-w-0 items-center gap-0.5">
                                          <span className="min-w-0 truncate" title={relayEndpoint}>
                                            <Mono>{rd.hostPort}</Mono>
                                          </span>
                                          <CopyButton text={relayEndpoint} label={t("复制中继地址")} />
                                        </div>
                                        <div className="mt-0.5 truncate font-mono text-[11.5px] text-[#8A90A6]">
                                          {rd.schemeLabel} · TCP/UDP
                                        </div>
                                      </>
                                    );
                                  })()}
                                </td>
                                <td className="px-4 py-4">
                                  {gw.relay?.portRange ? (
                                    <div className="w-36">
                                      <div className="flex items-baseline justify-between gap-2 font-mono text-xs whitespace-nowrap text-[#14161F] tabular-nums">
                                        <span>{gw.relay.portRange.min}–{gw.relay.portRange.max}</span>
                                        <span className="text-[#8A90A6]">{tf("已用 {count}", { count: gwRelays.length })}</span>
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
                                <td className="px-4 py-4 text-xs">
                                  {relayConnected ? (
                                    <div className="space-y-1 font-mono tabular-nums">
                                      <div className="grid grid-cols-2 gap-x-3 text-[#14161F]">
                                        <span className="min-w-0 truncate">TCP {relayTcp}</span>
                                        <span className="min-w-0 truncate">UDP {relayUdp}</span>
                                      </div>
                                      <div className="grid grid-cols-2 gap-x-3 text-[#5B6075]">
                                        <span className="min-w-0 truncate">↓ {formatRateBytes(relayRx)}</span>
                                        <span className="min-w-0 truncate">↑ {formatRateBytes(relayTx)}</span>
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="whitespace-nowrap text-[#B54708]">{t("等待 relay-server 心跳上报")}</span>
                                  )}
                                </td>
                                <td className="px-6 py-4 text-right whitespace-nowrap">
                                  <MoreMenu
                                    label={t("桌面端公网中继操作")}
                                    className="h-8 w-8 bg-transparent hover:bg-[#F1F3FB]"
                                    items={[
                                      {
                                        label: t("查看中继隧道"),
                                        icon: <Eye className="h-4 w-4" aria-hidden />,
                                        onSelect: () => {
                                          setChannelFilter("ports");
                                          setDetailTab("mappings");
                                          syncGatewayUrl(gw.metadata.name, "mappings");
                                        },
                                      },
                                      {
                                        label: t("查看中继日志"),
                                        icon: <LogIcon className="h-4 w-4" aria-hidden />,
                                        onSelect: () =>
                                          openFloatingToolbox({
                                            tool: "logs",
                                            gateway: gw.metadata.name,
                                            service: "gateway-relay",
                                          }),
                                      },
                                      {
                                        label: gw.relay?.draining ? t("恢复调度") : t("维护摘除"),
                                        icon: gw.relay?.draining ? (
                                          <PlayCircle className="h-4 w-4" aria-hidden />
                                        ) : (
                                          <PauseCircle className="h-4 w-4" aria-hidden />
                                        ),
                                        disabled: drainingBusy,
                                        onSelect: () => void toggleGatewayRelayDrain(gw),
                                      },
                                    ]}
                                  />
                                </td>
                              </tr>
                            )}

                            {(Boolean(gw.p2p?.enabled) || Boolean(p2pMetrics?.healthy)) && (
                              <GatewayP2PComponentRow
                                gw={gw}
                                p2pMetrics={p2pMetrics}
                                drainingBusy={drainingBusy}
                                onOpenRooms={() => {
                                  setChannelFilter("p2p");
                                  setDetailTab("mappings");
                                  syncGatewayUrl(gw.metadata.name, "mappings");
                                }}
                                onOpenLogs={() =>
                                  openFloatingToolbox({
                                    tool: "logs",
                                    gateway: gw.metadata.name,
                                    service: "gateway-p2p",
                                  })
                                }
                                onToggleDrain={() => void toggleGatewayP2PDrain(gw)}
                              />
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
                    title={t("连接")}
                    actions={
                      <Segmented<"ports" | "p2p">
                        label={t("连接类型")}
                        value={channelFilter}
                        onChange={setChannelFilter}
                        items={[
                          { value: "ports", label: t("转发") },
                          { value: "p2p", label: "P2P" },
                        ]}
                      />
                    }
                  />
                  {channelFilter === "p2p" ? (
                    <GatewayP2PRoomsTable
                      rooms={p2pMetrics?.rooms ?? []}
                      onInspectRoom={setInspectP2PRoom}
                      onDisconnectRoom={(room) => disconnectGatewayP2PRoom(gw.metadata.name, room)}
                    />
                  ) : gwExposures.length === 0 && gwRelays.length === 0 ? (
                    <EmptyState
                      image={null}
                      title={t("暂无端口映射")}
                    />
                  ) : (
                    <>
                      {/* Mobile: Key-Value Detail Cards (Plan A) */}
                      <div className="divide-y divide-[#EEF0F7] md:hidden">
                        {gwExposures.map((exp) => {
                          const ph = exposurePhaseMeta(exp.status?.phase);
                          const tenantName = exp.metadata.tenant || "default";
                          const host = exp.status?.host || gw.address;
                          const firstPort = exp.spec.ports?.[0];
                          const epText = firstPort ? `${host}:${firstPort.publishedPort}` : host;
                          const condMsg = exp.status?.conditions?.find((c) => c.type === "Ready")?.message;
                          const toneCls =
                            ph.tone === "success"
                              ? { text: "text-[#067647]", dot: "bg-[#1F9D55]" }
                              : ph.tone === "danger"
                                ? { text: "text-[#B42318]", dot: "bg-[#D92D20]" }
                                : ph.tone === "warning"
                                  ? { text: "text-[#B54708]", dot: "bg-[#F59E0B]" }
                                  : { text: "text-[#5B6075]", dot: "bg-[#9CA3AF]" };
                          return (
                            <div key={`exp-m/${tenantName}/${exp.metadata.name}`} className="space-y-2 p-4">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <Link
                                    href={tenantServerRoute(tenantName, exp.metadata.name)}
                                    onClick={() => setTenant(tenantName)}
                                    className="block truncate text-[14px] font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                                  >
                                    {exp.metadata.name}
                                  </Link>
                                  <div className="mt-0.5 text-[11px] text-[#8A90A6]">
                                    {tf("工作区：{tenant}", { tenant: tenantName })}
                                  </div>
                                </div>
                                <span
                                  title={exp.status?.phase === "Failed" ? condMsg : undefined}
                                  className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${toneCls.text}`}
                                >
                                  <span className={`h-1.5 w-1.5 rounded-full ${toneCls.dot}`} aria-hidden />
                                  {ph.label}
                                </span>
                              </div>
                              <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                                <div className="flex items-center justify-between gap-3 py-2">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("公网入口")}</dt>
                                  <dd className="flex min-w-0 items-center gap-1 font-mono text-[#14161F]">
                                    <span className="truncate">
                                      <Mono>{epText}</Mono>
                                    </span>
                                    <CopyButton text={epText} label={t("复制公网地址")} />
                                  </dd>
                                </div>
                                <div className="flex items-center justify-between gap-3 py-2">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("回源目标")}</dt>
                                  <dd className="min-w-0 truncate text-right font-mono text-[#5B6075]">
                                    {exp.spec.backendAddress || t("未配置内网 IP")}
                                    {exp.spec.nodeName ? ` (${exp.spec.nodeName})` : ""}
                                  </dd>
                                </div>
                                <div className="flex items-start justify-between gap-3 pt-2 pb-0.5">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("端口链路")}</dt>
                                  <dd className="min-w-0 space-y-1 text-right font-mono text-[#14161F] tabular-nums">
                                    {exp.spec.ports.map((p) => (
                                      <div key={`${p.name}-${p.publishedPort}`} className="truncate">
                                        {tf("{protocol} {published} → 节点 {node} → 容器 {target}", {
                                          protocol: p.protocol,
                                          published: p.publishedPort,
                                          node: p.nodePort,
                                          target: p.targetPort,
                                        })}
                                      </div>
                                    ))}
                                  </dd>
                                </div>
                              </dl>
                            </div>
                          );
                        })}
                        {gwRelays.map((lease) => {
                          const tenantName = lease.metadata.tenant || "default";
                          const epText =
                            lease.publicAddress ||
                            (lease.publicPort ? `${lease.relayHost || gw.address}:${lease.publicPort}` : gw.address);
                          return (
                            <div key={`relay-m/${tenantName}/${lease.metadata.name}`} className="space-y-2 p-4">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <Link
                                    href={tenantRoute(tenantName, `/devices/${encodeURIComponent(lease.edgeNodeName)}`)}
                                    onClick={() => setTenant(tenantName)}
                                    className="block truncate text-[14px] font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                                  >
                                    {lease.instanceName}
                                  </Link>
                                  <div className="mt-0.5 text-[11px] text-[#8A90A6]">
                                    {tf("工作区：{tenant}", { tenant: tenantName })}
                                  </div>
                                </div>
                                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-[#2B3AE8]">
                                  <span className="h-1.5 w-1.5 rounded-full bg-[#2B3AE8]" aria-hidden />
                                  {t("桌面中继")}
                                </span>
                              </div>
                              <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                                <div className="flex items-center justify-between gap-3 py-2">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("公网入口")}</dt>
                                  <dd className="flex min-w-0 items-center gap-1 font-mono text-[#14161F]">
                                    <span className="truncate">
                                      <Mono>{epText}</Mono>
                                    </span>
                                    <CopyButton text={epText} label={t("复制公网地址")} />
                                  </dd>
                                </div>
                                <div className="flex items-center justify-between gap-3 py-2">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("回源目标")}</dt>
                                  <dd className="min-w-0 truncate text-right font-mono text-[#5B6075]">
                                    {lease.edgeNodeName} ({t("反向隧道")})
                                  </dd>
                                </div>
                                <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("端口链路")}</dt>
                                  <dd className="min-w-0 truncate text-right font-mono text-[#14161F] tabular-nums">
                                    {tf("{protocol} {publicPort} → 桌面端 127.0.0.1:{localPort}", {
                                      protocol: lease.protocol,
                                      publicPort: lease.publicPort ?? "",
                                      localPort: lease.localPort,
                                    })}
                                  </dd>
                                </div>
                              </dl>
                            </div>
                          );
                        })}
                      </div>

                      <div tabIndex={0} role="region" aria-label={t("公网端口映射明细")} className="hidden overflow-x-auto md:block">
                      <table className="w-full min-w-[720px] text-left text-sm">
                        <caption className="sr-only">{t("公网端口映射明细")}</caption>
                        <thead className="sticky top-0 z-10 bg-white">
                          <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                            <th scope="col" className="px-6 py-3.5 font-medium">{t("实例 / 桌面房间")}</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">{t("状态")}</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">{t("公网入口")}</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">{t("回源目标")}</th>
                            <th scope="col" className="px-6 py-3.5 font-medium">{t("协议与端口链路")}</th>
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
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">
                                    {tf("工作区：{tenant}", { tenant: tenantName })}
                                  </div>
                                </th>
                                <td className="px-4 py-4">
                                  <span title={exp.status?.phase === "Failed" ? condMsg : undefined}>
                                    <Badge tone={ph.tone}>{ph.label}</Badge>
                                  </span>
                                </td>
                                <td className="px-4 py-4">
                                  <span className="inline-flex items-center gap-0.5">
                                    <Mono className="text-[#14161F]">{epText}</Mono>
                                    <CopyButton text={epText} label={t("复制公网地址")} />
                                  </span>
                                </td>
                                <td className="px-4 py-4">
                                  <Mono className="text-[#14161F]">
                                    {exp.spec.backendAddress || t("未配置内网 IP")}
                                  </Mono>
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">{exp.spec.nodeName}</div>
                                </td>
                                <td className="px-6 py-4">
                                  <div className="space-y-1 font-mono text-xs text-[#14161F] tabular-nums">
                                    {exp.spec.ports.map((p) => (
                                      <div key={`${p.name}-${p.publishedPort}`}>
                                        {tf("{protocol} {published} → 节点 {node} → 容器 {target}", {
                                          protocol: p.protocol,
                                          published: p.publishedPort,
                                          node: p.nodePort,
                                          target: p.targetPort,
                                        })}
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
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">
                                    {tf("工作区：{tenant}", { tenant: tenantName })}
                                  </div>
                                </th>
                                <td className="px-4 py-4">
                                  <Badge tone="accent">{t("桌面中继")}</Badge>
                                </td>
                                <td className="px-4 py-4">
                                  <span className="inline-flex items-center gap-0.5">
                                    <Mono className="text-[#14161F]">{epText}</Mono>
                                    <CopyButton text={epText} label={t("复制公网地址")} />
                                  </span>
                                </td>
                                <td className="px-4 py-4">
                                  <Mono className="text-[#14161F]">{lease.edgeNodeName}</Mono>
                                  <div className="mt-0.5 text-xs text-[#8A90A6]">{t("桌面端反向隧道")}</div>
                                </td>
                                <td className="px-6 py-4">
                                  <div className="font-mono text-xs text-[#14161F] tabular-nums">
                                    {tf("{protocol} {publicPort} → 桌面端 127.0.0.1:{localPort}", {
                                      protocol: lease.protocol,
                                      publicPort: lease.publicPort ?? "",
                                      localPort: lease.localPort,
                                    })}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    </>
                  )}
                </Card>
              )}

              {detailTab === "nodes" && (
                <Card>
                  <CardHeader
                    title={t("关联计算节点")}
                    description={tf("共 {count} 台绑定节点", { count: gwNodes.length })}
                  />
                  {gwNodes.length === 0 ? (
                    <EmptyState
                      image={null}
                      title={t("还没有绑定计算节点")}
                      body={t("可在「计算节点 → 编辑配置」中选择此网络接入，让节点上的实例自动获取公网入口。")}
                    />
                  ) : (
                    <>
                      {/* Mobile: Key-Value Detail Cards (Plan A) */}
                      <div className="divide-y divide-[#EEF0F7] md:hidden">
                        {gwNodes.map((n) => {
                          const ready = (n.status?.phase || "") === "Ready";
                          const detectedInternal =
                            n.status?.addresses?.find((a) => a.type === "InternalIP")?.address || "";
                          const effectiveInternal = n.spec?.internalIP || detectedInternal;
                          const hosted = instances.filter((i) => i.spec?.nodeName === n.metadata.name).length;
                          return (
                            <div key={`${n.metadata.name}-m`} className="space-y-2 p-4">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                  <Link
                                    href={`/console/admin/nodes?node=${encodeURIComponent(n.metadata.name)}`}
                                    className="truncate text-[14px] font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                                  >
                                    {n.metadata.name}
                                  </Link>
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${
                                      ready ? "text-[#067647]" : "text-[#B42318]"
                                    }`}
                                  >
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${ready ? "bg-[#1F9D55]" : "bg-[#D92D20]"}`}
                                      aria-hidden
                                    />
                                    {ready ? t("在线") : t("离线")}
                                  </span>
                                </div>
                                <Link
                                  href={`/console/admin/nodes?node=${encodeURIComponent(n.metadata.name)}`}
                                  className="shrink-0 text-xs font-medium text-[#2B3AE8] hover:underline"
                                >
                                  {t("查看节点")}
                                </Link>
                              </div>
                              <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                                <div className="flex items-center justify-between gap-3 py-2">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("回源内网")}</dt>
                                  <dd className="min-w-0 truncate text-right font-mono text-[#14161F]">
                                    {effectiveInternal || "—"}
                                    {n.spec?.internalIP ? ` (${t("已覆盖")})` : ""}
                                  </dd>
                                </div>
                                <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                                  <dt className="shrink-0 text-[#8A90A6]">{t("运行服务器")}</dt>
                                  <dd className="font-mono tabular-nums text-[#5B6075]">
                                    {tf("{count} 台", { count: hosted })}
                                  </dd>
                                </div>
                              </dl>
                            </div>
                          );
                        })}
                      </div>

                      <div tabIndex={0} role="region" aria-label={t("关联计算节点")} className="hidden overflow-x-auto md:block">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <caption className="sr-only">{t("关联计算节点")}</caption>
                        <thead className="sticky top-0 z-10 bg-white">
                          <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                            <th scope="col" className="px-6 py-3.5 font-medium">{t("节点名称")}</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">{t("状态")}</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">{t("回源内网地址")}</th>
                            <th scope="col" className="px-4 py-3.5 font-medium">{t("运行服务器")}</th>
                            <th scope="col" className="px-6 py-3.5 text-right font-medium">{t("操作")}</th>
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
                                  <Badge tone={ready ? "success" : "danger"}>{ready ? t("在线") : t("离线")}</Badge>
                                </td>
                                <td className="px-4 py-4">
                                  <Mono className="text-[#14161F]">{effectiveInternal || "—"}</Mono>
                                  {n.spec?.internalIP && (
                                    <div className="mt-0.5 text-xs text-[#8A90A6]">{t("已指定覆盖地址")}</div>
                                  )}
                                </td>
                                <td className="px-4 py-4 text-[#5B6075]">{tf("{count} 台", { count: hosted })}</td>
                                <td className="px-6 py-4 text-right">
                                  <Link
                                    href={`/console/admin/nodes?node=${encodeURIComponent(n.metadata.name)}`}
                                    className="text-xs font-medium text-[#2B3AE8] hover:underline"
                                  >
                                    {t("查看节点")}
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    </>
                  )}
                </Card>
              )}

              {detailTab === "settings" && (() => {
                const settingsDirty = hasGatewayFormChanges(gw, false);
                const derivedRelayEndpoint = defaultRelayEndpointFor(formAddress.trim() || gw.address);
                const effectiveRelayEndpoint = formRelayEndpoint.trim() || derivedRelayEndpoint;
                const deleteBlockedSummary =
                  gwNodes.length > 0 && gwExposures.length > 0
                    ? tf("{nodes} 台计算节点与 {exposures} 台服务器映射", {
                        nodes: gwNodes.length,
                        exposures: gwExposures.length,
                      })
                    : gwNodes.length > 0
                      ? tf("{count} 台计算节点", { count: gwNodes.length })
                      : gwExposures.length > 0
                        ? tf("{count} 台服务器映射", { count: gwExposures.length })
                        : "";
                const deleteBlocked = Boolean(deleteBlockedSummary);

                return (
                  <div className="space-y-5">
                    {gw.disabled && (
                      <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#B54708]">
                        {t("当前接入已停用：云服转发、桌面端公网中继与智能 P2P 调度已暂停")}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => void submitGatewayForm(e, gw, false)}
                      noValidate
                      className="space-y-5"
                    >
                      <Card className="overflow-hidden">
                        <CardHeader title={t("基础配置")} />
                        <div className="grid grid-cols-1 gap-4 p-6 sm:grid-cols-2">
                          <Field
                            label={t("公网连接地址")}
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
                            label={t("所属地域")}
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
                              placeholder={t(meta.regionPlaceholder)}
                              autoComplete="off"
                            />
                          </Field>
                        </div>
                      </Card>

                      <Card className="overflow-hidden">
                        <CardHeader title={t("接入服务")} />
                        <div className="divide-y divide-[#EEF0F7]">
                          {/* 1. 云服转发 */}
                          <div className="space-y-4 p-6">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-semibold text-[#14161F]">{t("云服转发")}</span>
                                <Badge tone="neutral">{providerLabel(formProvider)}</Badge>
                              </div>
                              {gw.disabled && <Badge tone="warning">{t("随网关停用")}</Badge>}
                            </div>

                            {formProvider === "direct" ? (
                              <div className="flex flex-col gap-1.5 rounded-xl border border-[#EEF0F7] bg-[#FAFBFD] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                                <span className="text-[#8A90A6]">{t("复用计算节点宿主机端口，无需分配网关端口池")}</span>
                                <Mono className="shrink-0 text-[#14161F]">
                                  {formAddress.trim() || gw.address || "—"}
                                </Mono>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Field
                                  label={t("公网端口池")}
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
                                      aria-label={t("结束公网端口")}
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

                                <Field
                                  label={t("端口上限")}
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
                                    placeholder={t("留空表示不限")}
                                    className="font-mono"
                                  />
                                </Field>

                                {formProvider === "envoy" && (
                                  <>
                                    <Field
                                      label={t("回源连接超时")}
                                      htmlFor="gw-connect-timeout"
                                      error={
                                        showConnTimeoutErr ? (
                                          <span id={connTimeoutErrId}>{connTimeoutErr}</span>
                                        ) : undefined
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
                                        placeholder={t("默认 5s")}
                                        className="font-mono"
                                        autoComplete="off"
                                      />
                                    </Field>
                                    <Field
                                      label={t("UDP 会话保持超时")}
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
                                        placeholder={t("默认 60s")}
                                        className="font-mono"
                                        autoComplete="off"
                                      />
                                    </Field>
                                  </>
                                )}

                                {isCloudLB && (
                                  <Field
                                    label={t("负载均衡实例 ID")}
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

                                {formProvider === "aliyun-nlb" && (
                                  <Field
                                    label={t("专有网络 VPC ID")}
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
                                )}
                              </div>
                            )}
                          </div>

                          {/* 2. 桌面端公网中继 */}
                          <div className="space-y-4 p-6">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-semibold text-[#14161F]">{t("桌面端公网中继")}</span>
                                {gw.disabled && formRelayEnabled && <Badge tone="warning">{t("随网关停用")}</Badge>}
                              </div>
                              <Switch
                                checked={formRelayEnabled}
                                onChange={setFormRelayEnabled}
                                label={t("开启桌面端公网中继")}
                              />
                            </div>

                            {formRelayEnabled && (
                              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Field
                                  label={t("中继端口池")}
                                  htmlFor="gw-relay-port-min"
                                  error={showRelayPortsErr ? <span id={relayPortsErrId}>{relayPortsErr}</span> : undefined}
                                >
                                  <div className="flex items-center gap-2">
                                    <Input
                                      id="gw-relay-port-min"
                                      type="number"
                                      min={1024}
                                      max={65535}
                                      required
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
                                      required
                                      aria-label={t("结束中继端口")}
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

                                <Field
                                  label={t("隧道入口地址")}
                                  htmlFor="gw-relay-endpoint"
                                  hint={t("留空跟随公网地址，HTTPS 反代时填写 wss://")}
                                  error={
                                    showRelayEndpointErr ? (
                                      <span id={relayEndpointErrId}>{relayEndpointErr}</span>
                                    ) : undefined
                                  }
                                >
                                  <div className="flex items-center gap-1.5">
                                    <Input
                                      id="gw-relay-endpoint"
                                      value={formRelayEndpoint}
                                      onChange={(e) => {
                                        setFormRelayEndpoint(e.target.value);
                                        setDirty((prev) => ({ ...prev, relayEndpoint: true }));
                                      }}
                                      onBlur={() => setBlurred((prev) => ({ ...prev, relayEndpoint: true }))}
                                      aria-invalid={showRelayEndpointErr ? "true" : "false"}
                                      aria-describedby={showRelayEndpointErr ? relayEndpointErrId : undefined}
                                      placeholder={derivedRelayEndpoint || t("留空自动跟随公网连接地址")}
                                      className="min-w-0 flex-1 font-mono"
                                      autoComplete="off"
                                    />
                                    {effectiveRelayEndpoint && (
                                      <CopyButton text={effectiveRelayEndpoint} label={t("复制中继地址")} />
                                    )}
                                  </div>
                                </Field>

                                <div className="space-y-1.5">
                                  <div className="text-[13px] font-medium text-[#3D4258]">{t("调度状态")}</div>
                                  <Segmented<"active" | "drain">
                                    label={t("中继调度状态")}
                                    value={formRelayDraining ? "drain" : "active"}
                                    onChange={(v) => setFormRelayDraining(v === "drain")}
                                    items={[
                                      { value: "active", label: t("正常调度") },
                                      { value: "drain", label: t("维护摘除") },
                                    ]}
                                  />
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 3. 智能 P2P 联机 */}
                          <div className="space-y-4 p-6">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-semibold text-[#14161F]">{t("智能 P2P 联机")}</span>
                                {gw.disabled && formP2PEnabled && <Badge tone="warning">{t("随网关停用")}</Badge>}
                              </div>
                              <Switch
                                checked={formP2PEnabled}
                                onChange={setFormP2PEnabled}
                                label={t("开启智能 P2P 联机")}
                              />
                            </div>

                            {formP2PEnabled && (
                              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <Field label={t("监听端口（TCP / UDP）")} htmlFor="gw-p2p-port">
                                  <Input
                                    id="gw-p2p-port"
                                    type="number"
                                    min={1024}
                                    max={65535}
                                    value={formP2PPort}
                                    onChange={(e) => setFormP2PPort(e.target.value)}
                                    placeholder="11010"
                                    className="font-mono"
                                  />
                                </Field>

                                <Field label={t("带宽警戒上限（MB/s）")} htmlFor="gw-p2p-bw">
                                  <Input
                                    id="gw-p2p-bw"
                                    type="number"
                                    min={1}
                                    max={10000}
                                    value={formP2PBwLimitMB}
                                    onChange={(e) => setFormP2PBwLimitMB(e.target.value)}
                                    placeholder="10"
                                    className="font-mono"
                                  />
                                </Field>

                                <div className="space-y-1.5">
                                  <div className="text-[13px] font-medium text-[#3D4258]">{t("调度状态")}</div>
                                  <Segmented<"active" | "drain">
                                    label={t("调度状态")}
                                    value={formP2PDraining ? "drain" : "active"}
                                    onChange={(v) => setFormP2PDraining(v === "drain")}
                                    items={[
                                      { value: "active", label: t("正常调度") },
                                      { value: "drain", label: t("维护摘除") },
                                    ]}
                                  />
                                </div>

                                <div className="space-y-1.5">
                                  <div className="text-[13px] font-medium text-[#3D4258]">{t("转发策略")}</div>
                                  <Segmented<"auto" | "coordinate-only">
                                    label={t("转发策略")}
                                    value={formP2PRelayMode}
                                    onChange={setFormP2PRelayMode}
                                    items={[
                                      { value: "auto", label: t("允许中继") },
                                      { value: "coordinate-only", label: t("仅穿透") },
                                    ]}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 border-t border-[#EEF0F7] bg-[#FAFBFD] px-6 py-3">
                          <Button
                            variant="secondary"
                            type="button"
                            disabled={!settingsDirty || saving}
                            onClick={() => populateFormFields(gw)}
                          >
                            {t("重置")}
                          </Button>
                          <Button
                            variant="primary"
                            type="submit"
                            disabled={!settingsDirty || saving}
                            loading={saving}
                          >
                            {t("保存更改")}
                          </Button>
                        </div>
                      </Card>
                    </form>

                    <Card className="overflow-hidden border-[#FECDCA]">
                      <div className="border-b border-[#FECDCA]/70 bg-[#FEF3F2]/60 px-6 py-4">
                        <h3 className="text-[15px] font-semibold text-[#B42318]">{t("危险操作")}</h3>
                      </div>
                      <div className="divide-y divide-[#EEF0F7]">
                        <div className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-[#14161F]">
                              {gw.disabled ? t("恢复网络接入") : t("停用网络接入")}
                            </div>
                            <div className="mt-0.5 text-xs text-[#8A90A6]">
                              {gw.disabled
                                ? t("恢复云服转发、公网中继与 P2P 调度")
                                : t("暂停云服转发、公网中继与 P2P 调度，节点与实例不受影响")}
                            </div>
                          </div>
                          <div className="shrink-0 self-start sm:self-center">
                            <Button variant="secondary" onClick={() => setToggleTarget(gw)}>
                              {gw.disabled ? t("恢复启用") : t("停用接入")}
                            </Button>
                          </div>
                        </div>

                        <div className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-[#B42318]">{t("删除网络接入")}</div>
                            <div className="mt-0.5 text-xs text-[#8A90A6]">
                              {deleteBlocked
                                ? tf("当前仍关联 {targets}，请先解绑后再删除", { targets: deleteBlockedSummary })
                                : t("不可恢复，释放全部端口池")}
                            </div>
                          </div>
                          <div className="shrink-0 self-start sm:self-center">
                            <Button
                              variant="danger"
                              disabled={deleteBlocked}
                              title={
                                deleteBlocked
                                  ? tf("需先解绑 {targets}", { targets: deleteBlockedSummary })
                                  : undefined
                              }
                              icon={<Trash2 className="h-4 w-4" aria-hidden />}
                              onClick={() => setDeleteTarget(gw)}
                            >
                              {t("删除接入")}
                            </Button>
                          </div>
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
        title={
          editingTarget
            ? tf("编辑网络接入 · {name}", { name: editingTarget.metadata.name })
            : t("添加网络接入")
        }
        width="max-w-xl"
        footer={
          <>
            <Button variant="ghost" onClick={closeEditModal} disabled={saving}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="gateway-form"
              loading={saving}
              disabled={editingTarget ? !hasGatewayFormChanges(editingTarget, true) : false}
            >
              {editingTarget ? t("保存修改") : t("添加接入")}
            </Button>
          </>
        }
      >
        <form id="gateway-form" onSubmit={(e) => void submitGatewayForm(e, editingTarget, true)} noValidate>
          <div className="min-h-[380px] space-y-4">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Field
                label={t("名称")}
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
                  placeholder={t("小写字母、数字和短横线")}
                  autoComplete="off"
                />
              </Field>

              <Field label={t("接入方式")} htmlFor="gw-provider">
                <Select
                  id="gw-provider"
                  value={formProvider}
                  disabled={providerLocked}
                  title={providerLocked ? t("已有计算节点或运行中服务器关联，无法切换接入方式") : undefined}
                  onChange={(e) => {
                    setFormProvider(e.target.value as GatewayProvider);
                    setSubmitted(false);
                  }}
                >
                  <option value="direct">{t("节点直连")}</option>
                  <option value="envoy">{t("Envoy 边缘转发")}</option>
                  <option value="tencent-clb">{t("腾讯云负载均衡")}</option>
                  <option value="aliyun-nlb">{t("阿里云负载均衡")}</option>
                </Select>
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Field
                label={t("公网连接地址")}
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
                  placeholder={t("域名或公网 IP")}
                  className="font-mono"
                  autoComplete="off"
                />
              </Field>

              <Field
                label={isCloudLB ? t("所属地域") : t("所属地域（选填）")}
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
                  placeholder={t(meta.regionPlaceholder)}
                  autoComplete="off"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <Field
                label={t("起始公网端口")}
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
                  placeholder={formProvider === "direct" ? t("同节点端口") : undefined}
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
              <Field label={t("结束公网端口")} htmlFor="gw-port-max">
                <Input
                  id="gw-port-max"
                  type={formProvider === "direct" ? "text" : "number"}
                  min={1024}
                  max={65535}
                  required={formProvider !== "direct"}
                  disabled={formProvider === "direct"}
                  value={formProvider === "direct" ? "" : formPortMax}
                  placeholder={formProvider === "direct" ? t("同节点端口") : undefined}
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
                label={t("端口上限（选填）")}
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
                  placeholder={formProvider === "direct" ? "—" : t("不限")}
                  className="font-mono"
                />
              </Field>
            </div>

            {formProvider === "envoy" && (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <Field
                  label={t("回源连接超时（选填）")}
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
                    placeholder={t("默认 5s")}
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
                <Field
                  label={t("UDP 会话保持超时（选填）")}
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
                    placeholder={t("默认 60s（如 120s）")}
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
              </div>
            )}

            {formProvider === "tencent-clb" && (
              <Field
                label={t("负载均衡实例 ID")}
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
                  label={t("负载均衡实例 ID")}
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
                  label={t("专有网络 VPC ID")}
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
                  <div className="text-[14px] font-medium text-[#14161F]">{t("桌面端公网中继")}</div>
                  <div className="mt-0.5 text-xs text-[#8A90A6]">
                    {t("开启后，此接入节点可兼作 GamePanel Desktop 本机房间的公网联机入口。")}
                  </div>
                </div>
                <Switch
                  checked={formRelayEnabled}
                  onChange={setFormRelayEnabled}
                  label={t("开启桌面端公网中继")}
                />
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <Field
                  label={t("中继隧道地址")}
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
                        : "ws://203.0.113.10:18443/relay/v1/connect"
                    }
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-3.5">
                    <Field label={t("起始中继端口")} htmlFor="gw-modal-relay-port-min">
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
                    <Field label={t("结束中继端口")} htmlFor="gw-modal-relay-port-max">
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
                <div className="text-[14px] font-medium text-[#14161F]">{t("停用此网络接入")}</div>
                <Switch checked={formDisabled} onChange={setFormDisabled} label={t("停用此网络接入")} />
              </div>
            )}
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={
          toggleTarget?.disabled
            ? tf("启用网络接入 {name}？", { name: toggleTarget.metadata.name })
            : tf("停用网络接入 {name}？", { name: toggleTarget?.metadata.name ?? "" })
        }
        body={
          toggleTarget?.disabled
            ? t("启用后将恢复云服转发、桌面端公网中继与智能 P2P 调度。")
            : t("停用后将暂停云服转发、桌面端公网中继与智能 P2P 调度，计算节点与游戏实例不受影响。")
        }
        confirmLabel={toggleTarget?.disabled ? t("确认启用") : t("确认停用")}
        loading={toggleBusy}
        onConfirm={() => void handleToggleDisabled()}
        onClose={() => !toggleBusy && setToggleTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={tf("删除网络接入 {name}？", { name: deleteTarget?.metadata.name ?? "" })}
        body={t("仅当没有任何计算节点或服务器端口映射引用该接入时才可删除。")}
        confirmLabel={t("确认删除")}
        danger
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => !deleting && setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(rotateTarget)}
        title={tf("重置 {name} 的接入凭证？", { name: rotateTarget?.metadata.name ?? "" })}
        body={t("重置后将生成新的专属接入凭证，旧凭证会立即失效（同时影响 Envoy 转发、桌面端中继与智能 P2P），需在接入服务器重新执行启动命令。")}
        confirmLabel={t("确认重置")}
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
        title={tf("接入凭证 · {name}", { name: issued?.gateway ?? "" })}
        width="max-w-xl"
        footer={
          <Button variant="primary" onClick={() => setIssued(null)}>
            {t("我已保存")}
          </Button>
        }
      >
        {issued && (() => {
          const isEnvoyIssued = issued.provider === "envoy";
          const relayEnabled = Boolean(issued.relay?.enabled);
          const p2pEnabled = Boolean(issued.p2p?.enabled);
          const needsApiEndpoint = relayEnabled || p2pEnabled;
          const deployCmd = buildGatewayDockerCommand({
            gatewayName: issued.gateway,
            provider: issued.provider,
            xdsEndpointRaw: xdsEndpoint,
            apiEndpointRaw: apiEndpoint,
            token: issued.token,
            relay: issued.relay,
            p2p: issued.p2p,
          });
          const pMin = issued.portMin ?? 20000;
          const pMax = issued.portMax ?? 40000;
          const relayPort = parseRelayListenPort(issued.relay?.endpoint);
          const rMin = issued.relay?.portRange?.min ?? 30001;
          const rMax = issued.relay?.portRange?.max ?? 39999;
          const p2pPort = issued.p2p?.port || 11010;
          const firewallPorts = [
            isEnvoyIssued ? tf("转发端口 TCP/UDP {min}–{max}", { min: pMin, max: pMax }) : "",
            relayEnabled
              ? tf("中继控制 {port}/TCP 及端口 TCP/UDP {min}–{max}", { port: relayPort, min: rMin, max: rMax })
              : "",
            p2pEnabled ? tf("智能 P2P TCP/UDP {port}", { port: p2pPort }) : "",
          ].filter(Boolean);
          return (
            <div className="space-y-4">
              <div className={`grid grid-cols-1 gap-3.5 ${isEnvoyIssued && needsApiEndpoint ? "sm:grid-cols-2" : ""}`}>
                {isEnvoyIssued && (
                  <Field label={t("控制面 xDS 地址")} htmlFor="gw-xds-endpoint">
                    <Input
                      id="gw-xds-endpoint"
                      value={xdsEndpoint}
                      onChange={(e) => setXdsEndpoint(e.target.value)}
                      placeholder="10.0.0.10:18000"
                      className="font-mono"
                      autoComplete="off"
                    />
                  </Field>
                )}
                {needsApiEndpoint && (
                  <Field label={t("控制面 API 地址")} htmlFor="gw-api-endpoint">
                    <Input
                      id="gw-api-endpoint"
                      value={apiEndpoint}
                      onChange={(e) => setApiEndpoint(e.target.value)}
                      placeholder="https://cloud.gamepanel.site"
                      className="font-mono"
                      autoComplete="off"
                    />
                  </Field>
                )}
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-[#5B6075]">{t("网关接入凭证")}</div>
                <div className="flex items-start gap-2 rounded-xl bg-[#F7F8FC] p-3.5">
                  <Mono className="min-w-0 flex-1 break-all text-[13px] text-[#14161F]">{issued.token}</Mono>
                  <CopyButton text={issued.token} label={t("复制凭证")} />
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-[#5B6075]">{t("一键启动命令")}</div>
                <div className="flex items-start gap-2 rounded-xl bg-[#F7F8FC] p-3.5">
                  <Mono className="min-w-0 flex-1 break-all text-[12px] text-[#14161F]">{deployCmd}</Mono>
                  <CopyButton text={deployCmd} label={t("复制启动命令")} />
                </div>
              </div>
              <p className="text-[13px] text-[#B54708]">
                {firewallPorts.length > 0
                  ? tf("请放行 {ports}；凭证仅显示一次。", { ports: firewallPorts.join(t("、")) })
                  : t("凭证仅显示一次，请妥善保存。")}
              </p>
            </div>
          );
        })()}
      </Modal>
      <GatewayP2PPeersModal room={inspectP2PRoom} onClose={() => setInspectP2PRoom(null)} />

      <GatewayProbeModal
        open={probeOpen}
        gatewayName={selectedGateway?.metadata.name ?? ""}
        loading={probeLoading}
        result={probeResult}
        onRerun={() => selectedGateway && void runGatewayProbe(selectedGateway.metadata.name)}
        onClose={() => setProbeOpen(false)}
      />
    </div>
  );
}
