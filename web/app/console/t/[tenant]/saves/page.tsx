"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { DragEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { useConsole } from "../../../ConsoleProvider";
import { formatBytes, phaseLabel, phaseOf, relativeTime } from "../../../lib/format";
import { tenantServerRoute } from "../../../lib/routes";
import { errorMessage } from "../../../lib/session";
import { patchUrlParams, readUrlParam } from "../../../lib/urlState";
import type { InstanceItem, SaveArchiveItem } from "../../../lib/types";
import { instancePath, toSameOriginDirectURL } from "../../../../components/console/servers/api";
import { formatSaveArchiveDisplayName } from "../../../../components/console/servers/backupUtils";
import { SaveDetailModal } from "./SaveDetailModal";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  MoreMenu,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
} from "../../../../components/console/ui";
import { useWebI18n, trWeb, trfWeb } from "@/app/lib/i18n";

type SourceFilter = "all" | "DesktopRoom" | "CloudInstance" | "Upload";

const SOURCE_TO_URL: Record<Exclude<SourceFilter, "all">, string> = {
  DesktopRoom: "desktop",
  CloudInstance: "cloud",
  Upload: "upload",
};

function parseSourceUrlParam(raw: string | null): SourceFilter {
  switch ((raw || "").trim().toLowerCase()) {
    case "desktop":
    case "desktoproom":
      return "DesktopRoom";
    case "cloud":
    case "cloudinstance":
      return "CloudInstance";
    case "upload":
      return "Upload";
    default:
      return "all";
  }
}

function normalizeAppFamily(app?: string): string {
  const s = (app || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "dst" || s.includes("starve")) return "dst";
  if (
    s.includes("minecraft") ||
    s.includes("paper") ||
    s.includes("purpur") ||
    s.includes("fabric") ||
    s.includes("forge")
  ) {
    return "minecraft";
  }
  if (s.includes("tmod")) return "tmodloader";
  if (s.includes("terraria")) return "terraria";
  if (s.includes("palworld")) return "palworld";
  return s;
}

function sourceLabel(save: SaveArchiveItem): string {
  const src = (save.sourceName || "").trim();
  const titleLower = (save.displayName || "").toLowerCase();
  const showSrc = Boolean(src) && !titleLower.includes(src.toLowerCase());
  switch (save.sourceKind) {
    case "DesktopRoom":
      return showSrc ? trfWeb("桌面端 {src}", { src }) : trWeb("桌面端");
    case "CloudInstance":
      return showSrc ? trfWeb("云服务器 {src}", { src }) : trWeb("云服务器");
    default:
      return trWeb("手动上传");
  }
}

function stripArchiveExt(fileName: string): string {
  return fileName.replace(/\.(tar\.gz|tgz|zip)$/i, "").trim() || fileName;
}

function uploadToPresignedPut(url: string, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(trfWeb("对象存储上传失败 (HTTP {status})", { status: xhr.status })));
      }
    };
    xhr.onerror = () => reject(new Error(trWeb("上传网络中断，请稍后重试")));
    xhr.send(file);
  });
}

export default function SavesPage() {
  const { t, tf } = useWebI18n();
  const router = useRouter();
  const { tenant, apps, instances, apiFetch, toast, reloadInstances, canManageTenant } = useConsole();
  const savesBase = `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/saves`;

  const [saves, setSaves] = useState<SaveArchiveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [appFilter, setAppFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    const syncFromUrl = () => {
      setSourceFilter(parseSourceUrlParam(readUrlParam("source")));
      setAppFilter(readUrlParam("app") || "");
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);

  const changeSourceFilter = (next: SourceFilter) => {
    setSourceFilter(next);
    patchUrlParams({ source: next === "all" ? null : SOURCE_TO_URL[next] });
  };

  const changeAppFilter = (next: string) => {
    setAppFilter(next);
    patchUrlParams({ app: next || null });
  };

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [detailTarget, setDetailTarget] = useState<SaveArchiveItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SaveArchiveItem | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<SaveArchiveItem | null>(null);
  const [restoreServerName, setRestoreServerName] = useState("");
  const [restoring, setRestoring] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadAppName, setUploadAppName] = useState("");
  const [uploadDisplayName, setUploadDisplayName] = useState("");
  const [uploadNotes, setUploadNotes] = useState("");
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const appDisplayMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of apps) {
      if (a.metadata.name) {
        m.set(a.metadata.name, a.displayName || a.metadata.name);
      }
    }
    return m;
  }, [apps]);

  const resolveAppLabel = useCallback(
    (appName: string, fallback?: string) => {
      if (fallback && fallback.trim()) return fallback.trim();
      return appDisplayMap.get(appName) || appName || t("未知游戏");
    },
    [appDisplayMap, t],
  );

  const loadSaves = useCallback(
    async (silent = false) => {
      if (!tenant) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await apiFetch(savesBase);
        if (!res.ok) throw new Error(await errorMessage(res, t("加载云存档失败")));
        const data = (await res.json()) as { items?: SaveArchiveItem[] };
        setSaves((data.items || []).filter((s) => s.phase === "Ready"));
      } catch (err) {
        toast("error", err instanceof Error ? err.message : t("加载云存档失败"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [tenant, apiFetch, savesBase, toast, t],
  );

  useEffect(() => {
    void loadSaves(false);
  }, [loadSaves]);

  const gameOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of saves) {
      if (s.appName && !seen.has(s.appName)) {
        seen.set(s.appName, resolveAppLabel(s.appName, s.appDisplayName));
      }
    }
    return Array.from(seen.entries());
  }, [saves, resolveAppLabel]);

  const filteredSaves = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return saves.filter((s) => {
      if (sourceFilter !== "all" && s.sourceKind !== sourceFilter) return false;
      if (appFilter && s.appName !== appFilter) return false;
      if (!q) return true;
      const hay = [s.displayName, s.fileName, s.sourceName, s.appName, s.appDisplayName, s.notes]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [saves, sourceFilter, appFilter, searchQuery]);

  const totalBytes = useMemo(() => saves.reduce((sum, s) => sum + (s.sizeBytes || 0), 0), [saves]);

  const matchingServersForRestore = useMemo<InstanceItem[]>(() => {
    if (!restoreTarget) return [];
    const targetFamily = normalizeAppFamily(restoreTarget.appName);
    return instances.filter((inst) => {
      const instApp = inst.metadata.labels?.["gamepanel.io/app"] || "";
      if (!targetFamily || !instApp) return true;
      return normalizeAppFamily(instApp) === targetFamily;
    });
  }, [instances, restoreTarget]);

  function openUploadModal() {
    setUploadFile(null);
    setUploadDisplayName("");
    setUploadNotes("");
    setUploadPct(null);
    setUploadAppName(apps[0]?.metadata.name || "");
    setUploadOpen(true);
  }

  function applyUploadFile(file: File | null) {
    setUploadFile(file);
    if (file && !uploadDisplayName.trim()) {
      const pretty = formatSaveArchiveDisplayName(stripArchiveExt(file.name));
      setUploadDisplayName(pretty.slice(0, 80));
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0] || null;
    if (file) applyUploadFile(file);
  }

  async function handleUploadSubmit(e: FormEvent) {
    e.preventDefault();
    if (!uploadFile) {
      toast("error", t("请选择 .tar.gz 或 .zip 存档压缩包"));
      return;
    }
    if (!uploadAppName.trim()) {
      toast("error", t("请选择存档所属游戏"));
      return;
    }
    setUploading(true);
    setUploadPct(0);
    let createdName = "";
    try {
      const createRes = await apiFetch(savesBase, {
        method: "POST",
        body: JSON.stringify({
          displayName: uploadDisplayName.trim() || stripArchiveExt(uploadFile.name),
          appName: uploadAppName.trim(),
          appDisplayName: resolveAppLabel(uploadAppName.trim()),
          sourceKind: "Upload",
          fileName: uploadFile.name,
          sizeBytes: uploadFile.size,
          notes: uploadNotes.trim() || undefined,
        }),
      });
      if (!createRes.ok) throw new Error(await errorMessage(createRes, t("申请上传凭证失败")));
      const created = (await createRes.json()) as SaveArchiveItem;
      createdName = created.metadata.name;
      if (!created.uploadURL) throw new Error(t("服务端未返回上传链接"));

      const putUrl = toSameOriginDirectURL(created.uploadURL).toString();
      await uploadToPresignedPut(putUrl, uploadFile, setUploadPct);

      const completeRes = await apiFetch(`${savesBase}/${encodeURIComponent(createdName)}/complete`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (!completeRes.ok) throw new Error(await errorMessage(completeRes, t("确认云存档完成失败")));

      toast("success", tf("已上传云存档「{displayName}」", { displayName: created.displayName }));
      setUploadOpen(false);
      await loadSaves(true);
    } catch (err) {
      if (createdName) {
        void apiFetch(`${savesBase}/${encodeURIComponent(createdName)}`, { method: "DELETE" });
      }
      toast("error", err instanceof Error ? err.message : t("上传云存档失败"));
    } finally {
      setUploading(false);
      setUploadPct(null);
    }
  }

  async function handleDownload(save: SaveArchiveItem) {
    const key = `dl:${save.metadata.name}`;
    setBusyKey(key);
    try {
      const res = await apiFetch(`${savesBase}/${encodeURIComponent(save.metadata.name)}/download`);
      if (!res.ok) throw new Error(await errorMessage(res, t("获取下载链接失败")));
      const data = (await res.json()) as SaveArchiveItem;
      if (!data.downloadURL) throw new Error(t("服务端未返回下载链接"));
      const url = toSameOriginDirectURL(data.downloadURL).toString();
      const a = document.createElement("a");
      a.href = url;
      a.download = save.fileName || `${save.metadata.name}.tar.gz`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("success", tf("正在下载「{displayName}」", { displayName: save.displayName }));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("下载失败"));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteConfirmed() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setBusyKey(`del:${target.metadata.name}`);
    try {
      const res = await apiFetch(`${savesBase}/${encodeURIComponent(target.metadata.name)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("删除云存档失败")));
      toast("success", tf("已删除云存档「{displayName}」", { displayName: target.displayName }));
      setDeleteTarget(null);
      await loadSaves(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("删除云存档失败"));
    } finally {
      setBusyKey(null);
    }
  }

  function buildNewServerFromSaveHref(save: SaveArchiveItem): string {
    const family = normalizeAppFamily(save.appName);
    const matchedApp =
      apps.find((a) => a.metadata.name === save.appName) ||
      apps.find((a) => family && normalizeAppFamily(a.metadata.name) === family);
    const params = new URLSearchParams();
    if (matchedApp?.metadata.name || save.appName) {
      params.set("game", matchedApp?.metadata.name || save.appName);
    }
    params.set("fromSave", save.metadata.name);
    if (save.displayName) {
      params.set("fromSaveName", save.displayName);
    }
    return `/console/t/${encodeURIComponent(tenant)}/new?${params.toString()}`;
  }

  function openRestoreModal(save: SaveArchiveItem) {
    const family = normalizeAppFamily(save.appName);
    const firstMatch = instances.find((inst) => {
      const instApp = inst.metadata.labels?.["gamepanel.io/app"] || "";
      return !family || !instApp || normalizeAppFamily(instApp) === family;
    });
    setRestoreServerName(firstMatch?.metadata.name || "");
    setRestoreTarget(save);
  }

  async function handleRestoreSubmit(e: FormEvent) {
    e.preventDefault();
    if (!restoreTarget || !restoreServerName) return;
    setRestoring(true);
    try {
      const res = await apiFetch(`${instancePath(tenant, restoreServerName)}/files`, {
        method: "POST",
        body: JSON.stringify({
          action: "restore_save",
          saveArchiveName: restoreTarget.metadata.name,
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("恢复到服务器失败")));
      toast("success", tf("已开始将「{displayName}」恢复到服务器 {restoreServerName}", { displayName: restoreTarget.displayName, restoreServerName }));
      setRestoreTarget(null);
      void reloadInstances();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("恢复到服务器失败"));
    } finally {
      setRestoring(false);
    }
  }

  const handleSaveInspected = useCallback((updated: SaveArchiveItem) => {
    setSaves((prev) =>
      prev.map((item) =>
        item.metadata.name === updated.metadata.name
          ? { ...item, summary: updated.summary || item.summary }
          : item,
      ),
    );
  }, []);

  const headerDescription = (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
      <span>
        {t("存档")} <strong className="font-semibold text-[#14161F]">{saves.length}</strong> {t("份")}
      </span>
      <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
      <span>
        {t("已用")} <strong className="font-semibold text-[#14161F]">{formatBytes(totalBytes)}</strong>
      </span>
    </span>
  );

  return (
    <div>
      <PageHeader
        title={t("云存档")}
        description={headerDescription}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              loading={refreshing}
              icon={<RefreshCw className="h-4 w-4" />}
              aria-label={t("刷新")}
              onClick={() => void loadSaves(true)}
            >
              <span className="hidden sm:inline">{t("刷新")}</span>
            </Button>
            <Button variant="primary" onClick={openUploadModal}>
              <Upload className="h-4 w-4" />
              {t("上传存档")}
            </Button>
          </div>
        }
      />

      <search aria-label={t("云存档筛选")} className="mb-5 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="order-2 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-1">
          <Segmented
            label={t("按来源筛选")}
            value={sourceFilter}
            onChange={changeSourceFilter}
            items={[
              { value: "all", label: t("全部") },
              { value: "DesktopRoom", label: t("桌面端") },
              { value: "CloudInstance", label: t("云服务器") },
              { value: "Upload", label: t("手动上传") },
            ]}
          />
        </div>

        <div className="order-1 flex w-full items-center gap-2 sm:order-2 sm:w-auto sm:flex-wrap sm:gap-2.5">
          {gameOptions.length > 0 && (
            <div className="w-[116px] shrink-0 sm:w-40">
              <Select
                aria-label={t("按游戏筛选")}
                value={appFilter}
                onChange={(e) => changeAppFilter(e.target.value)}
              >
                <option value="">{t("全部游戏")}</option>
                {gameOptions.map(([slug, label]) => (
                  <option key={slug} value={slug}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("搜索存档名称或来源...")}
              aria-label={t("搜索云存档")}
              className="pl-10"
            />
          </div>
        </div>
      </search>

      <Card className="flex flex-col overflow-hidden sm:min-h-[460px]">

        {loading ? (
          <div className="divide-y divide-[#EEF0F7]">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="space-y-2">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3.5 w-64" />
                </div>
                <Skeleton className="h-8 w-20" />
              </div>
            ))}
          </div>
        ) : filteredSaves.length === 0 ? (
          <div className="flex flex-1 items-center justify-center sm:min-h-[380px]">
            <EmptyState
              title={saves.length === 0 ? t("还没有云存档") : t("没有匹配的云存档")}
              body={
                saves.length === 0
                  ? t("在桌面端房间备份菜单点击「同步到云存档」、在云服务器备份菜单点击「存入云存档」，或直接上传本地压缩包。")
                  : t("尝试清除搜索词或切换筛选条件。")
              }
              action={
                saves.length === 0 ? (
                  <Button variant="primary" onClick={openUploadModal}>
                    <Upload className="h-4 w-4" />
                    {t("上传首份存档")}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className="gp-content-in divide-y divide-[#EEF0F7]">
            {filteredSaves.map((save) => {
              const isBusy = busyKey === `dl:${save.metadata.name}` || busyKey === `del:${save.metadata.name}`;
              const cleanTitle = formatSaveArchiveDisplayName(save.displayName, save.sourceName);
              const appLabel = resolveAppLabel(save.appName, save.appDisplayName);
              const meta = [
                appLabel,
                sourceLabel(save),
                formatBytes(save.sizeBytes),
                save.summary?.modCount ? tf("{modCount} 个模组", { modCount: save.summary.modCount }) : "",
                relativeTime(save.completedAt || save.metadata.creationTimestamp),
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <li
                  key={save.metadata.name}
                  className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-[#FAFBFD] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setDetailTarget(save)}
                      title={cleanTitle}
                      className="block max-w-full truncate rounded text-left text-[14px] font-medium text-[#14161F] transition-colors hover:text-[var(--gp-accent)]"
                    >
                      {cleanTitle}
                    </button>
                    <div className="mt-1 text-xs leading-relaxed tabular-nums text-[#8A90A6] sm:truncate" title={meta}>
                      {meta}
                    </div>
                  </div>

                  <div className="flex w-full shrink-0 items-center justify-end gap-2 sm:w-auto">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isBusy}
                      onClick={() => openRestoreModal(save)}
                    >
                      {t("恢复到服务器")}
                    </Button>
                    <MoreMenu
                      label={tf("更多操作 ({cleanTitle})", { cleanTitle })}
                      className="h-8 w-8 bg-transparent"
                      items={[
                        ...(canManageTenant
                          ? [
                              {
                                label: t("以此存档新建服务器"),
                                icon: <Plus className="h-4 w-4" />,
                                disabled: isBusy,
                                onSelect: () => router.push(buildNewServerFromSaveHref(save)),
                              },
                            ]
                          : []),
                        {
                          label: t("下载存档"),
                          icon: <Download className="h-4 w-4" />,
                          disabled: isBusy,
                          onSelect: () => void handleDownload(save),
                        },
                        {
                          label: t("删除存档"),
                          icon: <Trash2 className="h-4 w-4" />,
                          danger: true,
                          disabled: isBusy,
                          onSelect: () => setDeleteTarget(save),
                        },
                      ]}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Upload Save Archive Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => {
          if (!uploading) setUploadOpen(false);
        }}
        title={t("上传云存档")}
        footer={
          <>
            <Button variant="ghost" disabled={uploading} onClick={() => setUploadOpen(false)}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              loading={uploading}
              disabled={!uploadFile || !uploadAppName.trim() || uploading}
              onClick={(e) => void handleUploadSubmit(e as unknown as FormEvent)}
            >
              {t("开始上传")}
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleUploadSubmit(e)} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed px-5 py-7 text-center transition-colors ${
              dragActive
                ? "border-[#2B3AE8] bg-[#EEF1FF]/50"
                : "border-[#D5D9EA] bg-[#F7F8FC] hover:border-[#B8C0E6]"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".tar.gz,.tgz,.zip"
              className="hidden"
              onChange={(e) => applyUploadFile(e.target.files?.[0] || null)}
            />
            <Upload className="h-5 w-5 shrink-0 text-[#5B6075]" />
            <div
              className="mt-2 w-full max-w-full truncate text-sm font-medium text-[#14161F]"
              title={uploadFile ? uploadFile.name : undefined}
            >
              {uploadFile ? uploadFile.name : t("点击或拖入存档压缩包")}
            </div>
            <div className="mt-1 text-xs text-[#8A90A6]">
              {uploadFile ? formatBytes(uploadFile.size) : t("支持 .tar.gz、.tgz、.zip 格式（最大 2 GiB）")}
            </div>
          </div>

          <Field label={t("所属游戏")}>
            <Select
              value={uploadAppName}
              onChange={(e) => setUploadAppName(e.target.value)}
              disabled={uploading}
            >
              <option value="">{t("请选择游戏")}</option>
              {apps.map((a) => (
                <option key={a.metadata.name} value={a.metadata.name}>
                  {a.displayName || a.metadata.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field label={t("存档名称")}>
            <Input
              value={uploadDisplayName}
              onChange={(e) => setUploadDisplayName(e.target.value)}
              maxLength={80}
              placeholder={t("例如：周末联机存档 · 冬季第 25 天")}
              disabled={uploading}
            />
          </Field>

          <Field label={t("备注（可选）")}>
            <Input
              value={uploadNotes}
              onChange={(e) => setUploadNotes(e.target.value)}
              placeholder={t("记录存档进度或模组说明")}
              disabled={uploading}
            />
          </Field>

          {uploading && uploadPct !== null && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#5B6075]">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2B3AE8]" />
                  {uploadPct < 100 ? t("正在上传到对象存储...") : t("正在校验并结算配额...")}
                </span>
                <span className="tabular-nums font-medium">{uploadPct}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-[#EEF0F7]">
                <div
                  className="h-full rounded-full bg-[#2B3AE8] transition-all"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            </div>
          )}
        </form>
      </Modal>

      {/* Restore Save Archive to Cloud Server Modal */}
      <Modal
        open={Boolean(restoreTarget)}
        onClose={() => {
          if (!restoring) setRestoreTarget(null);
        }}
        title={
          restoreTarget
            ? tf("恢复「{v0}」到服务器", { v0: formatSaveArchiveDisplayName(restoreTarget.displayName, restoreTarget.sourceName) })
            : t("恢复到服务器")
        }
        footer={
          <>
            <Button variant="ghost" disabled={restoring} onClick={() => setRestoreTarget(null)}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              loading={restoring}
              disabled={!restoreServerName || restoring}
              onClick={(e) => void handleRestoreSubmit(e as unknown as FormEvent)}
            >
              {t("确认恢复")}
            </Button>
          </>
        }
      >
        {matchingServersForRestore.length === 0 ? (
          <div className="space-y-3 py-2 text-sm text-[#5B6075]">
            <p>
              {t("当前工作区下还没有「")}{restoreTarget ? resolveAppLabel(restoreTarget.appName, restoreTarget.appDisplayName) : ""}{t("」类型的云服务器。")}
            </p>
            <Link
              href={
                restoreTarget
                  ? buildNewServerFromSaveHref(restoreTarget)
                  : `/console/t/${encodeURIComponent(tenant)}/new`
              }
              className="inline-flex text-sm font-medium text-[#2B3AE8] hover:underline"
            >
              {t("以此存档新建服务器 →")}
            </Link>
          </div>
        ) : (
          <form onSubmit={(e) => void handleRestoreSubmit(e)} className="space-y-4">
            <Field label={t("目标云服务器")}>
              <Select
                value={restoreServerName}
                onChange={(e) => setRestoreServerName(e.target.value)}
                disabled={restoring}
              >
                {matchingServersForRestore.map((inst) => (
                  <option key={inst.metadata.name} value={inst.metadata.name}>
                    {inst.metadata.name} ({phaseLabel(phaseOf(inst))})
                  </option>
                ))}
              </Select>
            </Field>
            <p className="text-xs leading-relaxed text-[#5B6075]">
              {t("恢复操作会将该云存档覆盖写入所选服务器的工作目录，建议先在目标服务器创建一份备份。")}
              {restoreServerName && (
                <>
                  {" "}
                  <Link
                    href={tenantServerRoute(tenant, restoreServerName, "tab=backups")}
                    className="font-medium text-[#2B3AE8] hover:underline"
                  >
                    {t("查看目标服务器备份")}
                  </Link>
                </>
              )}
            </p>
          </form>
        )}
      </Modal>

      <SaveDetailModal
        save={detailTarget}
        appLabel={detailTarget ? resolveAppLabel(detailTarget.appName, detailTarget.appDisplayName) : ""}
        sourceText={detailTarget ? sourceLabel(detailTarget) : ""}
        onClose={() => setDetailTarget(null)}
        onDownload={(s) => void handleDownload(s)}
        onRestore={(s) => openRestoreModal(s)}
        onUpdated={handleSaveInspected}
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={
          deleteTarget
            ? tf("删除云存档「{v0}」？", { v0: formatSaveArchiveDisplayName(deleteTarget.displayName, deleteTarget.sourceName) })
            : t("删除云存档？")
        }
        body={t("将永久删除该云端存档文件并释放对应备份空间配额，删除后无法恢复。")}
        confirmLabel={t("确认删除")}
        danger
        loading={Boolean(deleteTarget && busyKey === `del:${deleteTarget.metadata.name}`)}
        onConfirm={() => void handleDeleteConfirmed()}
      />
    </div>
  );
}
