"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowUpCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Link2,
  Loader2,
  Download,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Undo2,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { LogIcon, ModIcon } from "../icons";
import { AddonConfigModal } from "./AddonConfigModal";
import { useConsole } from "../../../console/ConsoleProvider";
import { formatBytes, phaseOf, relativeTime } from "../../../console/lib/format";
import { errorMessage } from "../../../console/lib/session";
import { patchUrlParams, readUrlParam } from "../../../console/lib/urlState";
import { subscribeResourceWatch } from "../../../console/lib/ws";
import type {
  AppAddonBinding,
  AppItem,
  InstanceAddon,
  InstanceItem,
  RegistryArtifact,
  RegistryPackage,
} from "../../../console/lib/types";

interface ListResponse<T> {
  metadata?: {
    totalCount?: number;
  };
  items?: T[];
}
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Modal,
  Mono,
  MoreMenu,
  Segmented,
  Select,
  Skeleton,
  Switch,
  focusRing,
  type MenuItem,
} from "../ui";
import { ArtifactLogModal } from "../admin/ArtifactLogModal";
import { DownloadProxyModal } from "../admin/DownloadProxyModal";
import { AddonRichDescription } from "./AddonMarkdown";
import { instancePath, useServerActions, useServerFiles } from "./api";
import {
  addonBindingMeta,
  allAddonBindings,
  INSTANCE_APP_VERSION_ANNOTATION,
  INSTANCE_RESTART_REQUESTED_AT_ANNOTATION,
} from "./shared";
import { getWebLocale, useWebI18n, trWeb, trfWeb } from "@/app/lib/i18n";

type SortMode = "downloads" | "trend" | "toprated" | "newest" | "updated";

function parseEnvMap(raw: unknown): Record<string, string> {
  if (Array.isArray(raw)) {
    return Object.fromEntries(
      (raw as Array<{ name: string; value: string }>).map((e) => [e.name, e.value]),
    );
  }
  return { ...((raw as Record<string, string>) || {}) };
}

function normalizePackageId(raw: string, isSteam: boolean): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (isSteam && /^workshop-\d+$/i.test(trimmed)) {
    return trimmed.replace(/^workshop-/i, "");
  }
  return trimmed;
}

function looksLikeResolveInput(input: string, isSteam: boolean): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.includes("steamcommunity.com/") ||
    trimmed.includes("modrinth.com/") ||
    trimmed.includes("thunderstore.io/") ||
    trimmed.includes("umod.org/") ||
    trimmed.includes("ficsit.app/") ||
    trimmed.includes("mod.io/") ||
    trimmed.includes("mods.factorio.com/") ||
    trimmed.includes("mods.vintagestory.at/") ||
    trimmed.includes("github.com/") ||
    /^workshop-\d+$/i.test(trimmed)
  ) {
    return true;
  }
  if (isSteam && /^\d{6,}(?:\s*[,;\s]\s*\d{6,})*$/.test(trimmed)) {
    return true;
  }
  return false;
}

function formatCompactCount(n?: number): string {
  if (n === undefined || n === null || n <= 0) return "-";
  if (n >= 100_000_000) return trfWeb("{toFixed} 亿", { toFixed: (n / 100_000_000).toFixed(1) });
  if (n >= 10_000) return trfWeb("{toFixed} 万", { toFixed: (n / 10_000).toFixed(1) });
  return n.toLocaleString(getWebLocale() === "en" ? "en-US" : "zh-CN");
}

function formatAddonVersion(version: string | undefined): string {
  const v = (version || "").trim();
  if (!v || v === "1" || v.toLowerCase() === "latest") {
    return trWeb("默认版本");
  }
  if (/^\d{9,11}$/.test(v)) {
    const sec = Number(v);
    if (Number.isFinite(sec) && sec > 946684800) {
      const d = new Date(sec * 1000);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  return v;
}

function canonicalAddonConfig(cfg?: Record<string, string>): string {
  if (!cfg) return "";
  const entries = Object.entries(cfg).sort(([a], [b]) => a.localeCompare(b));
  return entries.length > 0 ? JSON.stringify(entries) : "";
}

function serializeAddons(list: InstanceAddon[]): string {
  return JSON.stringify(
    list.map((a) => [
      a.repository,
      a.package,
      a.version,
      a.installMode || "",
      a.targetDir || "",
      a.disabled ? "1" : "0",
      canonicalAddonConfig(a.config),
    ]),
  );
}

function distinctSummary(title: string | undefined, summary: string | undefined): string {
  const cleanSummary = (summary || "").trim();
  if (!cleanSummary) return "";
  const cleanTitle = (title || "").trim();
  if (cleanTitle && cleanSummary.toLowerCase() === cleanTitle.toLowerCase()) {
    return "";
  }
  return cleanSummary;
}

function AddonThumb({
  src,
  title,
  size = "h-11 w-11",
  inModal = false,
}: {
  src?: string;
  title: string;
  size?: string;
  inModal?: boolean;
}) {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [src]);

  if (!src || broken) {
    return (
      <div
        className={`flex ${size} shrink-0 items-center justify-center rounded-xl border border-[#E3E6F2] bg-[#F5F7FD] text-[#5B6075]`}
        aria-hidden
      >
        <ModIcon className="h-5 w-5" />
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={title}
      loading="lazy"
      {...(inModal ? { fetchPriority: "low" as const } : {})}
      onError={() => setBroken(true)}
      className={`${size} shrink-0 rounded-xl border border-[#E3E6F2] bg-[#F5F7FD] object-cover`}
    />
  );
}

function GalleryPreviewImage({ src, alt }: { src: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [src]);
  if (broken) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      fetchPriority="low"
      onError={() => setBroken(true)}
      className="h-36 w-60 shrink-0 rounded-xl border border-[#E3E6F2] bg-[#F5F7FD] object-cover"
    />
  );
}

function AddonDetailBody({
  item,
  loading,
  noun,
  idLabel,
  hideTitle = false,
  installedIds,
  pinnedVersion,
  versionOptions,
  compatibilityWarning,
  onSelectVersion,
}: {
  item: RegistryPackage | null;
  loading: boolean;
  noun: string;
  idLabel: string;
  hideTitle?: boolean;
  installedIds?: ReadonlySet<string>;
  pinnedVersion?: string;
  versionOptions?: Array<{ value: string; label: string }>;
  compatibilityWarning?: string;
  onSelectVersion?: (nextVersion: string) => void;
}) {
  const { t, tf } = useWebI18n();
  if (loading && !item) {
    return (
      <div className="flex min-h-full items-center justify-center py-14 text-sm text-[#5B6075]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        {t("正在加载")}{noun}{t("详情…")}
      </div>
    );
  }
  if (!item) {
    return (
      <div className="flex min-h-full items-center justify-center py-10 text-center text-sm text-[#5B6075]">
        {t("暂无法获取该")}{noun}{t("的详情。")}
      </div>
    );
  }

  const gallery = (item.galleryUrls || []).filter((u) => u && u !== item.iconUrl);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <AddonThumb src={item.iconUrl} title={item.title} size="h-14 w-14" inModal />
        <div className="min-w-0 flex-1 space-y-1.5">
          {!hideTitle && <h3 className="text-base font-semibold text-[#14161F]">{item.title}</h3>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5B6075]">
            {item.author && <span>{t("作者：")}{item.author}</span>}
            <span>
              {idLabel}：<Mono className="text-[#14161F]">{item.package}</Mono>
            </span>
          </div>
          {item.tags && item.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {item.tags.slice(0, 6).map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-[#F1F3FB] px-2 py-0.5 text-[11px] text-[#3D4258]"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {compatibilityWarning && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-[#FDE6B6] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" aria-hidden />
          <span>{compatibilityWarning}</span>
        </div>
      )}

      {pinnedVersion && versionOptions && versionOptions.length > 0 && onSelectVersion && (
        <div className="flex flex-col gap-2 rounded-2xl bg-[#F7F8FC] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs font-medium text-[#14161F]">{t("当前版本")}</span>
          {versionOptions.length > 1 ? (
            <div className="w-full sm:w-72">
              <Select
                aria-label={t("选择当前版本")}
                value={pinnedVersion}
                onChange={(e) => onSelectVersion(e.target.value)}
              >
                {versionOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <span className="truncate font-mono text-xs font-medium text-[#3D4258]">
              {versionOptions[0].label}
            </span>
          )}
        </div>
      )}

      {gallery.length > 0 && (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {gallery.slice(0, 5).map((imgUrl, idx) => (
            <GalleryPreviewImage
              key={imgUrl}
              src={imgUrl}
              alt={tf("{title} 预览图 {v1}", { title: item.title, v1: idx + 1 })}
            />
          ))}
        </div>
      )}

      {(item.modIds?.length || item.mapFolders?.length) && (
        <dl className="grid grid-cols-1 gap-2 rounded-2xl bg-[#F7F8FC] px-4 py-3 text-xs sm:grid-cols-2">
          {item.modIds && item.modIds.length > 0 && (
            <div>
              <dt className="text-[#8A90A6]">{t("模组标识")}</dt>
              <dd className="mt-0.5 font-mono text-[#14161F]">{item.modIds.join("; ")}</dd>
            </div>
          )}
          {item.mapFolders && item.mapFolders.length > 0 && (
            <div>
              <dt className="text-[#8A90A6]">{t("地图目录")}</dt>
              <dd className="mt-0.5 font-mono text-[#14161F]">{item.mapFolders.join("; ")}</dd>
            </div>
          )}
        </dl>
      )}

      {item.dependencies && item.dependencies.length > 0 && (
        <div className="rounded-2xl bg-[#F7F8FC] px-4 py-3 text-xs">
          <div className="font-medium text-[#3D4258]">{t("所需前置")}{noun}</div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {item.dependencies.map((dep) => {
              const isInstalled = installedIds?.has(dep.package);
              return (
                <span
                  key={dep.package}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E3E6F2] bg-white px-2.5 py-1 text-[#14161F]"
                >
                  <span>{dep.title || dep.package}</span>
                  {isInstalled && <span className="font-medium text-[#1F7A45]">{t("✓ 已安装")}</span>}
                </span>
              );
            })}
          </div>
        </div>
      )}

      <AddonRichDescription content={item.description || item.summary || ""} />
    </div>
  );
}

export function AddonsTab({
  inst,
  app,
  running,
}: {
  inst: InstanceItem;
  app: AppItem;
  running: boolean;
}) {
  const { t, tf } = useWebI18n();
  const { apiFetch, tenant, toast, token, isAdmin } = useConsole();
  const { busy, updateSpec, setState } = useServerActions();
  const serverFiles = useServerFiles(inst.metadata.name);
  const isUpdating = busy[inst.metadata.name] === "update";
  const [archiveWorldOpen, setArchiveWorldOpen] = useState(false);
  const [archivingWorld, setArchivingWorld] = useState(false);

  const bindings = useMemo(() => allAddonBindings(app.addonBinding), [app.addonBinding]);
  const [activeRepo, setActiveRepo] = useState("");
  useEffect(() => {
    const syncFromUrl = () => {
      const urlRepo = readUrlParam("repo");
      if (urlRepo && bindings.some((b) => b.repository === urlRepo)) {
        setActiveRepo(urlRepo);
      } else {
        setActiveRepo("");
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, [bindings]);
  const binding: AppAddonBinding | undefined = useMemo(
    () => bindings.find((b) => b.repository === activeRepo) || bindings[0],
    [bindings, activeRepo],
  );
  const repoName = binding?.repository || "";
  const { isSteam, noun, idLabel, marketLabel, browseActionLabel } = addonBindingMeta(binding);

  const instanceEnvMap = useMemo(() => parseEnvMap(inst.spec.env), [inst.spec.env]);
  const appVersion =
    inst.spec.serverArtifact?.version ||
    inst.metadata.annotations?.[INSTANCE_APP_VERSION_ANNOTATION] ||
    instanceEnvMap.VERSION ||
    app.recommendedVersion ||
    app.versions?.[0] ||
    "";
  const displayVersion =
    appVersion && appVersion.toLowerCase() !== "latest" ? appVersion : "";

  const isTmodApp = binding?.installMode === "tmod_latest";

  async function handleArchiveWorldsAndRecreate() {
    setArchivingWorld(true);
    try {
      let entries: Array<{ name: string; isDir?: boolean }> = [];
      try {
        entries = await serverFiles.list("Worlds");
      } catch {
        entries = [];
      }
      const worldFiles = entries.filter(
        (e) => !e.isDir && /\.t?wld(\.bak\d?)?$/i.test(e.name),
      );
      if (worldFiles.length === 0) {
        toast("info", t("当前 Worlds/ 目录暂无已有世界文件，启动服务器即可按当前模组生成新世界"));
        setArchiveWorldOpen(false);
        return;
      }
      if (running || inst.spec.state === "Running") {
        const stoppedOk = await setState(inst, "Stopped");
        if (!stoppedOk) return;
        for (let i = 0; i < 15; i += 1) {
          await new Promise((r) => setTimeout(r, 1000));
          const res = await apiFetch(instancePath(tenant, inst.metadata.name));
          if (res.ok) {
            const cur = (await res.json()) as InstanceItem;
            if (phaseOf(cur) === "Stopped") break;
          }
        }
      }
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const archiveDir = `Worlds/archive-${stamp}`;
      await serverFiles.mkdir(archiveDir);
      for (const f of worldFiles) {
        await serverFiles.rename(`Worlds/${f.name}`, `${archiveDir}/${f.name}`);
      }
      setArchiveWorldOpen(false);
      await setState(inst, "Running");
      toast(
        "success",
        tf("已安全归档 {length} 个旧世界文件至 {archiveDir}/，正在按当前模组重新生成世界", { length: worldFiles.length, archiveDir }),
      );
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("归档旧世界失败，请先手动停止服务器后重试"));
    } finally {
      setArchivingWorld(false);
    }
  }

  const savedAddons = useMemo<InstanceAddon[]>(
    () => (inst.spec.addons ? inst.spec.addons.map((a) => ({ ...a })) : []),
    [inst.spec.addons],
  );
  const savedSig = useMemo(() => serializeAddons(savedAddons), [savedAddons]);

  const [stagedAddons, setStagedAddons] = useState<InstanceAddon[]>(savedAddons);
  const lastSyncedSigRef = useRef<string>(`${inst.metadata.name}::${savedSig}`);

  useEffect(() => {
    const nextSig = `${inst.metadata.name}::${savedSig}`;
    if (lastSyncedSigRef.current === nextSig) return;
    lastSyncedSigRef.current = nextSig;
    setStagedAddons(savedAddons);
  }, [inst.metadata.name, savedAddons, savedSig]);

  const activeSavedAddons = useMemo(
    () => savedAddons.filter((a) => !repoName || a.repository === repoName),
    [savedAddons, repoName],
  );

  const activeStagedAddons = useMemo(
    () => stagedAddons.filter((a) => !repoName || a.repository === repoName),
    [stagedAddons, repoName],
  );

  const savedMap = useMemo(() => {
    const m = new Map<string, InstanceAddon>();
    for (const a of activeSavedAddons) {
      m.set(a.package, a);
    }
    return m;
  }, [activeSavedAddons]);

  const stagedMap = useMemo(() => {
    const m = new Map<string, InstanceAddon>();
    for (const a of activeStagedAddons) {
      m.set(a.package, a);
    }
    return m;
  }, [activeStagedAddons]);

  const dirty = useMemo(
    () => serializeAddons(stagedAddons) !== savedSig,
    [stagedAddons, savedSig],
  );

  const changedCount = useMemo(() => {
    const fullSavedMap = new Map(savedAddons.map((a) => [`${a.repository}::${a.package}`, a]));
    const fullStagedMap = new Map(stagedAddons.map((a) => [`${a.repository}::${a.package}`, a]));
    let diff = 0;
    for (const a of stagedAddons) {
      const prev = fullSavedMap.get(`${a.repository}::${a.package}`);
      if (
        !prev ||
        prev.version !== a.version ||
        Boolean(prev.disabled) !== Boolean(a.disabled) ||
        canonicalAddonConfig(prev.config) !== canonicalAddonConfig(a.config)
      ) {
        diff++;
      }
    }
    for (const a of savedAddons) {
      if (!fullStagedMap.has(`${a.repository}::${a.package}`)) diff++;
    }
    return Math.max(diff, dirty ? 1 : 0);
  }, [stagedAddons, savedAddons, dirty]);

  const phase = phaseOf(inst);
  const pendingRestart =
    running &&
    ((inst.status?.observedGeneration ?? 0) < (inst.metadata.generation ?? 0) ||
      phase === "Starting" ||
      phase === "Restarting");

  // Hydration cache keyed by package ID
  const [hydratedMap, setHydratedMap] = useState<Record<string, RegistryPackage>>({});
  const [hydrating, setHydrating] = useState(false);
  const hydratedMapRef = useRef<Record<string, RegistryPackage>>({});
  hydratedMapRef.current = hydratedMap;

  // Package IDs whose latestVersion/availableVersions/dependencies were explicitly resolved for the active displayVersion
  const [versionHydratedIds, setVersionHydratedIds] = useState<Set<string>>(() => new Set());
  const versionHydratedIdsRef = useRef<Set<string>>(new Set());
  versionHydratedIdsRef.current = versionHydratedIds;
  const [stagingIds, setStagingIds] = useState<Set<string>>(() => new Set());

  // Artifacts in repository keyed by `${package}@${version}` and grouped by package
  const [repoArtifacts, setRepoArtifacts] = useState<RegistryArtifact[]>([]);
  const [retryingCoord, setRetryingCoord] = useState<string | null>(null);
  const [confirmRetryArt, setConfirmRetryArt] = useState<RegistryArtifact | null>(null);
  const [logArtifactId, setLogArtifactId] = useState<string | null>(null);

  // Installed table filter & inline resolve
  const cardHeadingId = useId();
  const filterInputId = useId();
  const [filterQuery, setFilterQuery] = useState("");
  const [resolvingInput, setResolvingInput] = useState(false);

  // Browse / Import modal state
  const browseHeadingId = useId();
  const browseSearchId = useId();
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseSort, setBrowseSort] = useState<SortMode>("downloads");
  const [browseQuery, setBrowseQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [resolvedMode, setResolvedMode] = useState(false);
  const [browsePage, setBrowsePage] = useState(1);
  const [catalogItems, setCatalogItems] = useState<RegistryPackage[] | null>(null);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogReloadSeq, setCatalogReloadSeq] = useState(0);
  const [proxyModalOpen, setProxyModalOpen] = useState(false);
  const lastCatalogKeyRef = useRef("");

  // Detail & version switch modal state
  const [detailTargetId, setDetailTargetId] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<RegistryPackage | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailArtifacts, setDetailArtifacts] = useState<RegistryArtifact[]>([]);

  const sortOptions: Array<{ value: SortMode; label: string }> = useMemo(
    () =>
      isSteam
        ? [
            { value: "downloads", label: t("最多订阅") },
            { value: "trend", label: t("近期热门") },
            { value: "toprated", label: t("最高评分") },
            { value: "updated", label: t("最近更新") },
          ]
        : [
            { value: "downloads", label: t("最多下载") },
            { value: "trend", label: t("近期热门") },
            { value: "newest", label: t("最新发布") },
            { value: "updated", label: t("最近更新") },
          ],
    [isSteam, t],
  );

  const mergeHydratedPackages = useCallback(
    (items?: RegistryPackage[], versionResolved = false) => {
      if (!items || items.length === 0) return;
      const nextMap = { ...hydratedMapRef.current };
      const nextResolved = new Set(versionHydratedIdsRef.current);
      for (const item of items) {
        const id = normalizePackageId(item.package, isSteam);
        if (!id) continue;
        const existing = nextMap[id];
        if (!versionResolved && existing && nextResolved.has(id)) {
          nextMap[id] = {
            ...item,
            latestVersion: existing.latestVersion,
            availableVersions: existing.availableVersions,
            dependencies: existing.dependencies,
            sizeBytes: existing.sizeBytes || item.sizeBytes,
            description: existing.description || item.description,
          };
        } else {
          nextMap[id] = item;
        }
        if (versionResolved) {
          nextResolved.add(id);
        }
      }
      hydratedMapRef.current = nextMap;
      setHydratedMap(nextMap);
      if (versionResolved) {
        versionHydratedIdsRef.current = nextResolved;
        setVersionHydratedIds(nextResolved);
      }
    },
    [isSteam],
  );

  // Reset version-sensitive metadata when repository or active game version changes
  useEffect(() => {
    hydratedMapRef.current = {};
    versionHydratedIdsRef.current = new Set();
    setHydratedMap({});
    setVersionHydratedIds(new Set());
    setCatalogItems(null);
    setBrowseQuery("");
    setSubmittedQuery("");
    setBrowsePage(1);
    setDetailTargetId(null);
  }, [displayVersion, repoName]);

  // Hydrate installed package metadata via registry packages resolve
  const stagedPackageKey = useMemo(
    () => activeStagedAddons.map((a) => a.package).join(","),
    [activeStagedAddons],
  );

  useEffect(() => {
    if (!repoName || activeStagedAddons.length === 0) return;
    const missing = activeStagedAddons
      .map((a) => a.package)
      .filter((pkg) => pkg && !versionHydratedIdsRef.current.has(pkg));
    if (missing.length === 0) return;

    let cancelled = false;
    setHydrating(true);
    const params = new URLSearchParams({
      repository: repoName,
      resolve: missing.join(","),
    });
    if (displayVersion) params.set("gameVersion", displayVersion);

    void apiFetch(`/apis/registry.gamepanel.io/v1/packages?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as ListResponse<RegistryPackage>;
        if (!cancelled && data.items) {
          mergeHydratedPackages(data.items, true);
        }
      })
      .catch(() => {
        /* fallback to saved addon title/package */
      })
      .finally(() => {
        if (!cancelled) setHydrating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiFetch, displayVersion, mergeHydratedPackages, repoName, activeStagedAddons, stagedPackageKey]);

  // Load artifacts for the bound repository to show sync state & cached sizes
  const loadRepoArtifacts = useCallback(async () => {
    if (!repoName) return;
    try {
      const params = new URLSearchParams({
        fieldSelector: `repository=${repoName}`,
        limit: "200",
      });
      const res = await apiFetch(`/apis/registry.gamepanel.io/v1/artifacts?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as ListResponse<RegistryArtifact>;
      setRepoArtifacts(data.items || []);
    } catch {
      /* ignore background status refresh error */
    }
  }, [apiFetch, repoName]);

  const retryFailedArtifact = useCallback(
    async (art: RegistryArtifact) => {
      setRetryingCoord(art.metadata.name);
      try {
        const res = await apiFetch(
          `/apis/registry.gamepanel.io/v1/artifacts/${encodeURIComponent(art.metadata.name)}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              metadata: {
                annotations: {
                  "registry.gamepanel.io/retry-requested-at": new Date().toISOString(),
                },
              },
            }),
          },
        );
        if (!res.ok) throw new Error(await errorMessage(res, t("重新触发同步失败")));
        toast("success", t("已重新加入同步队列"));
        await loadRepoArtifacts();
      } catch (err) {
        toast("error", err instanceof Error ? err.message : t("重试失败"));
      } finally {
        setRetryingCoord(null);
      }
    },
    [apiFetch, loadRepoArtifacts, toast, t],
  );

  useEffect(() => {
    if (!repoName || activeStagedAddons.length === 0) return;
    void loadRepoArtifacts();
  }, [loadRepoArtifacts, repoName, activeStagedAddons.length, savedSig]);

  const artifactMap = useMemo(() => {
    const m = new Map<string, RegistryArtifact>();
    for (const art of repoArtifacts) {
      m.set(`${art.spec.package}@${art.spec.version}`, art);
    }
    return m;
  }, [repoArtifacts]);

  useEffect(() => {
    if (!repoName) return;
    const unsub = subscribeResourceWatch<RegistryArtifact>({
      path: "/apis/registry.gamepanel.io/v1/artifacts",
      token,
      onReconnect: loadRepoArtifacts,
      onEvent: (ev) => {
        const obj = ev.object;
        if (!obj?.metadata?.name || obj.spec?.repository !== repoName) return;
        setRepoArtifacts((prev) => {
          if (ev.type === "DELETED") {
            return prev.filter((item) => item.metadata.name !== obj.metadata.name);
          }
          const idx = prev.findIndex((item) => item.metadata.name === obj.metadata.name);
          if (idx >= 0) {
            const next = prev.slice();
            next[idx] = obj;
            return next;
          }
          return [...prev, obj];
        });
      },
    });
    return () => unsub();
  }, [loadRepoArtifacts, repoName, token]);

  const [configTargetPkg, setConfigTargetPkg] = useState<string | null>(null);

  const logArtifact = useMemo(
    () => (logArtifactId ? (repoArtifacts.find((a) => a.metadata.name === logArtifactId) ?? null) : null),
    [logArtifactId, repoArtifacts],
  );

  // Browse modal catalog loader (supports keyword search AND direct URL / collection resolve)
  useEffect(() => {
    if (!browseOpen || !repoName) return;
    const controller = new AbortController();
    const fetchKey = `${repoName}|${browseSort}|${browsePage}|${submittedQuery}|${displayVersion || ""}`;
    if (lastCatalogKeyRef.current !== fetchKey) {
      lastCatalogKeyRef.current = fetchKey;
      setCatalogError(null);
    }
    setCatalogLoading(true);

    const isResolve = looksLikeResolveInput(submittedQuery, isSteam);
    setResolvedMode(isResolve);

    const limit = 16;
    const params = new URLSearchParams({ repository: repoName });
    if (displayVersion) params.set("gameVersion", displayVersion);

    if (isResolve) {
      params.set("resolve", submittedQuery.trim());
    } else {
      params.set("sort", browseSort);
      params.set("limit", String(limit));
      params.set("offset", String((browsePage - 1) * limit));
      if (submittedQuery.trim()) {
        params.set("q", submittedQuery.trim());
      }
    }

    void apiFetch(`/apis/registry.gamepanel.io/v1/packages?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(await errorMessage(res, tf("加载{marketLabel}失败", { marketLabel })));
        }
        const data = (await res.json()) as ListResponse<RegistryPackage>;
        if (controller.signal.aborted) return;
        const items = data.items || [];
        setCatalogError(null);
        setCatalogItems(items);
        setCatalogTotal(data.metadata?.totalCount ?? items.length);
        mergeHydratedPackages(items, isResolve);
      })
      .catch((err) => {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        setCatalogError(err instanceof Error ? err.message : tf("加载{marketLabel}失败", { marketLabel }));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    apiFetch,
    browseOpen,
    browsePage,
    browseSort,
    displayVersion,
    isSteam,
    marketLabel,
    mergeHydratedPackages,
    repoName,
    submittedQuery,
    catalogReloadSeq,
   tf]);

  // Load package detail & cached artifact versions when detailTargetId is opened
  useEffect(() => {
    if (!detailTargetId || !repoName) {
      setDetailItem(null);
      setDetailArtifacts([]);
      return;
    }
    const cached = hydratedMapRef.current[detailTargetId];
    setDetailItem(cached ?? null);

    let cancelled = false;
    setDetailLoading(true);
    const coord = `${repoName}.${detailTargetId}`;
    const detailParams = new URLSearchParams();
    if (displayVersion) detailParams.set("gameVersion", displayVersion);
    const detailQuery = detailParams.toString();

    void Promise.all([
      apiFetch(
        `/apis/registry.gamepanel.io/v1/packages/${encodeURIComponent(coord)}${detailQuery ? `?${detailQuery}` : ""}`,
      ),
      apiFetch(
        `/apis/registry.gamepanel.io/v1/artifacts?fieldSelector=${encodeURIComponent(
          `repository=${repoName},package=${detailTargetId}`,
        )}&limit=50`,
      ),
    ])
      .then(async ([pkgRes, artRes]) => {
        if (cancelled) return;
        if (pkgRes.ok) {
          const pkg = (await pkgRes.json()) as RegistryPackage;
          setDetailItem(pkg);
          mergeHydratedPackages([pkg], true);
        }
        if (artRes.ok) {
          const artList = (await artRes.json()) as ListResponse<RegistryArtifact>;
          setDetailArtifacts(artList.items || []);
        }
      })
      .catch(() => {
        /* keep cached detail if available */
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiFetch, detailTargetId, displayVersion, mergeHydratedPackages, repoName]);

  const stagePackages = useCallback(
    async (incoming: RegistryPackage[]): Promise<number> => {
      if (!binding || !repoName || incoming.length === 0) return 0;
      const incomingIds = Array.from(
        new Set(incoming.map((p) => normalizePackageId(p.package, isSteam)).filter(Boolean)),
      );
      if (incomingIds.length === 0) return 0;

      setStagingIds((prev) => {
        const next = new Set(prev);
        for (const id of incomingIds) next.add(id);
        return next;
      });

      try {
        mergeHydratedPackages(incoming);

        // Search cards carry bare metadata without version lists/dependencies; resolve exact compatible version first.
        let resolvedIncomingMap: Record<string, RegistryPackage> = {};
        const needPreResolveIds = !isSteam
          ? incomingIds.filter((id) => !versionHydratedIdsRef.current.has(id))
          : [];
        if (needPreResolveIds.length > 0) {
          try {
            const params = new URLSearchParams({
              repository: repoName,
              resolve: needPreResolveIds.join(","),
            });
            if (displayVersion) params.set("gameVersion", displayVersion);
            const res = await apiFetch(`/apis/registry.gamepanel.io/v1/packages?${params.toString()}`);
            if (!res.ok) {
              throw new Error(await errorMessage(res, tf("解析{noun}版本失败", { noun })));
            }
            const list = (await res.json()) as ListResponse<RegistryPackage>;
            if (list.items) {
              mergeHydratedPackages(list.items, true);
              resolvedIncomingMap = Object.fromEntries(
                list.items.map((it) => [normalizePackageId(it.package, isSteam), it]),
              );
            }
          } catch (err) {
            toast("error", err instanceof Error ? err.message : tf("解析{noun}适配版本失败", { noun }));
            return 0;
          }
        }

        const resolvedItems = incoming.map((item) => {
          const cleanId = normalizePackageId(item.package, isSteam);
          return resolvedIncomingMap[cleanId] || hydratedMapRef.current[cleanId] || item;
        });

        const compatibleItems: RegistryPackage[] = [];
        for (const item of resolvedItems) {
          const cleanId = normalizePackageId(item.package, isSteam);
          if (!isSteam && displayVersion && !item.latestVersion?.trim()) {
            toast("error", tf("「{v0}」暂无适配 {displayVersion} 的版本", { v0: item.title || cleanId, displayVersion }));
            continue;
          }
          compatibleItems.push(item);
        }
        if (compatibleItems.length === 0) return 0;

        // Resolve any missing dependency versions for the active gameVersion
        const depIds: string[] = [];
        for (const pkg of compatibleItems) {
          for (const dep of pkg.dependencies || []) {
            const cleanDep = normalizePackageId(dep.package, isSteam);
            if (
              cleanDep &&
              !versionHydratedIdsRef.current.has(cleanDep) &&
              !compatibleItems.some((i) => normalizePackageId(i.package, isSteam) === cleanDep)
            ) {
              depIds.push(cleanDep);
            }
          }
        }
        let resolvedDeps: Record<string, RegistryPackage> = {};
        let depsFetchFailed = false;
        if (depIds.length > 0) {
          try {
            const params = new URLSearchParams({
              repository: repoName,
              resolve: Array.from(new Set(depIds)).join(","),
            });
            if (displayVersion) params.set("gameVersion", displayVersion);
            const res = await apiFetch(`/apis/registry.gamepanel.io/v1/packages?${params.toString()}`);
            if (res.ok) {
              const list = (await res.json()) as ListResponse<RegistryPackage>;
              if (list.items) {
                mergeHydratedPackages(list.items, true);
                resolvedDeps = Object.fromEntries(
                  list.items.map((it) => [normalizePackageId(it.package, isSteam), it]),
                );
              }
            } else {
              depsFetchFailed = true;
            }
          } catch {
            depsFetchFailed = true;
          }
        }

        let autoAddedDeps = 0;
        let stagedMainCount = 0;
        const skippedDeps: string[] = [];
        const existingNow = new Set(stagedMap.keys());
        for (const item of compatibleItems) {
          const cleanId = normalizePackageId(item.package, isSteam);
          for (const dep of item.dependencies || []) {
            const depId = normalizePackageId(dep.package, isSteam);
            if (!depId || existingNow.has(depId)) continue;
            const depMeta = resolvedDeps[depId] || hydratedMapRef.current[depId];
            if (!isSteam && displayVersion && !depMeta?.latestVersion?.trim() && !depsFetchFailed) {
              skippedDeps.push(depMeta?.title || dep.title || depId);
              continue;
            }
            existingNow.add(depId);
            autoAddedDeps++;
          }
          if (cleanId && !existingNow.has(cleanId)) {
            existingNow.add(cleanId);
            stagedMainCount++;
          }
        }

        setStagedAddons((prev) => {
          const next = [...prev];
          const existing = new Set(
            next.filter((a) => a.repository === repoName).map((a) => a.package),
          );

          for (const item of compatibleItems) {
            for (const dep of item.dependencies || []) {
              const depId = normalizePackageId(dep.package, isSteam);
              if (depId && !existing.has(depId)) {
                const depMeta = resolvedDeps[depId] || hydratedMapRef.current[depId];
                const depVer = depMeta?.latestVersion?.trim();
                if (!isSteam && displayVersion && !depVer && !depsFetchFailed) {
                  continue;
                }
                existing.add(depId);
                next.push({
                  repository: repoName,
                  package: depId,
                  version: depVer || (isSteam ? "1" : "latest"),
                  title: depMeta?.title || dep.title || depId,
                  installMode: binding.installMode,
                  targetDir: binding.targetDir,
                });
              }
            }
            const cleanId = normalizePackageId(item.package, isSteam);
            if (cleanId && !existing.has(cleanId)) {
              existing.add(cleanId);
              next.push({
                repository: repoName,
                package: cleanId,
                version: item.latestVersion?.trim() || (isSteam ? "1" : "latest"),
                title: item.title || cleanId,
                installMode: binding.installMode,
                targetDir: binding.targetDir,
              });
            }
          }
          return next;
        });

        if (autoAddedDeps > 0) {
          toast("info", tf("已自动补齐 {autoAddedDeps} 项前置依赖{noun}", { autoAddedDeps, noun }));
        }
        if (skippedDeps.length > 0 && displayVersion) {
          toast("error", tf("前置依赖「{v0}」暂无适配 {displayVersion} 的版本", { v0: skippedDeps[0], displayVersion }));
        }
        return stagedMainCount + autoAddedDeps;
      } finally {
        setStagingIds((prev) => {
          const next = new Set(prev);
          for (const id of incomingIds) next.delete(id);
          return next;
        });
      }
    },
    [apiFetch, binding, displayVersion, isSteam, mergeHydratedPackages, noun, repoName, stagedMap, toast, tf],
  );

  const updateAddonVersion = useCallback(
    (pkgId: string, nextVersion: string) => {
      if (!nextVersion) return;
      setStagedAddons((prev) =>
        prev.map((a) =>
          a.package === pkgId && (!repoName || a.repository === repoName)
            ? { ...a, version: nextVersion }
            : a,
        ),
      );
    },
    [repoName],
  );

  const removeAddon = useCallback(
    (pkgId: string) => {
      setStagedAddons((prev) =>
        prev.filter((a) => !(a.package === pkgId && (!repoName || a.repository === repoName))),
      );
    },
    [repoName],
  );

  const toggleAddonEnabled = useCallback(
    (pkgId: string, enabled: boolean) => {
      setStagedAddons((prev) =>
        prev.map((a) =>
          a.package === pkgId && (!repoName || a.repository === repoName)
            ? { ...a, disabled: !enabled }
            : a,
        ),
      );
    },
    [repoName],
  );

  const handleDirectResolveAndAdd = useCallback(
    async (rawInput: string): Promise<boolean> => {
      const trimmed = rawInput.trim();
      if (!trimmed || !repoName || resolvingInput) return false;
      setResolvingInput(true);
      try {
        const params = new URLSearchParams({
          repository: repoName,
          resolve: trimmed,
        });
        if (displayVersion) params.set("gameVersion", displayVersion);
        const res = await apiFetch(`/apis/registry.gamepanel.io/v1/packages?${params.toString()}`);
        if (!res.ok) {
          throw new Error(await errorMessage(res, tf("解析{noun}链接失败", { noun })));
        }
        const data = (await res.json()) as ListResponse<RegistryPackage>;
        const items = data.items || [];
        if (items.length === 0) {
          toast("error", tf("未找到对应的{noun}，请检查链接或编号是否正确", { noun }));
          return false;
        }
        mergeHydratedPackages(items, true);
        const added = await stagePackages(items);
        if (added <= 0) {
          return false;
        }
        toast(
          "success",
          items.length > 1
            ? tf("已解析并加入 {length} 项{noun}，点击「保存更改」生效", { length: items.length, noun })
            : tf("已加入「{v0}」，点击「保存更改」生效", { v0: items[0].title || items[0].package }),
        );
        return true;
      } catch (err) {
        toast("error", err instanceof Error ? err.message : tf("解析{noun}失败", { noun }));
        return false;
      } finally {
        setResolvingInput(false);
      }
    },
    [apiFetch, displayVersion, mergeHydratedPackages, noun, repoName, resolvingInput, stagePackages, toast, tf],
  );

  const handleSave = useCallback(async () => {
    if (!dirty || isUpdating) return;
    const ok = await updateSpec(
      inst,
      { addons: stagedAddons },
      running
        ? tf("已保存{noun}配置，下载完成后将自动生效", { noun })
        : tf("已保存{noun}配置，启动服务器时自动加载", { noun }),
      running ? { [INSTANCE_RESTART_REQUESTED_AT_ANNOTATION]: new Date().toISOString() } : undefined,
    );
    if (ok) {
      void loadRepoArtifacts();
      setDetailTargetId(null);
      setBrowseOpen(false);
    }
  }, [dirty, inst, isUpdating, loadRepoArtifacts, noun, running, stagedAddons, updateSpec, tf]);

  const handleSaveSchemaConfig = useCallback(
    async (pkgId: string, nextConfig: Record<string, string> | undefined): Promise<boolean> => {
      const matchesTarget = (a: InstanceAddon) =>
        a.package === pkgId && (!repoName || a.repository === repoName);
      const nextAddons = stagedAddons.map((a) => {
        if (!matchesTarget(a)) return a;
        if (!nextConfig || Object.keys(nextConfig).length === 0) {
          const { config: _omit, ...rest } = a;
          void _omit;
          return rest;
        }
        return { ...a, config: nextConfig };
      });
      const fullSavedMap = new Map(savedAddons.map((a) => [`${a.repository}::${a.package}`, a]));
      const fullStagedMap = new Map(stagedAddons.map((a) => [`${a.repository}::${a.package}`, a]));
      const hasOtherStaged =
        stagedAddons.some((a) => {
          const prev = fullSavedMap.get(`${a.repository}::${a.package}`);
          if (!prev) return true;
          if (matchesTarget(a)) {
            return prev.version !== a.version || Boolean(prev.disabled) !== Boolean(a.disabled);
          }
          return (
            prev.version !== a.version ||
            Boolean(prev.disabled) !== Boolean(a.disabled) ||
            canonicalAddonConfig(prev.config) !== canonicalAddonConfig(a.config)
          );
        }) || savedAddons.some((a) => !fullStagedMap.has(`${a.repository}::${a.package}`));

      setStagedAddons(nextAddons);
      if (hasOtherStaged) {
        toast("info", tf("已暂存{noun}配置，请点击「保存更改」一并生效", { noun }));
        return true;
      }
      const ok = await updateSpec(
        inst,
        { addons: nextAddons },
        running
          ? tf("已保存{noun}配置，重启服务器后生效", { noun })
          : tf("已保存{noun}配置，启动服务器时自动加载", { noun }),
        running ? { [INSTANCE_RESTART_REQUESTED_AT_ANNOTATION]: new Date().toISOString() } : undefined,
      );
      if (ok) {
        void loadRepoArtifacts();
      }
      return ok;
    },
    [inst, loadRepoArtifacts, noun, repoName, running, savedAddons, stagedAddons, toast, updateSpec, tf],
  );

  const filterKeyword = filterQuery.trim().toLowerCase();

  const visibleAddons = useMemo(() => {
    if (!filterKeyword) return activeStagedAddons;
    return activeStagedAddons.filter((addon) => {
      const meta = hydratedMap[addon.package];
      if (addon.package.toLowerCase().includes(filterKeyword)) return true;
      if (addon.title?.toLowerCase().includes(filterKeyword)) return true;
      if (meta?.title?.toLowerCase().includes(filterKeyword)) return true;
      if (meta?.author?.toLowerCase().includes(filterKeyword)) return true;
      return false;
    });
  }, [activeStagedAddons, filterKeyword, hydratedMap]);

  const closeBrowseModal = useCallback(() => {
    setDetailTargetId(null);
    setBrowseOpen(false);
  }, []);

  const detailVersionOptions = useMemo(() => {
    if (!detailTargetId) return [];
    const staged = stagedMap.get(detailTargetId);
    const seen = new Set<string>();
    const opts: Array<{ value: string; label: string }> = [];
    const availList = detailItem?.availableVersions || [];
    const availSet = new Set(availList);
    const versionChecked = Boolean(
      !isSteam && displayVersion && versionHydratedIds.has(detailTargetId),
    );
    const isConcreteVersion = (v?: string) =>
      Boolean(v && v !== "1" && v.toLowerCase() !== "latest");

    const pushOpt = (v: string | undefined, suffix: string) => {
      const clean = (v || "").trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      const formatted = formatAddonVersion(clean);
      const baseLabel = /^\d{4}-\d{2}-\d{2}$/.test(formatted) ? tf("{formatted} 更新", { formatted }) : formatted;
      opts.push({
        value: clean,
        label: suffix ? `${baseLabel}（${suffix}）` : baseLabel,
      });
    };

    if (staged?.version) {
      const isIncompatible =
        versionChecked && isConcreteVersion(staged.version) && !availSet.has(staged.version);
      const suffix = isIncompatible
        ? tf("当前 · 不兼容 {displayVersion}", { displayVersion })
        : detailItem?.latestVersion && detailItem.latestVersion === staged.version
          ? t("当前 · 最新")
          : t("当前");
      pushOpt(staged.version, suffix);
    }
    if (detailItem?.latestVersion) {
      pushOpt(detailItem.latestVersion, t("最新"));
    }
    for (const ver of availList) {
      pushOpt(ver, !isSteam && displayVersion ? tf("适配 {displayVersion}", { displayVersion }) : "");
    }
    for (const art of detailArtifacts) {
      if (art.status?.phase !== "Ready") continue;
      const gvs = art.spec.gameVersions || [];
      if (!isSteam && displayVersion && gvs.length > 0 && !gvs.includes(displayVersion)) {
        continue;
      }
      pushOpt(art.spec.version, t("已缓存"));
    }
    return opts;
  }, [
    detailArtifacts,
    detailItem?.availableVersions,
    detailItem?.latestVersion,
    detailTargetId,
    displayVersion,
    isSteam,
    stagedMap,
    versionHydratedIds,
   tf, t]);

  const addonCompatibility = useCallback(
    (addon: InstanceAddon) => {
      const meta = hydratedMap[addon.package];
      const ready =
        !isSteam && Boolean(displayVersion) && versionHydratedIds.has(addon.package) && Boolean(meta);
      if (!ready) {
        return { incompatible: false, fixVersion: undefined as string | undefined };
      }
      const v = (addon.version || "").trim();
      if (!v || v === "1" || v.toLowerCase() === "latest") {
        return { incompatible: false, fixVersion: undefined };
      }
      const avail = meta?.availableVersions || [];
      if (avail.includes(v)) {
        return { incompatible: false, fixVersion: undefined };
      }
      const fixVersion = meta?.latestVersion?.trim() || undefined;
      return { incompatible: true, fixVersion };
    },
    [displayVersion, hydratedMap, isSteam, versionHydratedIds],
  );

  const { incompatibleCount, fixableUpdates } = useMemo(() => {
    let count = 0;
    const updates = new Map<string, string>();
    for (const addon of activeStagedAddons) {
      const { incompatible, fixVersion } = addonCompatibility(addon);
      if (!incompatible) continue;
      count++;
      if (fixVersion) {
        updates.set(addon.package, fixVersion);
      }
    }
    return { incompatibleCount: count, fixableUpdates: updates };
  }, [activeStagedAddons, addonCompatibility]);

  const switchAllToCompatible = useCallback(() => {
    if (fixableUpdates.size === 0) return;
    setStagedAddons((prev) =>
      prev.map((a) => {
        if (repoName && a.repository !== repoName) return a;
        const nextVer = fixableUpdates.get(a.package);
        return nextVer ? { ...a, version: nextVer } : a;
      }),
    );
    toast(
      "success",
      tf("已切换 {size} 项{noun}至适配 {displayVersion} 的版本，点击「保存更改」生效", { size: fixableUpdates.size, noun, displayVersion }),
    );
  }, [displayVersion, fixableUpdates, noun, repoName, toast, tf]);

  if (!binding || !repoName) return null;

  const totalPages = Math.max(1, Math.ceil((catalogTotal || 0) / 16));
  const inBrowseDetail = browseOpen && Boolean(detailTargetId);
  const isSteamUnconfigured =
    isSteam &&
    !submittedQuery &&
    !catalogLoading &&
    !catalogError &&
    catalogItems !== null &&
    catalogItems.length === 0;
  const isModIO = repoName.toLowerCase().includes("modio");
  const isModIOUnconfigured =
    isModIO &&
    !submittedQuery &&
    !catalogLoading &&
    !catalogError &&
    catalogItems !== null &&
    catalogItems.length === 0;
  const isResolveDraft = looksLikeResolveInput(browseQuery, isSteam);
  const detailStaged = detailTargetId ? stagedMap.get(detailTargetId) : undefined;
  const detailVersionChecked = Boolean(
    !detailLoading &&
      !isSteam &&
      displayVersion &&
      detailTargetId &&
      versionHydratedIds.has(detailTargetId) &&
      detailItem,
  );
  const detailNoCompatibleVersion = Boolean(detailVersionChecked && !detailItem?.latestVersion?.trim());
  const detailIncompatiblePinned = Boolean(
    detailVersionChecked &&
      detailStaged?.version &&
      detailStaged.version !== "1" &&
      detailStaged.version.toLowerCase() !== "latest" &&
      !(detailItem?.availableVersions || []).includes(detailStaged.version),
  );
  const detailCompatWarning = detailNoCompatibleVersion
    ? tf("该{noun}暂无适配游戏版本 {displayVersion} 的发布包。", { noun, displayVersion })
    : detailIncompatiblePinned
      ? tf("当前固定版本 {v0} 不兼容游戏版本 {displayVersion}，请在上方下拉列表切换兼容版本。", { v0: formatAddonVersion(detailStaged?.version), displayVersion })
      : undefined;

  const detailMetaLine = detailItem
    ? [
        detailItem.updatedAt ? tf("更新于 {v0}", { v0: relativeTime(detailItem.updatedAt) }) : null,
        detailItem.sizeBytes ? formatBytes(detailItem.sizeBytes) : null,
        detailItem.downloads
          ? `${formatCompactCount(detailItem.downloads)} ${isSteam ? t("订阅") : t("下载")}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <>
      <Card className="overflow-hidden">
        <div className="space-y-3 border-b border-[#EEF0F7] px-4 py-3.5 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:space-y-0 sm:px-6 sm:py-4">
          <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex items-baseline gap-2">
                <h2 id={cardHeadingId} className="text-base font-semibold text-[#14161F]">
                  {binding.label ? t(binding.label) : noun}
                </h2>
                {activeStagedAddons.length > 0 && (
                  <span className="text-xs font-medium tabular-nums text-[#8A90A6]">
                    {activeStagedAddons.length}
                  </span>
                )}
              </div>
              {bindings.length > 1 && (
                <div className="hidden sm:block">
                  <Segmented
                    label={t("管理分类")}
                    size="sm"
                    value={repoName}
                    onChange={(nextRepo) => {
                      setActiveRepo(nextRepo);
                      setFilterQuery("");
                      setConfigTargetPkg(null);
                      patchUrlParams({
                        repo: nextRepo === bindings[0]?.repository ? null : nextRepo,
                      });
                    }}
                    items={bindings.map((b) => ({
                      value: b.repository,
                      label: b.label ? t(b.label) : addonBindingMeta(b).noun,
                    }))}
                  />
                </div>
              )}
            </div>

            {/* Mobile top-right primary CTA (stays on Row 1 next to title) */}
            <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
              <Button
                variant={dirty ? "secondary" : "primary"}
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => {
                  setDetailTargetId(null);
                  setBrowseOpen(true);
                }}
              >
                {browseActionLabel}
              </Button>
            </div>
          </div>

          {bindings.length > 1 && (
            <div className="sm:hidden">
              <Segmented
                label={t("管理分类")}
                size="sm"
                value={repoName}
                onChange={(nextRepo) => {
                  setActiveRepo(nextRepo);
                  setFilterQuery("");
                  setConfigTargetPkg(null);
                  patchUrlParams({
                    repo: nextRepo === bindings[0]?.repository ? null : nextRepo,
                  });
                }}
                items={bindings.map((b) => ({
                  value: b.repository,
                  label: b.label ? t(b.label) : addonBindingMeta(b).noun,
                }))}
              />
            </div>
          )}

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {activeStagedAddons.length > 0 && (
              <search className="w-full sm:w-60">
                <form
                  aria-labelledby={cardHeadingId}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const next = filterQuery.trim();
                    if (looksLikeResolveInput(next, isSteam)) {
                      void handleDirectResolveAndAdd(next).then((ok) => {
                        if (ok) setFilterQuery("");
                      });
                    }
                  }}
                  className="relative"
                >
                  <label htmlFor={filterInputId} className="sr-only">
                    {t("搜索已安装")}{noun}
                  </label>
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A90A6]"
                    aria-hidden
                  />
                  <Input
                    id={filterInputId}
                    name="addon-filter"
                    type="search"
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                        e.preventDefault();
                      }
                    }}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="search"
                    placeholder={tf("搜索已安装{noun}…", { noun })}
                    className="h-8 rounded-lg border-[#DDE2F2] bg-[#F7F8FC] pl-8 pr-7 text-xs focus:bg-white [&::-webkit-search-cancel-button]:hidden"
                  />
                  {filterQuery && (
                    <button
                      type="button"
                      aria-label={t("清空搜索")}
                      title={t("清空搜索")}
                      onClick={() => setFilterQuery("")}
                      className={`absolute right-2 top-1/2 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-md text-[#8A90A6] transition-colors hover:bg-[#E7EAF5] hover:text-[#14161F] ${focusRing}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                  <button type="submit" className="sr-only">
                    {t("搜索")}
                  </button>
                </form>
              </search>
            )}

            {dirty && (
              <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Undo2 className="h-3.5 w-3.5" />}
                  disabled={isUpdating}
                  onClick={() => setStagedAddons(savedAddons)}
                >
                  {t("撤销")}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={isUpdating}
                  onClick={() => void handleSave()}
                >
                  {t("保存更改 (")}{changedCount})
                </Button>
              </div>
            )}

            <Button
              variant={dirty ? "secondary" : "primary"}
              size="sm"
              className="hidden sm:inline-flex"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => {
                setDetailTargetId(null);
                setBrowseOpen(true);
              }}
            >
              {browseActionLabel}
            </Button>
          </div>
        </div>

        {incompatibleCount > 0 && displayVersion && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-[#FDE6B6] bg-[#FFFBEB] px-6 py-3 text-xs text-[#92400E]"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" aria-hidden />
              <span>
                {t("检测到")} {incompatibleCount} {t("项")}{noun}{t("当前固定版本不适配游戏版本")}{" "}
                <Mono className="font-semibold text-[#92400E]">{displayVersion}</Mono>
                {fixableUpdates.size < incompatibleCount
                  ? tf("（其中 {v0} 项暂无 {displayVersion} 适配版本）", { v0: incompatibleCount - fixableUpdates.size, displayVersion })
                  : t("，建议切换至适配版本后保存。")}
              </span>
            </div>
            {fixableUpdates.size > 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={isUpdating}
                onClick={switchAllToCompatible}
              >
                {t("一键切换适配版本 (")}{fixableUpdates.size})
              </Button>
            )}
          </div>
        )}

        {isTmodApp && savedAddons.length > 0 && (
          <div
            role="status"
            className="flex flex-col gap-2.5 border-b border-[#E3E6F2] bg-[#F7F8FC] px-4 py-3 text-xs text-[#3D4258] sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-6"
          >
            <div className="flex items-start gap-2 sm:items-center">
              <Archive className="mt-0.5 h-4 w-4 shrink-0 text-[#5B6075] sm:mt-0" aria-hidden />
              <span className="leading-relaxed">
                {t("新安装含地形生成的模组（如灾厄、法狗）后，需归档旧世界并重新开图才会生成新群系。")}
              </span>
            </div>
            <Button
              size="sm"
              variant="secondary"
              className="w-full shrink-0 sm:w-auto"
              disabled={isUpdating || archivingWorld || dirty}
              onClick={() => setArchiveWorldOpen(true)}
            >
              {t("归档旧世界并重开图")}
            </Button>
          </div>
        )}

        {activeStagedAddons.length === 0 ? (
          <EmptyState
            title={tf("暂未安装{noun}", { noun })}
            action={
              <Button
                variant="primary"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => {
                  setDetailTargetId(null);
                  setBrowseOpen(true);
                }}
              >
                {browseActionLabel}
              </Button>
            }
          />
        ) : visibleAddons.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#14161F]">
              {t("未找到匹配的已安装")}{noun}「{filterQuery.trim()}」
            </p>
            <p className="mt-1 text-xs text-[#5B6075]">
              {t("可清空筛选词，或前往")}{marketLabel}{t("搜索添加。")}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setFilterQuery("")}>
                {t("清空筛选")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const q = filterQuery.trim();
                  setFilterQuery("");
                  setBrowseQuery(q);
                  setSubmittedQuery(q);
                  setBrowsePage(1);
                  setDetailTargetId(null);
                  setBrowseOpen(true);
                }}
              >
                {t("去")}{marketLabel}{t("搜索")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Uniform 2-Tier Addon Cards */}
            <div className="divide-y divide-[#EEF0F7] md:hidden">
              {visibleAddons.map((addon) => {
                const meta = hydratedMap[addon.package];
                const title = meta?.title || addon.title || (hydrating ? tf("加载中 ({package})…", { package: addon.package }) : addon.package);
                const savedEntry = savedMap.get(addon.package);
                const isRowStaged =
                  !savedEntry ||
                  savedEntry.version !== addon.version ||
                  Boolean(savedEntry.disabled) !== Boolean(addon.disabled) ||
                  canonicalAddonConfig(savedEntry.config) !== canonicalAddonConfig(addon.config);

                const art = artifactMap.get(`${addon.package}@${addon.version}`);
                const artPhase = art?.status?.phase;
                const sizeBytes =
                  art?.status?.descriptor?.sizeBytes ||
                  art?.spec?.descriptor?.sizeBytes ||
                  meta?.sizeBytes ||
                  0;

                const hasNewerUpstream = Boolean(
                  meta?.latestVersion &&
                    meta.latestVersion !== "1" &&
                    meta.latestVersion !== addon.version,
                );
                const compat = addonCompatibility(addon);

                const subtitle = [
                  meta?.author?.trim(),
                  distinctSummary(title, meta?.summary),
                ]
                  .filter(Boolean)
                  .join(" · ");

                let statusBadge: { tone: "neutral" | "accent" | "success" | "warning" | "danger"; label: string };
                if (isRowStaged) {
                  statusBadge = { tone: "warning", label: t("待保存") };
                } else if (addon.disabled) {
                  statusBadge = { tone: "neutral", label: t("已停用") };
                } else if (artPhase === "Failed") {
                  statusBadge = { tone: "danger", label: t("下载失败") };
                } else if (artPhase === "Pending" || artPhase === "Syncing") {
                  const isInspectingCached =
                    Boolean(art?.status?.descriptor?.digest) && art?.status?.stage !== "Downloading";
                  statusBadge = { tone: "warning", label: isInspectingCached ? t("解析中") : t("下载中") };
                } else if (compat.incompatible && displayVersion) {
                  statusBadge = {
                    tone: compat.fixVersion ? "warning" : "danger",
                    label: tf("不兼容 {displayVersion}", { displayVersion }),
                  };
                } else if (pendingRestart) {
                  statusBadge = { tone: "warning", label: t("待重启") };
                } else {
                  statusBadge = { tone: "success", label: t("已安装") };
                }

                const overflowItems: MenuItem[] = [];
                if (isAdmin && art && artPhase === "Failed" && !isRowStaged) {
                  overflowItems.push({
                    label: t("重新下载"),
                    icon: (
                      <Download
                        className={`h-4 w-4 ${retryingCoord === art.metadata.name ? "animate-pulse" : ""}`}
                      />
                    ),
                    disabled: retryingCoord === art.metadata.name,
                    onSelect: () => setConfirmRetryArt(art),
                  });
                }
                overflowItems.push({
                  label: tf("{noun}配置", { noun }),
                  icon: <Settings2 className="h-4 w-4" />,
                  onSelect: () => setConfigTargetPkg(addon.package),
                });
                overflowItems.push({
                  label: t("版本与详情"),
                  icon: <SlidersHorizontal className="h-4 w-4" />,
                  onSelect: () => setDetailTargetId(addon.package),
                });
                if (art) {
                  overflowItems.push({
                    label: t("查看日志"),
                    icon: <LogIcon className="h-4 w-4" />,
                    onSelect: () => setLogArtifactId(art.metadata.name),
                  });
                }
                overflowItems.push({
                  label: t("移除"),
                  icon: <Trash2 className="h-4 w-4" />,
                  danger: true,
                  disabled: isUpdating,
                  onSelect: () => removeAddon(addon.package),
                });

                return (
                  <div key={addon.package} className="space-y-2 px-4 py-3.5">
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <AddonThumb src={meta?.iconUrl} title={title} />
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => setDetailTargetId(addon.package)}
                            className={`block w-full truncate text-left text-sm font-medium text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                          >
                            {title}
                          </button>
                          <div className="mt-0.5 truncate text-xs leading-5 text-[#5B6075]">
                            {subtitle || <Mono className="text-[11px] text-[#8A90A6]">{addon.package}</Mono>}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Switch
                          checked={!addon.disabled}
                          onChange={(next) => toggleAddonEnabled(addon.package, next)}
                          label={addon.disabled ? tf("启用 {title}", { title }) : tf("停用 {title}", { title })}
                          disabled={isUpdating}
                        />
                        <MoreMenu
                          label={tf("更多操作 ({title})", { title })}
                          className="h-8 w-8 bg-transparent"
                          items={overflowItems}
                        />
                      </div>
                    </div>
                    <div className="flex h-6 items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate tabular-nums text-[#3D4258]">
                          {formatAddonVersion(addon.version)}
                          {sizeBytes > 0 ? ` · ${formatBytes(sizeBytes)}` : ""}
                        </span>
                        {compat.incompatible && displayVersion ? (
                          compat.fixVersion ? (
                            <button
                              type="button"
                              onClick={() => updateAddonVersion(addon.package, compat.fixVersion!)}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-md bg-[#FEF3C7] px-1.5 py-0.5 text-[11px] font-medium text-[#92400E] ${focusRing}`}
                            >
                              <ArrowUpCircle className="h-3 w-3" />
                              {t("切换适配版")}
                            </button>
                          ) : (
                            <span className="shrink-0 text-[11px] text-[#B42318]">{t("暂无适配版")}</span>
                          )
                        ) : (
                          hasNewerUpstream &&
                          meta?.latestVersion && (
                            <button
                              type="button"
                              onClick={() => updateAddonVersion(addon.package, meta.latestVersion!)}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-md bg-[#EEF1FF] px-1.5 py-0.5 text-[11px] font-medium text-[#2B3AE8] ${focusRing}`}
                            >
                              <ArrowUpCircle className="h-3 w-3" />
                              {t("更新")}
                            </button>
                          )
                        )}
                      </div>
                      <Badge tone={statusBadge.tone} className="shrink-0 whitespace-nowrap">
                        {statusBadge.label}
                      </Badge>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop 5-Column Addon Table */}
            <div
              role="region"
              aria-labelledby={cardHeadingId}
              tabIndex={0}
              className={`hidden overflow-x-auto md:block ${focusRing}`}
            >
              <table className="w-full min-w-[640px] table-fixed text-left text-sm">
              <thead>
                <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                  <th className="px-6 py-3.5 font-medium">{t("名称")}</th>
                  <th className="w-[176px] px-4 py-3.5 font-medium">{t("当前版本")}</th>
                  <th className="hidden w-[104px] px-4 py-3.5 font-medium sm:table-cell">{t("大小")}</th>
                  <th className="w-[116px] px-4 py-3.5 font-medium">{t("状态")}</th>
                  <th className="w-[116px] px-6 py-3.5 text-right font-medium">{t("操作")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F7]">
                {visibleAddons.map((addon) => {
                  const meta = hydratedMap[addon.package];
                  const title = meta?.title || addon.title || (hydrating ? tf("加载中 ({package})…", { package: addon.package }) : addon.package);
                  const savedEntry = savedMap.get(addon.package);
                  const isRowStaged =
                    !savedEntry ||
                    savedEntry.version !== addon.version ||
                    Boolean(savedEntry.disabled) !== Boolean(addon.disabled) ||
                    canonicalAddonConfig(savedEntry.config) !== canonicalAddonConfig(addon.config);

                  const art = artifactMap.get(`${addon.package}@${addon.version}`);
                  const artPhase = art?.status?.phase;
                  const sizeBytes =
                    art?.status?.descriptor?.sizeBytes ||
                    art?.spec?.descriptor?.sizeBytes ||
                    meta?.sizeBytes ||
                    0;

                  const hasNewerUpstream = Boolean(
                    meta?.latestVersion &&
                      meta.latestVersion !== "1" &&
                      meta.latestVersion !== addon.version,
                  );
                  const compat = addonCompatibility(addon);

                  const subtitle = [
                    meta?.author?.trim(),
                    distinctSummary(title, meta?.summary),
                  ]
                    .filter(Boolean)
                    .join(" · ");

                  let statusBadge: { tone: "neutral" | "accent" | "success" | "warning" | "danger"; label: string };
                  if (isRowStaged) {
                    statusBadge = { tone: "warning", label: t("待保存") };
                  } else if (addon.disabled) {
                    statusBadge = { tone: "neutral", label: t("已停用") };
                  } else if (artPhase === "Failed") {
                    statusBadge = { tone: "danger", label: t("下载失败") };
                  } else if (artPhase === "Pending" || artPhase === "Syncing") {
                    const isInspectingCached =
                      Boolean(art?.status?.descriptor?.digest) && art?.status?.stage !== "Downloading";
                    statusBadge = { tone: "warning", label: isInspectingCached ? t("解析中") : t("下载中") };
                  } else if (compat.incompatible && displayVersion) {
                    statusBadge = {
                      tone: compat.fixVersion ? "warning" : "danger",
                      label: tf("不兼容 {displayVersion}", { displayVersion }),
                    };
                  } else if (pendingRestart) {
                    statusBadge = { tone: "warning", label: t("待重启") };
                  } else {
                    statusBadge = { tone: "success", label: t("已安装") };
                  }

                  const overflowItems: MenuItem[] = [];
                  if (isAdmin && art && artPhase === "Failed" && !isRowStaged) {
                    overflowItems.push({
                      label: t("重新下载"),
                      icon: (
                        <Download
                          className={`h-4 w-4 ${retryingCoord === art.metadata.name ? "animate-pulse" : ""}`}
                        />
                      ),
                      disabled: retryingCoord === art.metadata.name,
                      onSelect: () => setConfirmRetryArt(art),
                    });
                  }
                  overflowItems.push({
                    label: tf("{noun}配置", { noun }),
                    icon: <Settings2 className="h-4 w-4" />,
                    onSelect: () => setConfigTargetPkg(addon.package),
                  });
                  overflowItems.push({
                    label: t("版本与详情"),
                    icon: <SlidersHorizontal className="h-4 w-4" />,
                    onSelect: () => setDetailTargetId(addon.package),
                  });
                  if (art) {
                    overflowItems.push({
                      label: t("查看日志"),
                      icon: <LogIcon className="h-4 w-4" />,
                      onSelect: () => setLogArtifactId(art.metadata.name),
                    });
                  }
                  overflowItems.push({
                    label: t("移除"),
                    icon: <Trash2 className="h-4 w-4" />,
                    danger: true,
                    disabled: isUpdating,
                    onSelect: () => removeAddon(addon.package),
                  });

                  return (
                    <tr key={addon.package} className="transition-colors hover:bg-[#FAFBFD]">
                      <td className="px-6 py-4">
                        <div className="flex min-w-0 items-center gap-3.5">
                          <AddonThumb src={meta?.iconUrl} title={title} />
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => setDetailTargetId(addon.package)}
                              className={`block w-full truncate text-left font-medium text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                            >
                              {title}
                            </button>
                            <div className="mt-0.5 w-full truncate text-xs text-[#5B6075]">
                              {subtitle || <Mono className="text-[11px] text-[#8A90A6]">{addon.package}</Mono>}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="tabular-nums text-[13px] text-[#14161F]">
                            {formatAddonVersion(addon.version)}
                          </span>
                          {compat.incompatible && displayVersion ? (
                            compat.fixVersion ? (
                              <button
                                type="button"
                                onClick={() => updateAddonVersion(addon.package, compat.fixVersion!)}
                                title={tf("切换至适配 {displayVersion} 的版本 {v1}", { displayVersion, v1: formatAddonVersion(compat.fixVersion) })}
                                className={`inline-flex items-center gap-1 rounded-md bg-[#FEF3C7] px-2 py-0.5 text-xs font-medium text-[#92400E] transition-colors hover:bg-[#FDE68A] ${focusRing}`}
                              >
                                <ArrowUpCircle className="h-3.5 w-3.5" />
                                {t("切换适配版本")}
                              </button>
                            ) : (
                              <span className="text-xs text-[#B42318]">{t("暂无适配版")}</span>
                            )
                          ) : (
                            hasNewerUpstream &&
                            meta?.latestVersion && (
                              <button
                                type="button"
                                onClick={() => updateAddonVersion(addon.package, meta.latestVersion!)}
                                title={tf("更新至新版本 {v0}", { v0: formatAddonVersion(meta.latestVersion) })}
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-[#2B3AE8] transition-colors hover:bg-[#EEF1FF] ${focusRing}`}
                              >
                                <ArrowUpCircle className="h-3.5 w-3.5" />
                                {t("更新")}
                              </button>
                            )
                          )}
                        </div>
                      </td>

                      <td className="hidden whitespace-nowrap px-4 py-4 tabular-nums text-[13px] text-[#5B6075] sm:table-cell">
                        {sizeBytes > 0 ? formatBytes(sizeBytes) : "-"}
                      </td>

                      <td className="px-4 py-4">
                        <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
                      </td>

                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <Switch
                            checked={!addon.disabled}
                            onChange={(next) => toggleAddonEnabled(addon.package, next)}
                            label={addon.disabled ? tf("启用 {title}", { title }) : tf("停用 {title}", { title })}
                            disabled={isUpdating}
                          />
                          <MoreMenu
                            label={tf("更多操作 ({title})", { title })}
                            className="h-8 w-8 bg-transparent"
                            items={overflowItems}
                          />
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

      {/* Browse & Link/Collection Import Modal */}
      <Modal
        open={browseOpen}
        onClose={closeBrowseModal}
        width={(isSteamUnconfigured || isModIOUnconfigured) && !inBrowseDetail ? "max-w-xl" : "max-w-4xl h-[min(700px,85dvh)]"}
        title={browseActionLabel}
        description={
          displayVersion
            ? tf("{displayName} · 适配版本 {displayVersion}", { displayName: t(app.displayName), displayVersion })
            : t(app.displayName)
        }
        subheader={
          inBrowseDetail ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setDetailTargetId(null)}
                className={`inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-[#5B6075] hover:text-[#2B3AE8] ${focusRing}`}
              >
                <ArrowLeft className="h-4 w-4" />
                {t("返回列表")}
              </button>
              {detailMetaLine && (
                <span className="text-xs tabular-nums text-[#8A90A6]">{detailMetaLine}</span>
              )}
            </div>
          ) : (isSteamUnconfigured || isModIOUnconfigured) ? undefined : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Segmented<SortMode>
                label={t("排序方式")}
                value={browseSort}
                onChange={(v) => {
                  setBrowseSort(v);
                  setBrowsePage(1);
                }}
                items={sortOptions}
              />
              <search className="w-full sm:w-[360px]">
                <span id={browseHeadingId} className="sr-only">
                  {t("搜索或粘贴链接解析")}{noun}
                </span>
                <form
                  aria-labelledby={browseHeadingId}
                  onSubmit={(e) => {
                    e.preventDefault();
                    setSubmittedQuery(browseQuery.trim());
                    setBrowsePage(1);
                  }}
                  className="flex h-9 w-full items-center gap-1.5 rounded-lg border border-[#DDE2F2] bg-[#F7F8FC] pl-3 pr-1 transition-[border-color,background-color,box-shadow] hover:border-[#B8C0E6] focus-within:border-[#2B3AE8] focus-within:bg-white focus-within:ring-4 focus-within:ring-[#2B3AE8]/15"
                >
                  <label htmlFor={browseSearchId} className="sr-only">
                    {isSteam ? tf("搜索{noun}名称，或粘贴工坊单品与合集链接", { noun }) : tf("搜索{noun}名称，或粘贴{noun2}链接", { noun, noun2: noun })}
                  </label>
                  {isResolveDraft ? (
                    <Link2 className="h-4 w-4 shrink-0 text-[#2B3AE8]" aria-hidden />
                  ) : (
                    <Search className="h-4 w-4 shrink-0 text-[#8A90A6]" aria-hidden />
                  )}
                  <Input
                    variant="bare"
                    id={browseSearchId}
                    name="q"
                    type="search"
                    value={browseQuery}
                    onChange={(e) => setBrowseQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                        e.preventDefault();
                      }
                    }}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="search"
                    placeholder={
                      isSteam
                        ? t("搜索名称，或粘贴单品 / 合集链接…")
                        : tf("搜索{noun}名称，或粘贴链接…", { noun })
                    }
                    className="flex-1 text-[13px] [&::-webkit-search-cancel-button]:hidden"
                  />
                  {(browseQuery || submittedQuery) && (
                    <button
                      type="button"
                      aria-label={t("清空搜索")}
                      title={t("清空搜索")}
                      onClick={() => {
                        setBrowseQuery("");
                        if (submittedQuery !== "") {
                          setSubmittedQuery("");
                          setBrowsePage(1);
                        }
                      }}
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[#8A90A6] transition-colors hover:bg-[#E7EAF5] hover:text-[#14161F] ${focusRing}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={catalogLoading && catalogItems !== null}
                    className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md bg-white px-3 text-[13px] font-medium shadow-[0_1px_4px_rgba(20,22,31,0.12)] transition-[color,transform] hover:text-[#2B3AE8] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 ${
                      isResolveDraft ? "text-[#2B3AE8]" : "text-[#14161F]"
                    } ${focusRing}`}
                  >
                    {catalogLoading && catalogItems !== null && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {isResolveDraft ? t("解析") : t("搜索")}
                  </button>
                </form>
              </search>
            </div>
          )
        }
        footer={
          inBrowseDetail && detailTargetId ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div>
                {detailItem?.sourceUrl && (
                  <a
                    href={detailItem.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6075] hover:text-[#2B3AE8] ${focusRing}`}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {t("查看")}{isSteam ? t("工坊主页") : tf("{noun}主页", { noun })}
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <Button variant="ghost" onClick={() => setDetailTargetId(null)}>
                  {t("返回列表")}
                </Button>
                {stagedMap.has(detailTargetId) ? (
                  <Button variant="danger" onClick={() => removeAddon(detailTargetId)}>
                    {t("移除")}
                  </Button>
                ) : (
                  <Button
                    variant={dirty ? "secondary" : "primary"}
                    icon={<Plus className="h-4 w-4" />}
                    loading={stagingIds.has(detailTargetId)}
                    disabled={
                      detailLoading ||
                      stagingIds.has(detailTargetId) ||
                      detailNoCompatibleVersion
                    }
                    onClick={() => {
                      if (detailItem) {
                        void stagePackages([detailItem]);
                      }
                    }}
                  >
                    {t("添加")}
                  </Button>
                )}
                {dirty && (
                  <Button
                    variant="primary"
                    loading={isUpdating}
                    onClick={() => void handleSave()}
                  >
                    {t("保存更改 (")}{changedCount})
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-[#5B6075]">
                {!resolvedMode && !catalogError && catalogTotal > 0 && (
                  <>
                    <IconButton
                      label={t("上一页")}
                      disabled={browsePage <= 1 || catalogLoading}
                      onClick={() => setBrowsePage((p) => Math.max(1, p - 1))}
                      className="h-8 w-8"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </IconButton>
                    <span className="tabular-nums">
                      {t("第")} {browsePage} / {totalPages} {t("页（共")} {catalogTotal.toLocaleString(getWebLocale() === "en" ? "en-US" : "zh-CN")} {t("项）")}
                    </span>
                    <IconButton
                      label={t("下一页")}
                      disabled={browsePage >= totalPages || catalogLoading}
                      onClick={() => setBrowsePage((p) => p + 1)}
                      className="h-8 w-8"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </IconButton>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <Button variant="ghost" onClick={closeBrowseModal}>
                  {t("关闭")}
                </Button>
                {dirty && (
                  <Button
                    variant="primary"
                    loading={isUpdating}
                    onClick={() => void handleSave()}
                  >
                    {t("保存更改 (")}{changedCount})
                  </Button>
                )}
              </div>
            </div>
          )
        }
      >
        {inBrowseDetail ? (
          <AddonDetailBody
            item={detailItem}
            loading={detailLoading}
            noun={noun}
            idLabel={idLabel}
            installedIds={new Set(activeStagedAddons.map((a) => a.package))}
            pinnedVersion={detailStaged?.version}
            versionOptions={detailVersionOptions}
            compatibilityWarning={detailCompatWarning}
            onSelectVersion={
              detailTargetId ? (v) => updateAddonVersion(detailTargetId, v) : undefined
            }
          />
        ) : catalogLoading && catalogItems === null ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[104px] w-full rounded-2xl" />
            ))}
          </div>
        ) : catalogError ? (
          <div className="flex min-h-full flex-col items-center justify-center px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#14161F]">
              {isSteam ? t("暂时无法加载创意工坊列表") : tf("暂时无法加载{noun}列表", { noun })}
            </p>
            <p className="mt-1 max-w-[36ch] break-words text-xs leading-relaxed text-[#5B6075]">
              {catalogError}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={catalogLoading}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => setCatalogReloadSeq((n) => n + 1)}
              >
                {t("重新加载")}
              </Button>
              {submittedQuery && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setBrowseQuery("");
                    setSubmittedQuery("");
                    setBrowsePage(1);
                  }}
                >
                  {t("清空搜索")}
                </Button>
              )}
            </div>
          </div>
        ) : !catalogItems?.length ? (
          <div className={isSteam && !submittedQuery ? "py-1" : "flex min-h-full flex-col items-center justify-center text-center"}>
            {isSteam && !submittedQuery ? (
              <div className="space-y-4">
                <div className="rounded-2xl bg-[#F7F8FC] p-4 sm:p-5">
                  <div className="text-sm font-semibold text-[#14161F]">
                    {t("粘贴创意工坊链接或数字 ID 添加")}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#5B6075]">
                    {t("支持单品链接、合集链接或纯数字 ID（如 2804469978），无需配置密钥即可直接解析安装")}
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (browseQuery.trim()) {
                        setSubmittedQuery(browseQuery.trim());
                        setBrowsePage(1);
                      }
                    }}
                    className="mt-3.5 flex items-center gap-2"
                  >
                    <Input
                      value={browseQuery}
                      onChange={(e) => setBrowseQuery(e.target.value)}
                      placeholder={t("粘贴工坊链接或数字 ID，如 2804469978")}
                      className="min-w-0 flex-1"
                    />
                    <Button type="submit" variant="primary" className="shrink-0">
                      {t("解析")}
                    </Button>
                  </form>
                </div>

                <div className="flex flex-col gap-2.5 rounded-2xl border border-[#E3E6F2] bg-white px-4 py-3 text-xs text-[#5B6075] sm:flex-row sm:items-center sm:justify-between">
                  <span>{t("未配置 Steam Web API 密钥时暂不支持关键词搜索与热门榜单浏览。")}</span>
                  <ConfirmDialog
        open={archiveWorldOpen}
        onClose={() => {
          if (!archivingWorld) setArchiveWorldOpen(false);
        }}
        title={t("归档当前世界并重新开图？")}
        body={t("系统会先停止服务器（如运行中），将 Worlds/ 目录下现有世界文件（.wld / .twld / .bak）安全移至 Worlds/archive-<时间戳>/ 归档保存，随后自动启动并按当前已安装模组生成全新世界。旧存档不会被删除，随时可在文件管理中找回。")}
        confirmLabel={t("确认归档并重开图")}
        loading={archivingWorld}
        onConfirm={() => void handleArchiveWorldsAndRecreate()}
      />
      {isAdmin && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="shrink-0 self-start sm:self-auto"
                      onClick={() => setProxyModalOpen(true)}
                    >
                      {t("立即配置密钥")}
                    </Button>
                  )}
                </div>
              </div>
            ) : isModIOUnconfigured ? (
              <div className="space-y-4 py-1 text-left">
                <div className="rounded-2xl bg-[#F7F8FC] p-4 sm:p-5">
                  <div className="text-sm font-semibold text-[#14161F]">
                    {t("尚未配置 mod.io API 密钥")}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#5B6075]">
                    {t("浏览与下载 mod.io 官方模组需要配置 API 密钥（服务端环境变量")}{" "}
                    <Mono>GP_ADDON_MIRROR_MODIO_API_KEY</Mono> {t("/ 上游凭证）。在此之前，你可以先切换使用无需密钥的「Thunderstore 模组」源。")}
                  </p>
                </div>
                <div className="flex flex-col gap-2.5 rounded-2xl border border-[#E3E6F2] bg-white px-4 py-3 text-xs text-[#5B6075] sm:flex-row sm:items-center sm:justify-between">
                  <span>{t("管理员可在「镜像设置」中为 mod.io 上游填写 API 密钥。")}</span>
                  <ConfirmDialog
        open={archiveWorldOpen}
        onClose={() => {
          if (!archivingWorld) setArchiveWorldOpen(false);
        }}
        title={t("归档当前世界并重新开图？")}
        body={t("系统会先停止服务器（如运行中），将 Worlds/ 目录下现有世界文件（.wld / .twld / .bak）安全移至 Worlds/archive-<时间戳>/ 归档保存，随后自动启动并按当前已安装模组生成全新世界。旧存档不会被删除，随时可在文件管理中找回。")}
        confirmLabel={t("确认归档并重开图")}
        loading={archivingWorld}
        onConfirm={() => void handleArchiveWorldsAndRecreate()}
      />
      {isAdmin && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="shrink-0 self-start sm:self-auto"
                      onClick={() => setProxyModalOpen(true)}
                    >
                      {t("立即配置密钥")}
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <p className="text-sm text-[#5B6075]">{t("未找到匹配的")}{noun}{t("，请更换关键词或链接重试。")}</p>
                {submittedQuery && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="mt-3"
                    onClick={() => {
                      setBrowseQuery("");
                      setSubmittedQuery("");
                      setBrowsePage(1);
                    }}
                  >
                    {t("返回列表")}
                  </Button>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {resolvedMode && catalogItems.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#F7F8FC] px-4 py-2.5 text-xs text-[#3D4258]">
                <span>{t("已解析到")} {catalogItems.length} {t("项")}{noun}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => void stagePackages(catalogItems)}
                >
                  {t("全部添加")}
                </Button>
              </div>
            )}

            <div
              className={`grid grid-cols-1 gap-3 transition-opacity duration-150 sm:grid-cols-2 ${
                catalogLoading ? "pointer-events-none opacity-55" : "opacity-100"
              }`}
            >
              {catalogItems.map((item) => {
                const cleanId = normalizePackageId(item.package, isSteam);
                const added = stagedMap.has(cleanId);
                const cardSummary = distinctSummary(item.title, item.summary);
                return (
                  <div
                    key={item.package}
                    className="flex min-h-[104px] items-start justify-between gap-3 rounded-2xl border border-[#EEF0F7] bg-[#FAFBFD] p-3.5 transition-colors hover:border-[#D5DAEE] hover:bg-white"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <AddonThumb
                        src={item.iconUrl}
                        title={item.title}
                        size="h-12 w-12"
                        inModal
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setDetailTargetId(cleanId)}
                          className={`block max-w-full truncate text-left text-sm font-semibold text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                        >
                          {item.title}
                        </button>
                        {cardSummary && (
                          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[#5B6075]">
                            {cardSummary}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums text-[#8A90A6]">
                          {item.author && <span>{item.author}</span>}
                          {item.downloads ? (
                            <span>
                              {formatCompactCount(item.downloads)} {isSteam ? t("订阅") : t("下载")}
                            </span>
                          ) : null}
                          {item.sizeBytes ? <span>{formatBytes(item.sizeBytes)}</span> : null}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 pt-0.5">
                      {added ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Check className="h-3.5 w-3.5 text-[#1F9D55]" />}
                          onClick={() => removeAddon(cleanId)}
                        >
                          {t("已添加")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Plus className="h-3.5 w-3.5" />}
                          loading={stagingIds.has(cleanId)}
                          disabled={stagingIds.has(cleanId)}
                          onClick={() => void stagePackages([item])}
                        >
                          {t("添加")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal>

      {/* Standalone Detail & Version Switch Modal (opened from installed table) */}
      <Modal
        open={!browseOpen && Boolean(detailTargetId)}
        onClose={() => setDetailTargetId(null)}
        width="max-w-2xl h-[min(660px,84dvh)]"
        title={detailItem?.title || detailStaged?.title || detailTargetId || tf("{noun}详情", { noun })}
        description={detailMetaLine || undefined}
        footer={
          detailTargetId ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div>
                {detailItem?.sourceUrl && (
                  <a
                    href={detailItem.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6075] hover:text-[#2B3AE8] ${focusRing}`}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {t("查看")}{isSteam ? t("工坊主页") : tf("{noun}主页", { noun })}
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={() => setDetailTargetId(null)}>
                  {t("关闭")}
                </Button>
                {stagedMap.has(detailTargetId) ? (
                  <Button
                    variant="danger"
                    onClick={() => {
                      removeAddon(detailTargetId);
                      setDetailTargetId(null);
                    }}
                  >
                    {t("移除")}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    icon={<Plus className="h-4 w-4" />}
                    loading={stagingIds.has(detailTargetId)}
                    disabled={
                      detailLoading ||
                      stagingIds.has(detailTargetId) ||
                      detailNoCompatibleVersion
                    }
                    onClick={() => {
                      if (detailItem) {
                        void stagePackages([detailItem]).then((n) => {
                          if (n > 0) setDetailTargetId(null);
                        });
                      }
                    }}
                  >
                    {t("添加")}
                  </Button>
                )}
                {dirty && (
                  <Button
                    variant="primary"
                    loading={isUpdating}
                    onClick={() => void handleSave()}
                  >
                    {t("保存更改 (")}{changedCount})
                  </Button>
                )}
              </div>
            </div>
          ) : undefined
        }
      >
        <AddonDetailBody
          item={detailItem}
          loading={detailLoading}
          noun={noun}
          idLabel={idLabel}
          hideTitle
          installedIds={new Set(activeStagedAddons.map((a) => a.package))}
          pinnedVersion={detailStaged?.version}
          versionOptions={detailVersionOptions}
          compatibilityWarning={detailCompatWarning}
          onSelectVersion={
            detailTargetId ? (v) => updateAddonVersion(detailTargetId, v) : undefined
          }
        />
      </Modal>

      <ArtifactLogModal
        open={!!logArtifact}
        onClose={() => setLogArtifactId(null)}
        artifact={logArtifact}
        title={
          logArtifact
            ? hydratedMap[logArtifact.spec.package]?.title || logArtifact.spec.package
            : undefined
        }
        token={token}
      />

      {(() => {
        const configAddon = configTargetPkg ? (stagedMap.get(configTargetPkg) ?? null) : null;
        const configPkgMeta = configAddon ? hydratedMap[configAddon.package] : undefined;
        const configArtifact = configAddon
          ? artifactMap.get(`${configAddon.package}@${configAddon.version}`)
          : undefined;
        return (
          <AddonConfigModal
            open={!!configTargetPkg && !!configAddon}
            onClose={() => setConfigTargetPkg(null)}
            instName={inst.metadata.name}
            running={running}
            noun={noun}
            addon={configAddon}
            pkgMeta={configPkgMeta}
            artifact={configArtifact}
            isAdmin={isAdmin}
            retrying={!!configArtifact && retryingCoord === configArtifact.metadata.name}
            onResyncArtifact={isAdmin ? retryFailedArtifact : undefined}
            onSaveSchemaConfig={handleSaveSchemaConfig}
            savingSchema={isUpdating}
          />
        );
      })()}
      <ConfirmDialog
        open={!!confirmRetryArt}
        onClose={() => {
          if (!retryingCoord) setConfirmRetryArt(null);
        }}
        title={tf("确认重新下载{noun}包", { noun })}
        body={
          confirmRetryArt
            ? tf("将重新同步“{package}”到对象存储镜像库，若本地缓存不可用则会从上游重新下载，是否继续？", { package: confirmRetryArt.spec.package })
            : ""
        }
        confirmLabel={t("确认重新下载")}
        loading={!!confirmRetryArt && retryingCoord === confirmRetryArt.metadata.name}
        onConfirm={async () => {
          if (!confirmRetryArt) return;
          const target = confirmRetryArt;
          await retryFailedArtifact(target);
          setConfirmRetryArt(null);
        }}
      />
      <ConfirmDialog
        open={archiveWorldOpen}
        onClose={() => {
          if (!archivingWorld) setArchiveWorldOpen(false);
        }}
        title={t("归档当前世界并重新开图？")}
        body={t("系统会先停止服务器（如运行中），将 Worlds/ 目录下现有世界文件（.wld / .twld / .bak）安全移至 Worlds/archive-<时间戳>/ 归档保存，随后自动启动并按当前已安装模组生成全新世界。旧存档不会被删除，随时可在文件管理中找回。")}
        confirmLabel={t("确认归档并重开图")}
        loading={archivingWorld}
        onConfirm={() => void handleArchiveWorldsAndRecreate()}
      />
      {isAdmin && (
        <DownloadProxyModal
          open={proxyModalOpen}
          onClose={() => setProxyModalOpen(false)}
          onSaved={() => setCatalogReloadSeq((n) => n + 1)}
        />
      )}
    </>
  );
}
