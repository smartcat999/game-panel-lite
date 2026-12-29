"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Globe,
  KeyRound,
  Laptop,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Unlink,
  UserPlus,
  Wifi,
  X,
} from "lucide-react";
import { useConsole } from "../../../ConsoleProvider";
import { formatRateBytes, relativeTime } from "../../../lib/format";
import { tenantRoute } from "../../../lib/routes";
import { errorMessage } from "../../../lib/session";
import {
  CapabilityDot,
  edgeCapabilities,
  isEdgeOnline,
  platformShortLabel,
} from "../../../../components/console/devices/shared";
import { Avatar } from "../../../../components/console/TopBar";
import type {
  EdgeNodeItem,
  FriendRequestItem,
  FriendshipItem,
  LobbyJoinResult,
  LobbyRoomItem,
  RelayLeaseItem,
} from "../../../lib/types";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Field,
  IconButton,
  Input,
  LinkButton,
  Modal,
  Mono,
  MoreMenu,
  PageHeader,
  PageTabs,
  Skeleton,
  focusRing,
} from "../../../../components/console/ui";
import { useWebI18n } from "@/app/lib/i18n";

type DevicesTab = "devices" | "relays" | "lobby" | "friends";

function DeviceCardSkeleton() {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Skeleton className="h-11 w-11 rounded-2xl" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-36" />
          </div>
        </div>
        <Skeleton className="h-5 w-12 rounded-full" />
      </div>
      <div className="mt-5 border-t border-[#EEF0F7] pt-4">
        <Skeleton className="h-6 w-24" />
      </div>
      <div className="mt-4 flex items-center justify-between pt-1">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-3.5 w-12" />
      </div>
    </Card>
  );
}

export default function DevicesPage() {
  const { t: tr, tf } = useWebI18n();
  const { tenant, apiFetch, toast, canManageTenant, userName } = useConsole();
  const tenantCoreBase = `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}`;

  const [tab, setTab] = useState<DevicesTab>("devices");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [devices, setDevices] = useState<EdgeNodeItem[]>([]);
  const [relays, setRelays] = useState<RelayLeaseItem[]>([]);
  const [lobbyRooms, setLobbyRooms] = useState<LobbyRoomItem[]>([]);
  const [friendships, setFriendships] = useState<FriendshipItem[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestItem[]>([]);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [unbindingEdge, setUnbindingEdge] = useState<EdgeNodeItem | null>(null);
  const [releasingRelay, setReleasingRelay] = useState<RelayLeaseItem | null>(null);
  const [removingFriend, setRemovingFriend] = useState<FriendshipItem | null>(null);

  const [addFriendOpen, setAddFriendOpen] = useState(false);
  const [friendToUser, setFriendToUser] = useState("");
  const [friendNote, setFriendNote] = useState("");
  const [addFriendBusy, setAddFriendBusy] = useState(false);
  const [addFriendError, setAddFriendError] = useState<string | null>(null);

  const [joinTarget, setJoinTarget] = useState<LobbyRoomItem | null>(null);
  const [accessCode, setAccessCode] = useState("");
  const [joinResult, setJoinResult] = useState<LobbyJoinResult | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "relays" || t === "lobby" || t === "friends") setTab(t);
  }, []);

  function changeTab(next: DevicesTab) {
    setTab(next);
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (next === "devices") sp.delete("tab");
    else sp.set("tab", next);
    const qs = sp.toString();
    window.history.replaceState(
      window.history.state,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
  }

  const load = useCallback(
    async (silent = false) => {
      if (!tenant) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [eRes, rRes, lRes, fRes, frRes] = await Promise.all([
          apiFetch(`${tenantCoreBase}/edgenodes`),
          apiFetch(`${tenantCoreBase}/relayleases`),
          apiFetch(`/apis/core.gamepanel.io/v1/lobbyrooms`),
          apiFetch(`/apis/iam.gamepanel.io/v1/friendships`),
          apiFetch(`/apis/iam.gamepanel.io/v1/friendrequests`),
        ]);
        if (eRes.ok) {
          const data = (await eRes.json()) as { items?: EdgeNodeItem[] };
          setDevices(data.items || []);
        } else if (eRes.status !== 403) {
          throw new Error(await errorMessage(eRes, tr("加载设备失败")));
        }
        if (rRes.ok) {
          const data = (await rRes.json()) as { items?: RelayLeaseItem[] };
          setRelays(data.items || []);
        }
        if (lRes.ok) {
          const data = (await lRes.json()) as { items?: LobbyRoomItem[] };
          setLobbyRooms(data.items || []);
        }
        if (fRes.ok) {
          const data = (await fRes.json()) as { items?: FriendshipItem[] };
          setFriendships(data.items || []);
        }
        if (frRes.ok) {
          const data = (await frRes.json()) as { items?: FriendRequestItem[] };
          setFriendRequests(data.items || []);
        }
      } catch (err) {
        toast("error", err instanceof Error ? err.message : tr("加载设备与联机数据失败"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [apiFetch, tenant, tenantCoreBase, toast, tr],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const query = searchQuery.trim().toLowerCase();

  const filteredDevices = useMemo(() => {
    if (!query) return devices;
    return devices.filter((d) => {
      const name = (d.spec.displayName || d.metadata.name).toLowerCase();
      const raw = d.metadata.name.toLowerCase();
      const os = `${d.status?.os || ""} ${d.status?.arch || ""}`.toLowerCase();
      const instMatch = (d.status?.instances || []).some(
        (i) => i.name.toLowerCase().includes(query) || i.displayName.toLowerCase().includes(query),
      );
      return name.includes(query) || raw.includes(query) || os.includes(query) || instMatch;
    });
  }, [devices, query]);

  const filteredRelays = useMemo(() => {
    if (!query) return relays;
    return relays.filter(
      (r) =>
        r.metadata.name.toLowerCase().includes(query) ||
        r.edgeNodeName.toLowerCase().includes(query) ||
        r.instanceName.toLowerCase().includes(query) ||
        (r.publicAddress || "").toLowerCase().includes(query),
    );
  }, [relays, query]);

  const filteredLobby = useMemo(() => {
    if (!query) return lobbyRooms;
    return lobbyRooms.filter(
      (r) =>
        r.title.toLowerCase().includes(query) ||
        r.appName.toLowerCase().includes(query) ||
        (r.appDisplayName || "").toLowerCase().includes(query) ||
        (r.hostDisplayName || r.ownerUser || "").toLowerCase().includes(query),
    );
  }, [lobbyRooms, query]);

  const filteredFriends = useMemo(() => {
    if (!query) return friendships;
    return friendships.filter((f) => {
      const friendName = (f.friendUser || f.userB || f.userA || f.metadata.name).toLowerCase();
      return friendName.includes(query);
    });
  }, [friendships, query]);

  const pendingRequests = useMemo(
    () => friendRequests.filter((r) => !r.status || r.status === "Pending"),
    [friendRequests],
  );

  const filteredRequests = useMemo(() => {
    if (!query) return pendingRequests;
    return pendingRequests.filter(
      (r) =>
        (r.fromUser || "").toLowerCase().includes(query) ||
        r.toUser.toLowerCase().includes(query) ||
        (r.note || "").toLowerCase().includes(query),
    );
  }, [pendingRequests, query]);

  async function confirmUnbindEdge() {
    if (!unbindingEdge) return;
    const name = unbindingEdge.metadata.name;
    setBusyKey(`unbind:${name}`);
    try {
      const res = await apiFetch(`${tenantCoreBase}/edgenodes/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, tr("解绑设备失败")));
      toast("success", tf("已解绑设备 {v0}", { v0: unbindingEdge.spec.displayName || name }));
      setUnbindingEdge(null);
      void load(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : tr("解绑设备失败"));
    } finally {
      setBusyKey(null);
    }
  }

  async function rotateRelayPort(lease: RelayLeaseItem) {
    const name = lease.metadata.name;
    setBusyKey(`rotate:${name}`);
    try {
      const res = await apiFetch(`${tenantCoreBase}/relayleases/${encodeURIComponent(name)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rotatePort: true }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, tr("更换公网端口失败")));
      const updated = (await res.json()) as RelayLeaseItem;
      toast("success", tf("公网地址已切换至 {v0}", { v0: updated.publicAddress || updated.publicPort || "" }));
      void load(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : tr("更换公网端口失败"));
    } finally {
      setBusyKey(null);
    }
  }

  async function confirmReleaseRelay() {
    if (!releasingRelay) return;
    const name = releasingRelay.metadata.name;
    setBusyKey(`release:${name}`);
    try {
      const res = await apiFetch(`${tenantCoreBase}/relayleases/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, tr("释放公网中继失败")));
      toast("success", tf("已释放中继租约 {name}", { name }));
      setReleasingRelay(null);
      void load(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : tr("释放公网中继失败"));
    } finally {
      setBusyKey(null);
    }
  }

  function openJoinModal(room: LobbyRoomItem) {
    setJoinTarget(room);
    setAccessCode("");
    setJoinResult(null);
    setJoinError(null);
    if (!room.hasAccessCode) void submitJoin(room, "");
  }

  async function submitJoin(room: LobbyRoomItem, code: string) {
    setJoinBusy(true);
    setJoinError(null);
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/lobbyrooms/${encodeURIComponent(room.metadata.name)}/join`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(code.trim() ? { accessCode: code.trim() } : {}),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, tr("获取联机地址失败")));
      setJoinResult((await res.json()) as LobbyJoinResult);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : tr("获取联机地址失败"));
    } finally {
      setJoinBusy(false);
    }
  }

  async function submitFriendRequest() {
    const target = friendToUser.trim();
    if (!target) {
      setAddFriendError(tr("请输入对方用户名"));
      return;
    }
    setAddFriendBusy(true);
    setAddFriendError(null);
    try {
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/friendrequests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toUser: target, note: friendNote.trim() || undefined }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, tr("发送好友申请失败")));
      toast("success", tf("已向 {target} 发送好友申请", { target }));
      setAddFriendOpen(false);
      setFriendToUser("");
      setFriendNote("");
      void load(true);
    } catch (err) {
      setAddFriendError(err instanceof Error ? err.message : tr("发送好友申请失败"));
    } finally {
      setAddFriendBusy(false);
    }
  }

  async function respondFriendRequest(req: FriendRequestItem, status: "Accepted" | "Ignored") {
    const key = `freq:${req.metadata.name}:${status}`;
    setBusyKey(key);
    try {
      const res = await apiFetch(
        `/apis/iam.gamepanel.io/v1/friendrequests/${encodeURIComponent(req.metadata.name)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, tr("处理好友申请失败")));
      toast("success", status === "Accepted" ? tf("已与 {fromUser} 成为好友", { fromUser: req.fromUser || "" }) : tr("已忽略该好友申请"));
      void load(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : tr("处理好友申请失败"));
    } finally {
      setBusyKey(null);
    }
  }

  async function confirmRemoveFriend() {
    if (!removingFriend) return;
    const name = removingFriend.metadata.name;
    setBusyKey(`unfriend:${name}`);
    try {
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/friendships/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, tr("删除好友失败")));
      toast("success", tf("已移除好友 {v0}", { v0: removingFriend.friendUser || name }));
      setRemovingFriend(null);
      void load(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : tr("删除好友失败"));
    } finally {
      setBusyKey(null);
    }
  }

  const onlineDeviceCount = devices.filter(isEdgeOnline).length;
  const totalLocalRooms = devices.reduce((sum, d) => sum + (d.status?.instances?.length || 0), 0);

  const headerDescription = useMemo(() => {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="relative inline-flex h-2 w-2">
            {onlineDeviceCount > 0 && (
              <span className="gp-dot-halo absolute inset-0 rounded-full bg-[#1F9D55]" />
            )}
            <span
              className={`relative h-2 w-2 rounded-full ${
                onlineDeviceCount > 0 ? "bg-[#1F9D55]" : "bg-[#B4BACB]"
              }`}
            />
          </span>
          <span>
            {tr("在线")} <strong className="font-semibold text-[#14161F]">{onlineDeviceCount}</strong>
            <span className="text-[#8A90A6]">/{devices.length}</span>
          </span>
        </span>
        <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
        <span>
          {tr("房间")} <strong className="font-semibold text-[#14161F]">{totalLocalRooms}</strong>
        </span>
        <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
        <span>
          {tr("中继")} <strong className="font-semibold text-[#14161F]">{relays.length}</strong>
        </span>
        <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
        <span>
          {tr("好友")} <strong className="font-semibold text-[#14161F]">{friendships.length}</strong>
        </span>
      </span>
    );
  }, [devices.length, friendships.length, onlineDeviceCount, relays.length, totalLocalRooms, tr]);

  return (
    <div>
      <PageHeader
        title={tr("我的设备")}
        description={headerDescription}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              loading={refreshing}
              icon={<RefreshCw className="h-4 w-4" />}
              aria-label={tr("刷新")}
              onClick={() => void load(true)}
            >
              <span className="hidden sm:inline">{tr("刷新")}</span>
            </Button>
            {tab === "friends" ? (
              <Button
                variant="primary"
                icon={<UserPlus className="h-4 w-4" />}
                onClick={() => {
                  setAddFriendError(null);
                  setAddFriendOpen(true);
                }}
              >
                {tr("添加好友")}
              </Button>
            ) : (
              <LinkButton href="/device" variant="primary" icon={<Laptop className="h-4 w-4" />}>
                {tr("绑定设备")}
              </LinkButton>
            )}
          </div>
        }
      />

      <PageTabs<DevicesTab>
        className="mb-5"
        label={tr("设备与联机视图")}
        value={tab}
        onChange={changeTab}
        items={[
          { value: "devices", label: tr("设备") },
          { value: "relays", label: tr("中继") },
          { value: "lobby", label: tr("大厅") },
          { value: "friends", label: tr("好友") },
        ]}
        actions={
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A90A6]" aria-hidden="true" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                tab === "devices"
                  ? tr("搜索设备名、系统或房间...")
                  : tab === "relays"
                    ? tr("搜索房间、设备或公网地址...")
                    : tab === "lobby"
                      ? tr("搜索大厅房间、游戏或房主...")
                      : tr("搜索好友用户名...")
              }
              className="h-9 pl-9 text-xs"
            />
          </div>
        }
      />

      {/* Tab Body */}
      {tab === "devices" ? (
        loading ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <DeviceCardSkeleton />
            <DeviceCardSkeleton />
            <DeviceCardSkeleton />
          </div>
        ) : devices.length === 0 ? (
          <Card className="flex flex-col overflow-hidden sm:min-h-[420px]">
            <EmptyState
              image={null}
              icon={<Laptop className="h-5 w-5" />}
              title={tr("尚未绑定设备")}
              body={tr("在本地电脑安装 GamePanel Desktop 或在主机部署 GamePanel Lite，发起设备授权后即可在此管理本地房间与联机状态。")}
              action={
                <LinkButton href="/device" variant="primary" icon={<Laptop className="h-4 w-4" />}>
                  {tr("绑定设备")}
                </LinkButton>
              }
            />
          </Card>
        ) : filteredDevices.length === 0 ? (
          <Card className="flex flex-col overflow-hidden sm:min-h-[420px]">
            <EmptyState
              image={null}
              icon={<Laptop className="h-5 w-5" />}
              title={tr("没有匹配的设备")}
              body={tr("尝试更换关键词或清空搜索条件。")}
            />
          </Card>
        ) : (
          <div className="gp-content-in grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredDevices.map((edge) => {
              const name = edge.metadata.name;
              const online = isEdgeOnline(edge);
              const caps = edgeCapabilities(edge);
              const instances = edge.status?.instances || [];
              const runningCount = instances.filter((i) => i.phase === "Running").length;
              const isLite = edge.spec.platform === "lite";
              const href = tenantRoute(tenant, `/devices/${encodeURIComponent(name)}`);

              return (
                <Card
                  key={name}
                  className="group relative flex flex-col p-5 transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-[#C7CEEE] hover:shadow-[0_14px_32px_-20px_rgba(43,58,232,0.35)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      href={href}
                      className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl ${focusRing}`}
                    >
                      <div
                        className={
                          online
                            ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]"
                            : "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#F1F3FB] text-[#6E748C]"
                        }
                      >
                        {isLite ? <Server className="h-5 w-5" /> : <Laptop className="h-5 w-5" />}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-base font-semibold text-[#14161F] transition-colors group-hover:text-[var(--gp-accent)]">
                          {edge.spec.displayName || name}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[#5B6075]">
                          {platformShortLabel(edge.spec.platform)}
                          {edge.status?.os ? ` · ${edge.status.os}/${edge.status.arch || ""}` : ""}
                        </div>
                      </div>
                    </Link>

                    {canManageTenant && (
                      <MoreMenu
                        className="h-8 w-8 bg-transparent hover:bg-[#F1F3FB]"
                        items={[
                          {
                            label: tr("解绑设备"),
                            icon: <Unlink className="h-4 w-4" />,
                            danger: true,
                            onSelect: () => setUnbindingEdge(edge),
                          },
                        ]}
                      />
                    )}
                  </div>

                  <Link href={href} className="mt-5 block flex-1">
                    <div className="flex items-baseline justify-between gap-3 border-t border-[#EEF0F7] pt-4">
                      <div>
                        <span className="text-xl font-bold tabular-nums text-[#14161F]">
                          {instances.length}
                        </span>
                        <span className="ml-1.5 text-xs text-[#5B6075]">
                          {tr("个房间")}{runningCount > 0 ? tf("（{runningCount} 运行中）", { runningCount }) : ""}
                        </span>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1.5 text-xs ${
                          online ? "font-medium text-[#067647]" : "text-[#8A90A6]"
                        }`}
                      >
                        <span className="relative inline-flex h-1.5 w-1.5 shrink-0">
                          {online && (
                            <span
                              aria-hidden
                              className="gp-dot-halo absolute inset-0 rounded-full bg-[#1F9D55]"
                            />
                          )}
                          <span
                            className={`relative h-1.5 w-1.5 rounded-full ${
                              online ? "bg-[#1F9D55]" : "bg-[#B4BACB]"
                            }`}
                          />
                        </span>
                        <span>
                          {online ? tr("在线") : tr("离线")}
                          {edge.status?.lastHeartbeatTime
                            ? ` · ${relativeTime(edge.status.lastHeartbeatTime)}`
                            : ""}
                        </span>
                      </span>
                    </div>

                    <div className="mt-4 flex items-center justify-between pt-1">
                      <div className="flex items-center gap-3">
                        <CapabilityDot label={tr("大厅")} enabled={caps.allowLobby} />
                        <CapabilityDot label={tr("中继")} enabled={caps.allowRelay} />
                        <CapabilityDot label={caps.allowRemote ? tr("远程") : tr("只读")} enabled={caps.allowRemote} />
                      </div>
                      <ChevronRight className="h-4 w-4 text-[#8A90A6] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--gp-accent)]" />
                    </div>
                  </Link>
                </Card>
              );
            })}

            <Link
              href="/device"
              className={`flex min-h-[120px] flex-col items-center justify-center gap-2.5 rounded-2xl border-2 border-dashed border-[#D5DAEE] bg-white/75 p-5 text-center text-[#5B6075] transition-colors hover:border-[var(--gp-accent)] hover:bg-white hover:text-[var(--gp-accent)] sm:min-h-[196px] sm:p-6 ${focusRing}`}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]">
                <Plus className="h-5 w-5" />
              </span>
              <div>
                <div className="text-sm font-semibold text-[#14161F]">{tr("绑定新设备")}</div>
                <div className="mt-0.5 text-xs text-[#5B6075]">{tr("连接 Desktop 或自托管 Lite")}</div>
              </div>
            </Link>
          </div>
        )
      ) : (
        <Card className="gp-content-in flex flex-col overflow-hidden sm:min-h-[420px]">
          {loading ? (
            <div className="space-y-4 p-6">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : tab === "relays" ? (
            filteredRelays.length === 0 ? (
              <EmptyState
                image={null}
                icon={<Wifi className="h-5 w-5" />}
                title={relays.length === 0 ? tr("暂无公网中继") : tr("没有匹配的中继租约")}
                body={
                  relays.length === 0
                    ? tr("在 GamePanel Desktop 的房间里开启「公网联机」后，系统会自动分配公网中继地址并在此展示。")
                    : tr("尝试更换关键词或清空搜索条件。")
                }
              />
            ) : (
              <>
                <div className="divide-y divide-[#EEF0F7] md:hidden">
                  {filteredRelays.map((lease) => {
                    const leaseName = lease.metadata.name;
                    const addr =
                      lease.publicAddress ||
                      (lease.relayHost && lease.publicPort ? `${lease.relayHost}:${lease.publicPort}` : "—");
                    return (
                      <div key={leaseName} className="space-y-2.5 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-[#14161F]">{lease.instanceName}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5B6075]">
                              <Link
                                href={tenantRoute(tenant, `/devices/${encodeURIComponent(lease.edgeNodeName)}`)}
                                className="text-[#2B3AE8] hover:underline"
                              >
                                <Mono>{lease.edgeNodeName}</Mono>
                              </Link>
                              <span>{tr("· 本地")} <Mono>:{lease.localPort}</Mono></span>
                            </div>
                          </div>
                          <Badge tone="accent">{lease.protocol || "TCP"}</Badge>
                        </div>
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F5F7FD] px-3 py-2 text-xs">
                          <Mono className="min-w-0 flex-1 truncate text-[#14161F]">{addr}</Mono>
                          {addr !== "—" && <CopyButton text={addr} label={tr("复制联机地址")} />}
                        </div>
                        {canManageTenant && (
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="text-xs text-[#8A90A6]">
                              {tr("限额：")}{lease.maxBandwidthBps ? formatRateBytes(lease.maxBandwidthBps) : tr("标准")}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busyKey !== null}
                                loading={busyKey === `rotate:${leaseName}`}
                                onClick={() => void rotateRelayPort(lease)}
                              >
                                {tr("换端口")}
                              </Button>
                              <IconButton
                                label={tr("释放中继")}
                                disabled={busyKey !== null}
                                onClick={() => setReleasingRelay(lease)}
                                className="text-[#D92D20] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </IconButton>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[680px] table-fixed text-left text-sm">
                    <colgroup>
                      <col className="w-[24%]" />
                    <col className="w-[18%]" />
                    <col className="w-[26%]" />
                    <col className="w-[16%]" />
                    <col className="w-[16%]" />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-[#EEF0F7] text-xs font-medium text-[#5B6075]">
                      <th className="px-6 py-3.5">{tr("房间")}</th>
                      <th className="px-6 py-3.5">{tr("所属设备")}</th>
                      <th className="px-6 py-3.5">{tr("公网地址")}</th>
                      <th className="px-6 py-3.5">{tr("协议与限额")}</th>
                      <th className="px-6 py-3.5 text-right">{tr("操作")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F7]">
                    {filteredRelays.map((lease) => {
                      const leaseName = lease.metadata.name;
                      const addr =
                        lease.publicAddress ||
                        (lease.relayHost && lease.publicPort ? `${lease.relayHost}:${lease.publicPort}` : "—");
                      return (
                        <tr key={leaseName} className="transition-colors hover:bg-[#F9FAFE]">
                          <td className="px-6 py-4">
                            <div className="truncate font-medium text-[#14161F]">{lease.instanceName}</div>
                            <div className="mt-0.5 truncate text-xs text-[#5B6075]">
                              {tr("本地")} <Mono>:{lease.localPort}</Mono>
                            </div>
                          </td>
                          <td className="truncate px-6 py-4 text-[#3D4258]">
                            <Link
                              href={tenantRoute(tenant, `/devices/${encodeURIComponent(lease.edgeNodeName)}`)}
                              className="hover:text-[#2B3AE8] hover:underline"
                            >
                              <Mono>{lease.edgeNodeName}</Mono>
                            </Link>
                          </td>
                          <td className="px-6 py-4">
                            <div className="inline-flex max-w-full items-center gap-1">
                              <Mono className="truncate text-[#14161F]">{addr}</Mono>
                              {addr !== "—" && <CopyButton text={addr} label={tr("复制联机地址")} />}
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-2 text-xs text-[#5B6075]">
                              <Badge tone="accent">{lease.protocol || "TCP"}</Badge>
                              <span className="truncate tabular-nums">
                                {lease.maxBandwidthBps ? formatRateBytes(lease.maxBandwidthBps) : tr("标准")}
                              </span>
                            </div>
                          </td>
                          <td className="px-6 py-4 text-right">
                            {canManageTenant && (
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={busyKey !== null}
                                  loading={busyKey === `rotate:${leaseName}`}
                                  onClick={() => void rotateRelayPort(lease)}
                                >
                                  {tr("换端口")}
                                </Button>
                                <IconButton
                                  label={tr("释放中继")}
                                  disabled={busyKey !== null}
                                  onClick={() => setReleasingRelay(lease)}
                                  className="text-[#D92D20] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </IconButton>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )
          ) : tab === "lobby" ? (
            filteredLobby.length === 0 ? (
              <EmptyState
                image={null}
                icon={<Globe className="h-5 w-5" />}
                title={lobbyRooms.length === 0 ? tr("大厅暂无公开房间") : tr("没有匹配的房间")}
                body={
                  lobbyRooms.length === 0
                    ? tr("在 GamePanel Desktop 中开启公网联机并选择「发布到大厅」，房间会自动通过心跳保持在线。")
                    : tr("尝试更换关键词或清空搜索条件。")
                }
              />
            ) : (
              <>
                <div className="divide-y divide-[#EEF0F7] md:hidden">
                  {filteredLobby.map((room) => (
                    <div key={room.metadata.name} className="space-y-2.5 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-[#14161F]">{room.title}</div>
                          <div className="mt-0.5 text-xs text-[#5B6075]">
                            {room.appDisplayName || room.appName} · {room.playersOnline}/{room.maxPlayers || 0} {tr("人")}
                            {room.region ? ` · ${room.region}` : ""}
                          </div>
                        </div>
                        <Badge tone={room.hasAccessCode ? "warning" : "success"}>
                          {room.hasAccessCode ? tr("需口令") : tr("公开")}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-[#5B6075]">
                        <span className="truncate">{tr("房主：")}{room.hostDisplayName || room.ownerUser || tr("匿名房主")}</span>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={
                            room.hasAccessCode ? (
                              <KeyRound className="h-3.5 w-3.5" />
                            ) : (
                              <Wifi className="h-3.5 w-3.5" />
                            )
                          }
                          onClick={() => openJoinModal(room)}
                        >
                          {tr("获取地址")}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[680px] table-fixed text-left text-sm">
                    <colgroup>
                      <col className="w-[30%]" />
                    <col className="w-[22%]" />
                    <col className="w-[18%]" />
                    <col className="w-[14%]" />
                    <col className="w-[16%]" />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-[#EEF0F7] text-xs font-medium text-[#5B6075]">
                      <th className="px-6 py-3.5">{tr("房间")}</th>
                      <th className="px-6 py-3.5">{tr("游戏")}</th>
                      <th className="px-6 py-3.5">{tr("房主")}</th>
                      <th className="px-6 py-3.5">{tr("加入方式")}</th>
                      <th className="px-6 py-3.5 text-right">{tr("操作")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F7]">
                    {filteredLobby.map((room) => (
                      <tr key={room.metadata.name} className="transition-colors hover:bg-[#F9FAFE]">
                        <td className="px-6 py-4">
                          <div className="truncate font-medium text-[#14161F]">{room.title}</div>
                          <div className="mt-0.5 text-xs tabular-nums text-[#5B6075]">
                            {room.playersOnline}/{room.maxPlayers || 0} {tr("人在线")}
                            {room.region ? ` · ${room.region}` : ""}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="truncate text-[#14161F]">{room.appDisplayName || room.appName}</div>
                          <div className="mt-0.5 text-xs text-[#5B6075]">{room.protocol || "TCP"}</div>
                        </td>
                        <td className="truncate px-6 py-4 text-[#3D4258]">
                          {room.hostDisplayName || room.ownerUser || tr("匿名房主")}
                        </td>
                        <td className="px-6 py-4">
                          <Badge tone={room.hasAccessCode ? "warning" : "success"}>
                            {room.hasAccessCode ? tr("需口令") : tr("公开")}
                          </Badge>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={
                              room.hasAccessCode ? (
                                <KeyRound className="h-3.5 w-3.5" />
                              ) : (
                                <Wifi className="h-3.5 w-3.5" />
                              )
                            }
                            onClick={() => openJoinModal(room)}
                          >
                            {tr("获取地址")}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )
          ) : (
            <div className="flex flex-1 flex-col">
              {filteredRequests.length > 0 && (
                <div className="border-b border-[#EEF0F7] bg-[#F7F8FC] px-4 py-4 sm:px-6">
                  <div className="mb-3 text-xs font-medium text-[#5B6075]">{tr("待处理好友申请")}</div>
                  <div className="divide-y divide-[#E7EAF5]">
                    {filteredRequests.map((req) => {
                      const isIncoming = req.toUser === userName;
                      const peer = isIncoming ? req.fromUser || tr("未知用户") : req.toUser;
                      return (
                        <div
                          key={req.metadata.name}
                          className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={peer} size={32} round />
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-[#14161F]">
                                {peer}
                                <span className="ml-2 text-xs font-normal text-[#5B6075]">
                                  {isIncoming ? tr("请求添加你为好友") : tr("已发送，等待对方确认")}
                                </span>
                              </div>
                              {req.note && <div className="mt-0.5 text-xs text-[#5B6075]">{req.note}</div>}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {isIncoming ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="primary"
                                  disabled={busyKey !== null}
                                  loading={busyKey === `freq:${req.metadata.name}:Accepted`}
                                  icon={<Check className="h-3.5 w-3.5" />}
                                  onClick={() => void respondFriendRequest(req, "Accepted")}
                                >
                                  {tr("通过")}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={busyKey !== null}
                                  loading={busyKey === `freq:${req.metadata.name}:Ignored`}
                                  icon={<X className="h-3.5 w-3.5" />}
                                  onClick={() => void respondFriendRequest(req, "Ignored")}
                                >
                                  {tr("忽略")}
                                </Button>
                              </>
                            ) : (
                              <Badge tone="neutral">{tr("待确认")}</Badge>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {filteredFriends.length === 0 ? (
                <EmptyState
                  image={null}
                  icon={<UserPlus className="h-5 w-5" />}
                  title={friendships.length === 0 ? tr("还没有好友") : tr("没有匹配的好友")}
                  body={
                    friendships.length === 0
                      ? tr("添加好友后，桌面端与网页端将同步好友关系，方便快速联机与共享房间。")
                      : tr("尝试更换关键词或清空搜索条件。")
                  }
                  action={
                    friendships.length === 0 ? (
                      <Button
                        variant="primary"
                        icon={<UserPlus className="h-4 w-4" />}
                        onClick={() => {
                          setAddFriendError(null);
                          setAddFriendOpen(true);
                        }}
                      >
                        {tr("添加好友")}
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <>
                  <div className="divide-y divide-[#EEF0F7] md:hidden">
                    {filteredFriends.map((f) => {
                      const peer = f.friendUser || (f.userA === userName ? f.userB : f.userA) || f.metadata.name;
                      return (
                        <div key={f.metadata.name} className="flex items-center justify-between gap-3 p-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={peer} size={36} round />
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-[#14161F]">{peer}</div>
                              <div className="mt-0.5 flex items-center gap-2 text-xs text-[#5B6075]">
                                <span className="text-[#067647]">{tr("已互为好友")}</span>
                                {f.metadata.creationTimestamp && (
                                  <span>· {relativeTime(f.metadata.creationTimestamp)}</span>
                                )}
                              </div>
                            </div>
                          </div>
                          <IconButton
                            label={tr("移除好友")}
                            disabled={busyKey !== null}
                            onClick={() => setRemovingFriend(f)}
                            className="text-[#D92D20] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </IconButton>
                        </div>
                      );
                    })}
                  </div>
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[600px] table-fixed text-left text-sm">
                      <colgroup>
                        <col className="w-[46%]" />
                      <col className="w-[20%]" />
                      <col className="w-[20%]" />
                      <col className="w-[14%]" />
                    </colgroup>
                    <thead>
                      <tr className="border-b border-[#EEF0F7] text-xs font-medium text-[#5B6075]">
                        <th className="px-6 py-3.5">{tr("好友")}</th>
                        <th className="px-6 py-3.5">{tr("状态")}</th>
                        <th className="px-6 py-3.5">{tr("添加时间")}</th>
                        <th className="px-6 py-3.5 text-right">{tr("操作")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF0F7]">
                      {filteredFriends.map((f) => {
                        const peer = f.friendUser || (f.userA === userName ? f.userB : f.userA) || f.metadata.name;
                        return (
                          <tr key={f.metadata.name} className="transition-colors hover:bg-[#F9FAFE]">
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                <Avatar name={peer} size={32} round />
                                <span className="truncate font-medium text-[#14161F]">{peer}</span>
                              </div>
                            </td>
                            <td className="px-6 py-4">
                              <Badge tone="success">{tr("已互为好友")}</Badge>
                            </td>
                            <td className="px-6 py-4 text-xs text-[#5B6075]">
                              {f.metadata.creationTimestamp ? relativeTime(f.metadata.creationTimestamp) : "—"}
                            </td>
                            <td className="px-6 py-4 text-right">
                              <IconButton
                                label={tr("移除好友")}
                                disabled={busyKey !== null}
                                onClick={() => setRemovingFriend(f)}
                                className="text-[#D92D20] hover:bg-[#FEF3F2] hover:text-[#B42318]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </IconButton>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Lobby Join Modal */}
      <Modal
        open={Boolean(joinTarget)}
        onClose={() => setJoinTarget(null)}
        title={joinTarget ? tf("加入房间 · {title}", { title: joinTarget.title }) : tr("加入房间")}
        description={
          joinTarget
            ? tf("{v0} · 房主 {v1}", { v0: joinTarget.appDisplayName || joinTarget.appName, v1: joinTarget.hostDisplayName || joinTarget.ownerUser || tr("匿名") })
            : undefined
        }
        footer={
          joinResult ? (
            <Button variant="primary" onClick={() => setJoinTarget(null)}>
              {tr("完成")}
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setJoinTarget(null)}>
                {tr("取消")}
              </Button>
              {joinTarget && (
                <Button
                  variant="primary"
                  loading={joinBusy}
                  icon={<Globe className="h-4 w-4" />}
                  onClick={() => void submitJoin(joinTarget, accessCode)}
                >
                  {tr("验证并获取地址")}
                </Button>
              )}
            </>
          )
        }
      >
        {joinResult ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[#F7F8FC] px-4 py-3.5">
              <div className="min-w-0">
                <div className="text-xs text-[#5B6075]">{tr("公网直连地址（")}{joinResult.protocol}）</div>
                <Mono className="mt-1 block truncate text-base font-semibold text-[#14161F]">
                  {joinResult.publicAddress}
                </Mono>
              </div>
              <CopyButton text={joinResult.publicAddress} label={tr("复制公网地址")} />
            </div>
            <p className="text-xs leading-relaxed text-[#5B6075]">
              {joinResult.notice ||
                tr("好友可直接将上方地址粘贴到游戏客户端多人联机列表加入，无需额外安装客户端。如需严格限制玩家进入，请在游戏内开启白名单或原生密码。")}
            </p>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (joinTarget) void submitJoin(joinTarget, accessCode);
            }}
          >
            {joinTarget?.hasAccessCode ? (
              <Field
                label={tr("大厅访问口令")}
                hint={tr("口令仅用于获取房间公网地址前的查看校验，不等同于游戏服务端原生密码。")}
                error={joinError}
              >
                <Input
                  type="password"
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                  placeholder={tr("请输入房主分享的访问口令")}
                  autoFocus
                />
              </Field>
            ) : joinError ? (
              <p className="text-sm text-[#B42318]">{joinError}</p>
            ) : (
              <p className="text-sm text-[#5B6075]">{tr("正在向云端获取该公开房间的联机地址…")}</p>
            )}
          </form>
        )}
      </Modal>

      {/* Unbind Device Confirmation */}
      <ConfirmDialog
        open={Boolean(unbindingEdge)}
        onClose={() => setUnbindingEdge(null)}
        title={tr("确认解绑该设备？")}
        body={
          unbindingEdge
            ? tf("解绑后将立即吊销「{v0}」的设备凭证并断开云端通道，不影响本地继续离线运行游戏。", { v0: unbindingEdge.spec.displayName || unbindingEdge.metadata.name })
            : undefined
        }
        confirmLabel={tr("解绑设备")}
        danger
        loading={Boolean(unbindingEdge && busyKey === `unbind:${unbindingEdge.metadata.name}`)}
        onConfirm={() => void confirmUnbindEdge()}
      />

      {/* Release Relay Lease Confirmation */}
      <ConfirmDialog
        open={Boolean(releasingRelay)}
        onClose={() => setReleasingRelay(null)}
        title={tr("确认释放该公网中继？")}
        body={
          releasingRelay
            ? tf("释放后将回收公网地址 {v0}，正在通过该地址直连的玩家将断开连接。", { v0: releasingRelay.publicAddress || releasingRelay.metadata.name })
            : undefined
        }
        confirmLabel={tr("释放中继")}
        danger
        loading={Boolean(releasingRelay && busyKey === `release:${releasingRelay.metadata.name}`)}
        onConfirm={() => void confirmReleaseRelay()}
      />

      {/* Add Friend Modal */}
      <Modal
        open={addFriendOpen}
        onClose={() => setAddFriendOpen(false)}
        title={tr("添加好友")}
        description={tr("输入对方在 GamePanel Cloud 的用户名，对方确认后即可在桌面端与网页端同步。")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddFriendOpen(false)}>
              {tr("取消")}
            </Button>
            <Button
              variant="primary"
              loading={addFriendBusy}
              icon={<UserPlus className="h-4 w-4" />}
              onClick={() => void submitFriendRequest()}
            >
              {tr("发送申请")}
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submitFriendRequest();
          }}
        >
          <Field label={tr("对方用户名")} error={addFriendError}>
            <Input
              value={friendToUser}
              onChange={(e) => setFriendToUser(e.target.value)}
              placeholder={tr("例如 alice")}
              autoFocus
            />
          </Field>
          <Field label={tr("验证附言（可选）")} hint={tr("最多 200 个字符")}>
            <Input
              value={friendNote}
              onChange={(e) => setFriendNote(e.target.value)}
              placeholder={tr("一起玩周末生存服")}
              maxLength={200}
            />
          </Field>
        </form>
      </Modal>

      {/* Remove Friend Confirmation */}
      <ConfirmDialog
        open={Boolean(removingFriend)}
        onClose={() => setRemovingFriend(null)}
        title={tr("确认移除该好友？")}
        body={
          removingFriend
            ? tf("移除后将解除你与「{v0}」的双向好友关系。", { v0: removingFriend.friendUser || removingFriend.metadata.name })
            : undefined
        }
        confirmLabel={tr("移除好友")}
        danger
        loading={Boolean(removingFriend && busyKey === `unfriend:${removingFriend.metadata.name}`)}
        onConfirm={() => void confirmRemoveFriend()}
      />
    </div>
  );
}
