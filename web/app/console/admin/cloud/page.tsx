"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cloud,
  CloudOff,
  Globe,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Unlink,
} from "lucide-react";
import { useConsole } from "../../ConsoleProvider";
import { errorMessage } from "../../lib/session";
import type { CloudBinding, CloudBindingPhase, KubeList } from "../../lib/types";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  CopyButton,
  Field,
  Input,
  Mono,
  PageHeader,
  Skeleton,
  Switch,
} from "../../../components/console/ui";

const BINDINGS_API = "/apis/core.gamepanel.io/v1/cloudbindings";
const DEFAULT_CLOUD_URL = "https://cloud.gamepanel.site";
const DEFAULT_BINDING_NAME = "default";

const PHASE_META: Record<CloudBindingPhase, { label: string; tone: "success" | "warning" | "danger" | "neutral" | "accent" }> = {
  Pending: { label: "正在发起授权", tone: "accent" },
  Authorizing: { label: "等待云端确认", tone: "warning" },
  Connected: { label: "已连接", tone: "success" },
  Degraded: { label: "心跳异常", tone: "warning" },
  Disconnected: { label: "已断开", tone: "neutral" },
};

function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("zh-CN", { hour12: false });
}

function formatCountdown(iso?: string, nowMs = Date.now()): string {
  if (!iso) return "";
  const diff = Math.floor((new Date(iso).getTime() - nowMs) / 1000);
  if (diff <= 0) return "已过期";
  const min = Math.floor(diff / 60);
  const sec = diff % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export default function AdminCloudPage() {
  const { apiFetch, toast, isAdmin } = useConsole();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [binding, setBinding] = useState<CloudBinding | null>(null);

  const [cloudUrl, setCloudUrl] = useState(DEFAULT_CLOUD_URL);
  const [deviceName, setDeviceName] = useState("gamepanel-lite");
  const [allowLobby, setAllowLobby] = useState(true);
  const [allowRelay, setAllowRelay] = useState(true);
  const [allowRemoteControl, setAllowRemoteControl] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [patchingField, setPatchingField] = useState<string | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const fetchBinding = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const res = await apiFetch(BINDINGS_API);
        if (!res.ok) {
          throw new Error(await errorMessage(res, "获取云端连接状态失败"));
        }
        const list = (await res.json()) as KubeList<CloudBinding>;
        const items = list.items || [];
        const current = items.find((item) => item.metadata.name === DEFAULT_BINDING_NAME) || items[0] || null;
        setBinding(current);
        if (current) {
          setCloudUrl(current.spec.cloudUrl || DEFAULT_CLOUD_URL);
          setDeviceName(current.spec.deviceName || "gamepanel-lite");
          setAllowLobby(Boolean(current.spec.allowLobby));
          setAllowRelay(Boolean(current.spec.allowRelay));
          setAllowRemoteControl(Boolean(current.spec.allowRemoteControl));
        }
      } catch (err) {
        if (!silent) {
          toast("error", err instanceof Error ? err.message : "加载云端连接信息失败");
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [apiFetch, toast],
  );

  useEffect(() => {
    void fetchBinding(true);
  }, [fetchBinding]);

  const phase: CloudBindingPhase | null = binding?.status?.phase || (binding ? "Pending" : null);
  const isAuthorizingFlow = phase === "Pending" || phase === "Authorizing";
  const isConnectedFlow = phase === "Connected" || phase === "Degraded";

  useEffect(() => {
    if (!isAuthorizingFlow) return;
    const pollId = window.setInterval(() => {
      void fetchBinding(true);
    }, 3000);
    const tickId = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearInterval(pollId);
      window.clearInterval(tickId);
    };
  }, [isAuthorizingFlow, fetchBinding]);

  const verifyURL = useMemo(() => {
    return binding?.status?.verificationUriComplete || binding?.status?.verificationUri || "";
  }, [binding]);

  const handleConnect = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedURL = cloudUrl.trim().replace(/\/+$/, "");
    if (!trimmedURL || !/^https?:\/\//i.test(trimmedURL)) {
      toast("error", "请输入有效的 Cloud 服务地址（以 http:// 或 https:// 开头）");
      return;
    }
    setSubmitting(true);
    try {
      if (binding) {
        const delRes = await apiFetch(`${BINDINGS_API}/${encodeURIComponent(binding.metadata.name)}`, {
          method: "DELETE",
        });
        if (!delRes.ok && delRes.status !== 404) {
          throw new Error(await errorMessage(delRes, "清理旧连接失败"));
        }
      }
      const res = await apiFetch(BINDINGS_API, {
        method: "POST",
        body: JSON.stringify({
          metadata: { name: DEFAULT_BINDING_NAME },
          spec: {
            cloudUrl: trimmedURL,
            deviceName: deviceName.trim() || "gamepanel-lite",
            allowLobby,
            allowRelay,
            allowRemoteControl,
          },
        }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, "发起云端授权失败"));
      }
      const created = (await res.json()) as CloudBinding;
      setBinding(created);
      toast("success", "已创建云端连接请求，正在获取设备授权码");
      window.setTimeout(() => void fetchBinding(true), 800);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "发起云端授权失败");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleCapability = async (
    field: "allowLobby" | "allowRelay" | "allowRemoteControl",
    nextVal: boolean,
  ) => {
    if (!binding) return;
    setPatchingField(field);
    const nextSpec = {
      ...binding.spec,
      [field]: nextVal,
    };
    try {
      const res = await apiFetch(`${BINDINGS_API}/${encodeURIComponent(binding.metadata.name)}`, {
        method: "PATCH",
        body: JSON.stringify({ spec: nextSpec }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, "更新能力开关失败"));
      }
      const updated = (await res.json()) as CloudBinding;
      setBinding(updated);
      setAllowLobby(Boolean(updated.spec.allowLobby));
      setAllowRelay(Boolean(updated.spec.allowRelay));
      setAllowRemoteControl(Boolean(updated.spec.allowRemoteControl));
      toast("success", "云端能力配置已更新，将在下一次心跳立即生效");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "更新能力开关失败");
    } finally {
      setPatchingField(null);
    }
  };

  const handleDisconnect = async () => {
    if (!binding) return;
    setDisconnecting(true);
    try {
      const res = await apiFetch(`${BINDINGS_API}/${encodeURIComponent(binding.metadata.name)}`, {
        method: "DELETE",
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(await errorMessage(res, "断开云端连接失败"));
      }
      setBinding(null);
      setDisconnectOpen(false);
      toast("success", "已断开与 GamePanel Cloud 的连接，本地服务继续独立运行");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "断开云端连接失败");
    } finally {
      setDisconnecting(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <PageHeader title="云端连接" description="仅平台管理员可管理 GamePanel Cloud 桥接状态" />
        <Card className="p-8 text-center text-sm text-[#5F657A]">
          当前账号没有平台管理员权限，请联系本地 Lite 管理员配置云端连接。
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="云端连接"
        description="将本地 GamePanel Lite 可选挂载至 GamePanel Cloud，按需开启联机大厅、公网穿透与远程托管"
        actions={
          <div className="flex items-center gap-2">
            {phase && <Badge tone={PHASE_META[phase].tone}>{PHASE_META[phase].label}</Badge>}
            <Button
              variant="secondary"
              size="sm"
              loading={refreshing}
              onClick={() => void fetchBinding(false)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新状态
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-[340px] rounded-2xl lg:col-span-2" />
          <Skeleton className="h-[340px] rounded-2xl" />
        </div>
      ) : isAuthorizingFlow && binding ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="p-6 lg:col-span-2">
            <CardHeader
              title="等待在 GamePanel Cloud 确认设备授权"
              description="采用 RFC 8628 设备码授权流程，无需在本机输入 Cloud 账号密码"
              actions={
                binding.status?.expiresAt ? (
                  <Badge tone="warning">剩余 {formatCountdown(binding.status.expiresAt, nowMs)}</Badge>
                ) : null
              }
            />

            <div className="mt-6 rounded-2xl border border-[#E6E9F4] bg-[#F7F9FF] p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-[#5F657A]">设备确认码（User Code）</div>
                  {binding.status?.userCode ? (
                    <div className="mt-2 font-mono text-3xl font-bold tracking-[0.2em] text-[#14161F]">
                      {binding.status.userCode}
                    </div>
                  ) : (
                    <div className="mt-2 flex items-center gap-2 text-sm text-[#5F657A]">
                      <Loader2 className="h-4 w-4 animate-spin text-[#2B3AE8]" />
                      正在向 Cloud 申请设备授权码…
                    </div>
                  )}
                </div>
                {binding.status?.userCode && <CopyButton text={binding.status.userCode} label="复制设备码" />}
              </div>

              {binding.status?.message && (
                <p className="mt-4 text-xs text-[#5F657A]">{binding.status.message}</p>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                {verifyURL ? (
                  <a
                    href={verifyURL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#2B3AE8] px-4 text-sm font-medium text-white transition hover:bg-[#2331C8]"
                  >
                    前往 Cloud 确认授权
                    <ArrowUpRight className="h-4 w-4" />
                  </a>
                ) : null}
                <Button variant="ghost" onClick={() => setDisconnectOpen(true)}>
                  取消授权
                </Button>
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2 text-xs text-[#5F657A]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2B3AE8]" />
              <span>后台控制器每 3 秒自动同步授权状态，Cloud 页面点击同意后将自动建立边缘连接。</span>
            </div>
          </Card>

          <LocalFirstNoticeCard />
        </div>
      ) : isConnectedFlow && binding ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card className="p-6">
              <CardHeader
                title="云端桥接状态"
                description="本机 Lite 已作为边缘节点挂载至 GamePanel Cloud"
                actions={
                  <Button variant="danger" size="sm" onClick={() => setDisconnectOpen(true)}>
                    <Unlink className="h-3.5 w-3.5" />
                    断开连接
                  </Button>
                }
              />

              {phase === "Degraded" && binding.status?.message && (
                <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#F5D08A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{binding.status.message}</span>
                </div>
              )}

              <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                <InfoItem label="Cloud 服务地址" value={<Mono>{binding.spec.cloudUrl}</Mono>} />
                <InfoItem label="绑定 Cloud 账号" value={binding.status?.username || "—"} />
                <InfoItem label="所属工作区" value={<Mono>{binding.status?.tenant || "—"}</Mono>} />
                <InfoItem label="边缘节点名称" value={<Mono>{binding.status?.edgeNodeName || binding.spec.deviceName || "—"}</Mono>} />
                <InfoItem label="边缘节点 UID" value={<Mono>{binding.status?.edgeNodeUid || "—"}</Mono>} />
                <InfoItem label="最近云端心跳" value={formatDateTime(binding.status?.lastHeartbeatAt)} />
              </dl>
            </Card>

            <Card className="p-6">
              <CardHeader
                title="授权能力开关"
                description="所有开关实时写入本地声明式配置，关闭「云端远程托管」将立即断开反向控制隧道"
              />
              <div className="mt-4 divide-y divide-[#EEF0F7]">
                <CapabilityRow
                  icon={<Globe className="h-4 w-4 text-[#2B3AE8]" />}
                  title="联机大厅发布"
                  description="允许将本机运行中的游戏房间发布到 Cloud 联机大厅或好友列表"
                  checked={Boolean(binding.spec.allowLobby)}
                  disabled={patchingField !== null}
                  onChange={(next) => void handleToggleCapability("allowLobby", next)}
                />
                <CapabilityRow
                  icon={<Radio className="h-4 w-4 text-[#2B3AE8]" />}
                  title="公网穿透中继"
                  description="在无公网 IP 环境下申请 Cloud 中继端口，方便异地好友一键直连"
                  checked={Boolean(binding.spec.allowRelay)}
                  disabled={patchingField !== null}
                  onChange={(next) => void handleToggleCapability("allowRelay", next)}
                />
                <CapabilityRow
                  icon={<Terminal className="h-4 w-4 text-[#2B3AE8]" />}
                  title="云端远程托管"
                  description="建立出站加密 WebSocket 反向隧道，在 Cloud 控制台远程启停、查看日志与触发备份"
                  checked={Boolean(binding.spec.allowRemoteControl)}
                  disabled={patchingField !== null}
                  onChange={(next) => void handleToggleCapability("allowRemoteControl", next)}
                />
              </div>
            </Card>
          </div>

          <LocalFirstNoticeCard connected />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="p-6 lg:col-span-2">
            <CardHeader
              title="连接至 GamePanel Cloud"
              description="通过一次性设备授权码绑定 Cloud 账号，保留本机 100% 离线自治能力"
            />

            {phase === "Disconnected" && binding?.status?.message && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#E6E9F4] bg-[#F7F8FC] px-4 py-3 text-xs text-[#474D61]">
                <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-[#6F768C]" />
                <span>上次连接已断开：{binding.status.message}</span>
              </div>
            )}

            <form onSubmit={handleConnect} className="mt-5 space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Cloud 服务地址" htmlFor="cloud-url" hint="默认连接官方 Cloud，也支持自建 Cloud 地址">
                  <Input
                    id="cloud-url"
                    type="url"
                    value={cloudUrl}
                    onChange={(e) => setCloudUrl(e.target.value)}
                    placeholder={DEFAULT_CLOUD_URL}
                    required
                  />
                </Field>
                <Field label="边缘设备名称" htmlFor="device-name" hint="在 Cloud 边缘节点列表中展示的标识名">
                  <Input
                    id="device-name"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="gamepanel-lite"
                  />
                </Field>
              </div>

              <div className="rounded-2xl border border-[#EEF0F7] px-4">
                <div className="divide-y divide-[#EEF0F7]">
                  <CapabilityRow
                    icon={<Globe className="h-4 w-4 text-[#2B3AE8]" />}
                    title="联机大厅发布"
                    description="允许将本机游戏服展示到 Cloud 联机大厅与好友房间"
                    checked={allowLobby}
                    onChange={setAllowLobby}
                  />
                  <CapabilityRow
                    icon={<Radio className="h-4 w-4 text-[#2B3AE8]" />}
                    title="公网穿透中继"
                    description="按需通过 Cloud 中继分配公网地址，免路由器端口映射"
                    checked={allowRelay}
                    onChange={setAllowRelay}
                  />
                  <CapabilityRow
                    icon={<Terminal className="h-4 w-4 text-[#2B3AE8]" />}
                    title="云端远程托管"
                    description="允许通过加密反向隧道在 Cloud 页面远程启停与备份（可随时关闭）"
                    checked={allowRemoteControl}
                    onChange={setAllowRemoteControl}
                  />
                </div>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <Button type="submit" variant="primary" loading={submitting}>
                  <Cloud className="h-4 w-4" />
                  发起设备授权连接
                </Button>
                <span className="text-xs text-[#6F768C]">连接过程纯出站访问，无需开放本机公网端口</span>
              </div>
            </form>
          </Card>

          <LocalFirstNoticeCard />
        </div>
      )}

      <ConfirmDialog
        open={disconnectOpen}
        title={isAuthorizingFlow ? "取消当前设备授权？" : "断开与 GamePanel Cloud 的连接？"}
        body={
          isAuthorizingFlow
            ? "将作废本次待确认的设备码，不会影响任何本地游戏服务器。"
            : "断开后将立即停止向 Cloud 上报心跳并关闭反向隧道，本机所有本地账号、服务器与存档均不受影响。"
        }
        confirmLabel={isAuthorizingFlow ? "取消授权" : "确认断开"}
        danger
        loading={disconnecting}
        onConfirm={() => void handleDisconnect()}
        onClose={() => setDisconnectOpen(false)}
      />
    </div>
  );
}

function InfoItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-[#EEF0F7] bg-[#FAFBFD] px-4 py-3">
      <dt className="text-xs text-[#6F768C]">{label}</dt>
      <dd className="mt-1 truncate text-sm font-medium text-[#14161F]">{value}</dd>
    </div>
  );
}

function CapabilityRow({
  icon,
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EEF1FE]">
          {icon}
        </div>
        <div>
          <div className="text-sm font-medium text-[#14161F]">{title}</div>
          <div className="mt-0.5 text-xs text-[#6F768C]">{description}</div>
        </div>
      </div>
      <Switch checked={checked} disabled={disabled} label={title} onChange={onChange} />
    </div>
  );
}

function LocalFirstNoticeCard({ connected }: { connected?: boolean }) {
  return (
    <Card className="p-6">
      <CardHeader
        title="本地优先原则"
        description={connected ? "当前已开启云端桥接，本地自治能力完全不受影响" : "不连接 Cloud 同样可以使用全部本地管理功能"}
      />
      <ul className="mt-5 space-y-4 text-xs leading-relaxed text-[#474D61]">
        <li className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#1F9D55]" />
          <div>
            <div className="font-medium text-[#14161F]">本地账号与权限完全独立</div>
            <p className="mt-0.5 text-[#6F768C]">Lite 自带用户与 RBAC 体系，断网或断开 Cloud 后仍可照常登录与管理全部服务器。</p>
          </div>
        </li>
        <li className="flex items-start gap-2.5">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#2B3AE8]" />
          <div>
            <div className="font-medium text-[#14161F]">凭证 AES-256-GCM 加密落盘</div>
            <p className="mt-0.5 text-[#6F768C]">设备授权令牌仅用于后台控制器心跳与隧道鉴权，接口查询永不返回明文凭据。</p>
          </div>
        </li>
        <li className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2B3AE8]" />
          <div>
            <div className="font-medium text-[#14161F]">纯出站连接，随时可撤回</div>
            <p className="mt-0.5 text-[#6F768C]">所有心跳与反向隧道均由本机主动发起，无需暴露公网端口，一键即可断开。</p>
          </div>
        </li>
      </ul>
    </Card>
  );
}
