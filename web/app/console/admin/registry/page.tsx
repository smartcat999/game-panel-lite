"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpCircle,
  Layers,
  Loader2,
  Package as PackageIcon,
  Plus,
  RefreshCw,
  FileText as LogIcon,
  Search,
  Settings,
  Square,
  Trash2,
} from "lucide-react";
import { useConsole } from "../../../console/ConsoleProvider";
import { ArtifactLogModal } from "../../../components/console/admin/ArtifactLogModal";
import { DownloadProxyModal } from "../../../components/console/admin/DownloadProxyModal";
import {
  PackageGroup,
  RegistryVersionModal,
  artifactStageShortLabel,
  formatAddonVersion,
  formatByteValue,
  humanizeSyncError,
  isFloatingVersionAlias,
} from "../../../components/console/admin/RegistryVersionModal";
import { gameCover } from "../../../console/lib/presets";
import { patchUrlParams, readUrlEnum, readUrlParam } from "../../../console/lib/urlState";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  type MenuItem,
  Modal,
  Mono,
  MoreMenu,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
} from "../../../components/console/ui";
import { formatBytes } from "../../../console/lib/format";
import { errorMessage } from "../../../console/lib/session";
import type {
  AppItem,
  KubeList,
  PlatformSettingItem,
  RegistryArtifact,
  RegistryInfoResponse,
  RegistryPackage,
  RegistryRepository,
  RegistrySettingSpec,
  RegistryUpstream,
} from "../../../console/lib/types";
import { subscribeResourceWatch } from "../../../console/lib/ws";
import { useWebI18n } from "../../../lib/i18n";

type CategoryFilter = "all" | "game" | "mod";
type StatusFilter = "all" | "syncing" | "failed" | "ready";
type PrePullKind = "game" | "mod";

const PAGE_SIZE = 15;
const AUTO_PREWARM_ANNOTATION = "core.gamepanel.io/auto-prewarm-defaults";
const LEGACY_SERVER_SUFFIX_RE = /\s*(\u670d\u52a1\u7aef|\u521b\u610f\u5de5\u574a|\u63d2\u4ef6\u5e93|\u6a21\u7ec4\u5e93)$/i;

interface RegistryPageSnapshot {
  groupedPackages: RegistryPackage[];
  totalFiltered: number;
  summary: RegistryInfoResponse | null;
  repos: RegistryRepository[];
  upstreams: RegistryUpstream[];
  registrySetting: RegistrySettingSpec | null;
}

let registrySWR: RegistryPageSnapshot | null = null;

function parseAddonInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const idMatch = trimmed.match(/[?&]id=(\d{5,12})/);
  if (idMatch) return idMatch[1];
  const modrinthMatch = trimmed.match(/modrinth\.com\/(?:mod|plugin|datapack)\/([^/?#]+)/i);
  if (modrinthMatch) return modrinthMatch[1];
  const tsMatch = trimmed.match(/thunderstore\.io\/(?:c\/[^/]+\/p|package)\/([^/?#]+)\/([^/?#]+)/i);
  if (tsMatch) return `${tsMatch[1]}-${tsMatch[2]}`;
  const umodPluginMatch = trimmed.match(/umod\.org\/plugins\/([^\s,;/?#"<>]+)/i);
  if (umodPluginMatch) return umodPluginMatch[1].replace(/\.(json|cs)$/i, "");
  const umodGameMatch = trimmed.match(/umod\.org\/games\/([^\s,;/?#"<>]+)/i);
  if (umodGameMatch) return `oxide-${umodGameMatch[1].replace(/\.json$/i, "").toLowerCase()}`;
  const ficsitMatch = trimmed.match(/ficsit\.app\/mod\/([^\s,;/?#"<>]+)/i);
  if (ficsitMatch) return ficsitMatch[1];
  const modioMatch = trimmed.match(/mod\.io\/g\/[^/?#]+\/m\/([^\s,;/?#"<>]+)/i);
  if (modioMatch) return modioMatch[1];
  const ghMatch = trimmed.match(/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)/i);
  if (ghMatch) {
    const owner = ghMatch[1];
    const repo = ghMatch[2].replace(/\.git$/i, "");
    if (owner.toLowerCase() === "roflmuffin" && repo.toLowerCase() === "counterstrikesharp") {
      return "counterstrikesharp";
    }
    return `${owner}--${repo}`;
  }
  return trimmed;
}

function appHasAddonRepo(app: AppItem | undefined, repo: string): boolean {
  if (!app?.addonBinding || !repo) return false;
  if (app.addonBinding.repository === repo) return true;
  return (app.addonBinding.additional || []).some((sub) => sub.repository === repo);
}

function cleanRepoDisplayTitle(repo?: RegistryRepository, fallback?: string): string {
  const raw = (repo?.spec.displayName || fallback || "").trim();
  return raw.replace(LEGACY_SERVER_SUFFIX_RE, "").trim();
}

function isStaleArtifactVersion(existing: RegistryArtifact, incoming: RegistryArtifact): boolean {
  if (existing.metadata.uid && incoming.metadata.uid && existing.metadata.uid !== incoming.metadata.uid) {
    return false;
  }
  const curRV = Number(existing.metadata.resourceVersion || 0);
  const nextRV = Number(incoming.metadata.resourceVersion || 0);
  if (curRV > 0 && nextRV > 0 && nextRV !== curRV) {
    return nextRV < curRV;
  }
  const curSV = Number(existing.metadata.statusVersion || 0);
  const nextSV = Number(incoming.metadata.statusVersion || 0);
  return curSV > 0 && nextSV > 0 && nextSV < curSV;
}

export default function AdminRegistryPage() {
  const { apps, tenants, token, apiFetch, toast, capabilities } = useConsole();
  const { locale, t, tf } = useWebI18n();
  const hasPrewarm = Boolean(capabilities.features.prewarm);
  const [repos, setRepos] = useState<RegistryRepository[]>(() => registrySWR?.repos || []);
  const [groupedPackages, setGroupedPackages] = useState<RegistryPackage[]>(
    () => registrySWR?.groupedPackages || [],
  );
  const [totalFiltered, setTotalFiltered] = useState<number>(
    () => registrySWR?.totalFiltered || 0,
  );
  const [infoSummary, setInfoSummary] = useState<RegistryInfoResponse | null>(
    () => registrySWR?.summary || null,
  );
  const [upstreams, setUpstreams] = useState<RegistryUpstream[]>(
    () => registrySWR?.upstreams || [],
  );
  const [registrySetting, setRegistrySetting] = useState<RegistrySettingSpec | null>(
    () => registrySWR?.registrySetting || null,
  );
  const [loading, setLoading] = useState<boolean>(() => !registrySWR);

  const isExternalRegistry =
    (registrySetting?.mode || capabilities.registryMode) === "external";
  const externalSourceLabel = useMemo(() => {
    const authMode = registrySetting?.authMode;
    const ep = (registrySetting?.endpoint || "").trim();
    if (authMode === "cloudBinding") return t("云端镜像站");
    if (!ep) return t("外部镜像站");
    try {
      return new URL(ep).host || ep;
    } catch {
      return ep;
    }
  }, [registrySetting, t]);

  const [category, setCategory] = useState<CategoryFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [appFilter, setAppFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [initialRepoFilter, setInitialRepoFilter] = useState("");
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 220);
    return () => clearTimeout(timer);
  }, [query]);

  const [proxyModalOpen, setProxyModalOpen] = useState(false);
  const [prePullOpen, setPrePullOpen] = useState(false);
  const [prePullAppName, setPrePullAppName] = useState("");
  const [prePullKind, setPrePullKind] = useState<PrePullKind>("game");
  const [prePullVersion, setPrePullVersion] = useState("");
  const [prePullCustomVersion, setPrePullCustomVersion] = useState("");
  const [prePullAvailableVersions, setPrePullAvailableVersions] = useState<string[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [prePullAddonInput, setPrePullAddonInput] = useState("");
  const [prePullBusy, setPrePullBusy] = useState(false);

  const [busyCoord, setBusyCoord] = useState<string | null>(null);
  const [hydratingCoord, setHydratingCoord] = useState<string | null>(null);
  const [cleaningTarget, setCleaningTarget] = useState<{
    artifactNames: string[];
    label: string;
  } | null>(null);
  const [cleanBusy, setCleanBusy] = useState(false);
  const [logArtifactName, setLogArtifactName] = useState<string | null>(null);
  const [pageTransitioning, setPageTransitioning] = useState(false);
  const pageReqSeqRef = useRef(0);
  const hasItemsRef = useRef(groupedPackages.length > 0);
  hasItemsRef.current = groupedPackages.length > 0;

  const repoByName = useMemo(() => {
    const m = new Map<string, RegistryRepository>();
    for (const r of repos) m.set(r.metadata.name, r);
    return m;
  }, [repos]);

  const appByRepo = useMemo(() => {
    const m = new Map<string, AppItem>();
    for (const a of apps) {
      if (a.serverBinding?.repository) m.set(a.serverBinding.repository, a);
      if (a.addonBinding?.repository) m.set(a.addonBinding.repository, a);
      for (const sub of a.addonBinding?.additional || []) {
        if (sub.repository) m.set(sub.repository, a);
      }
    }
    return m;
  }, [apps]);

  const selectedAppReposKey = useMemo(() => {
    if (appFilter === "all") {
      return initialRepoFilter || "";
    }
    const app = apps.find((a) => a.metadata.name === appFilter);
    if (!app) return appFilter;
    const set = new Set<string>();
    if (app.serverBinding?.repository) set.add(app.serverBinding.repository);
    if (app.addonBinding?.repository) set.add(app.addonBinding.repository);
    for (const sub of app.addonBinding?.additional || []) {
      if (sub.repository) set.add(sub.repository);
    }
    return set.size > 0 ? Array.from(set).sort().join(",") : appFilter;
  }, [appFilter, initialRepoFilter, apps]);

  const loadInfoSummary = useCallback(async () => {
    try {
      const res = await apiFetch("/apis/registry.gamepanel.io/v1/info");
      if (!res.ok) return;
      const json = (await res.json()) as RegistryInfoResponse;
      setInfoSummary(json);
      if (registrySWR) registrySWR.summary = json;
    } catch {
      // silent summary refresh
    }
  }, [apiFetch]);

  const loadAuxMetadata = useCallback(async () => {
    const repoPromise = apiFetch("/apis/registry.gamepanel.io/v1/repositories?limit=200");
    const upPromise = apiFetch("/apis/registry.gamepanel.io/v1/upstreams?limit=200");
    const regSetPromise = apiFetch("/apis/core.gamepanel.io/v1/settings/registry");

    void regSetPromise
      .then(async (res) => {
        if (!res.ok) return;
        const json = (await res.json()) as PlatformSettingItem;
        if (json.registry) {
          setRegistrySetting(json.registry);
          if (registrySWR) registrySWR.registrySetting = json.registry;
        }
      })
      .catch(() => {});

    void repoPromise
      .then(async (res) => {
        if (!res.ok) return;
        const json = (await res.json()) as KubeList<RegistryRepository>;
        const items = json.items || [];
        setRepos(items);
        if (registrySWR) registrySWR.repos = items;
      })
      .catch(() => {});

    void upPromise
      .then(async (res) => {
        if (!res.ok) return;
        const json = (await res.json()) as KubeList<RegistryUpstream>;
        const items = json.items || [];
        setUpstreams(items);
        if (registrySWR) registrySWR.upstreams = items;
      })
      .catch(() => {});
  }, [apiFetch]);

  const loadData = useCallback(
    async (silent = false) => {
      const seq = ++pageReqSeqRef.current;
      const isCold = !silent && !registrySWR && !hasItemsRef.current;
      if (isCold) {
        setLoading(true);
      } else if (!silent) {
        setPageTransitioning(true);
      }
      try {
        const params = new URLSearchParams();
        params.set("fieldSelector", "cached=true");
        params.set("grouped", "true");
        params.set("limit", String(PAGE_SIZE));
        params.set("offset", String(Math.max(0, (page - 1) * PAGE_SIZE)));
        if (category !== "all") params.set("category", category);
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (selectedAppReposKey) params.set("repositories", selectedAppReposKey);
        if (debouncedQuery) params.set("q", debouncedQuery);

        const pkgRes = await apiFetch(
          `/apis/registry.gamepanel.io/v1/packages?${params.toString()}`,
        );
        if (seq !== pageReqSeqRef.current) return;
        if (!pkgRes.ok) throw new Error(await errorMessage(pkgRes, t("加载镜像缓存列表失败")));

        const pkgJson = (await pkgRes.json()) as KubeList<RegistryPackage>;
        const nextItems = pkgJson.items || [];
        const nextTotal = pkgJson.metadata?.totalCount ?? nextItems.length;

        setGroupedPackages(nextItems);
        setTotalFiltered(nextTotal);

        const isDefaultView =
          page === 1 &&
          category === "all" &&
          statusFilter === "all" &&
          !selectedAppReposKey &&
          !debouncedQuery;
        if (isDefaultView) {
          registrySWR = {
            groupedPackages: nextItems,
            totalFiltered: nextTotal,
            summary: registrySWR?.summary ?? null,
            repos: registrySWR?.repos || [],
            upstreams: registrySWR?.upstreams || [],
            registrySetting: registrySWR?.registrySetting || null,
          };
        }
      } catch (e) {
        if (seq === pageReqSeqRef.current && !silent) {
          toast("error", e instanceof Error ? e.message : t("加载镜像站数据失败"));
        }
      } finally {
        if (seq === pageReqSeqRef.current) {
          setLoading(false);
          setPageTransitioning(false);
        }
      }
    },
    [apiFetch, toast, page, category, statusFilter, selectedAppReposKey, debouncedQuery, t],
  );

  const refreshRepoMetadata = useCallback(
    async (repository: string) => {
      try {
        await apiFetch(
          `/apis/registry.gamepanel.io/v1/packages?fieldSelector=${encodeURIComponent("cached=true,refresh=true")}&repository=${encodeURIComponent(repository)}&limit=50`,
        );
        await loadData(true);
      } catch {
        // silent metadata refresh
      }
    },
    [apiFetch, loadData],
  );

  useEffect(() => {
    void loadAuxMetadata();
    void loadInfoSummary();
  }, [loadAuxMetadata, loadInfoSummary]);

  useEffect(() => {
    void loadData(Boolean(registrySWR) && !hasItemsRef.current);
  }, [loadData]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromUrl = () => {
      setSelectedGroupKey(readUrlParam("item"));
      setCategory(readUrlEnum<CategoryFilter>("category", ["all", "game", "mod"], "all"));
      setStatusFilter(
        readUrlEnum<StatusFilter>("status", ["all", "syncing", "failed", "ready"], "all"),
      );
      const appParam = readUrlParam("app");
      const repoParam = readUrlParam("repo");
      if (appParam) {
        setAppFilter(appParam);
        setInitialRepoFilter("");
      } else if (repoParam) {
        setAppFilter("all");
        setInitialRepoFilter(repoParam);
      } else {
        setAppFilter("all");
        setInitialRepoFilter("");
      }
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => {
      window.removeEventListener("popstate", syncFromUrl);
    };
  }, []);

  const changeCategory = useCallback((next: CategoryFilter) => {
    setCategory(next);
    setPage(1);
    patchUrlParams({ category: next === "all" ? null : next });
  }, []);

  const changeStatusFilter = useCallback((next: StatusFilter) => {
    setStatusFilter(next);
    setPage(1);
    patchUrlParams({ status: next === "all" ? null : next });
  }, []);

  const changeAppFilter = useCallback((next: string) => {
    setAppFilter(next);
    setInitialRepoFilter("");
    setPage(1);
    patchUrlParams({ app: next === "all" ? null : next, repo: null });
  }, []);

  const selectGroup = useCallback((key: string | null) => {
    setSelectedGroupKey(key);
    patchUrlParams({ item: key }, { mode: "push" });
  }, []);

  useEffect(() => {
    if (!initialRepoFilter || appByRepo.size === 0) return;
    const matched = appByRepo.get(initialRepoFilter);
    if (matched) {
      setAppFilter(matched.metadata.name);
      setInitialRepoFilter("");
    }
  }, [initialRepoFilter, appByRepo]);

  // 100% WebSocket Watch subscription for artifacts (zero HTTP polling)
  useEffect(() => {
    if (!token) return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    const schedulePageRefresh = () => {
      if (refreshTimer !== null) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void loadData(true);
        void loadInfoSummary();
      }, 400);
    };

    const stopWatch = subscribeResourceWatch<RegistryArtifact>({
      path: "/apis/registry.gamepanel.io/v1/artifacts",
      token,
      onReconnect: () => {
        void loadData(true);
        void loadInfoSummary();
      },
      onEvent: (ev) => {
        const obj = ev?.object;
        const name = obj?.metadata?.name;
        if (!name) return;

        if (ev.type === "DELETED") {
          setGroupedPackages((prev) =>
            prev
              .map((p) => ({
                ...p,
                cachedArtifacts: (p.cachedArtifacts || []).filter(
                  (a) => a.metadata.name !== name,
                ),
              }))
              .filter((p) => (p.cachedArtifacts || []).length > 0),
          );
          schedulePageRefresh();
          return;
        }

        if (ev.type === "ADDED" || ev.type === "MODIFIED") {
          const groupKey = `${obj.spec.repository}.${obj.spec.package}`;
          let matchedOnPage = false;
          setGroupedPackages((prev) =>
            prev.map((pkg) => {
              if (`${pkg.repository}.${pkg.package}` !== groupKey) return pkg;
              matchedOnPage = true;
              const list = [...(pkg.cachedArtifacts || [])];
              const idx = list.findIndex((a) => a.metadata.name === name);
              if (idx === -1) {
                list.unshift(obj);
              } else if (!isStaleArtifactVersion(list[idx], obj)) {
                list[idx] = obj;
              }
              return { ...pkg, cachedArtifacts: list };
            }),
          );
          if (!matchedOnPage || ev.type === "ADDED" || obj.status?.phase === "Ready") {
            schedulePageRefresh();
          }
        }
      },
    });

    return () => {
      stopWatch();
      if (refreshTimer !== null) {
        clearTimeout(refreshTimer);
      }
    };
  }, [token, loadData, loadInfoSummary]);

  const pagedGroups = useMemo<PackageGroup[]>(() => {
    const groups: PackageGroup[] = [];
    for (const pkgMeta of groupedPackages) {
      const rawList = (pkgMeta.cachedArtifacts || []).filter(
        (a) => !a.metadata.deletionTimestamp,
      );
      if (rawList.length === 0) continue;
      const sorted = [...rawList].sort((a, b) => {
        const aBusy =
          a.status?.phase === "Pending" || a.status?.phase === "Syncing"
            ? 0
            : a.status?.phase === "Failed"
              ? 1
              : 2;
        const bBusy =
          b.status?.phase === "Pending" || b.status?.phase === "Syncing"
            ? 0
            : b.status?.phase === "Failed"
              ? 1
              : 2;
        if (aBusy !== bBusy) return aBusy - bBusy;
        const ta = new Date(a.metadata.creationTimestamp || 0).getTime();
        const tb = new Date(b.metadata.creationTimestamp || 0).getTime();
        return tb - ta;
      });

      const primary = sorted[0];
      const repository = pkgMeta.repository || primary.spec.repository;
      const packageId = pkgMeta.package || primary.spec.package;
      const key = `${repository}.${packageId}`;
      const repo = repoByName.get(repository);
      const ownerApp = appByRepo.get(repository);
      const isGamePkg =
        repo?.spec.format === "server_package" ||
        (ownerApp?.serverBinding?.repository === repository &&
          !appHasAddonRepo(ownerApp, repository));
      const isLocalUpload = sorted.every(
        (art) =>
          repo?.spec.mode === "Hosted" ||
          Boolean(art.spec.descriptor && !art.spec.sourceURL),
      );
      const appName = ownerApp?.metadata.name || repository;
      const appLabel =
        (ownerApp?.displayName ? t(ownerApp.displayName) : "") ||
        t(cleanRepoDisplayTitle(repo, repository)) ||
        repository;

      const activeArtifact = sorted.find(
        (x) => x.status?.phase === "Pending" || x.status?.phase === "Syncing",
      );
      const failedArtifact = sorted.find((x) => x.status?.phase === "Failed");
      const readyArtifacts = sorted.filter((x) => x.status?.phase === "Ready");

      let overallPhase: PackageGroup["overallPhase"] = "Ready";
      if (activeArtifact) {
        overallPhase = "Syncing";
      } else if (failedArtifact) {
        overallPhase = "Failed";
      } else if (isLocalUpload) {
        overallPhase = "Local";
      }

      const seenDigests = new Set<string>();
      let groupSize = 0;
      for (const art of sorted) {
        const sz =
          art.status?.descriptor?.sizeBytes ?? art.spec.descriptor?.sizeBytes ?? 0;
        if (sz <= 0) continue;
        const digestKey =
          art.status?.descriptor?.digest ||
          art.spec.descriptor?.digest ||
          art.metadata.name;
        if (seenDigests.has(digestKey)) continue;
        seenDigests.add(digestKey);
        groupSize += sz;
      }
      if (groupSize === 0 && pkgMeta.sizeBytes && pkgMeta.sizeBytes > 0) {
        groupSize = pkgMeta.sizeBytes;
      }

      const latestVersion =
        readyArtifacts[0]?.spec.version || primary.spec.version || "latest";
      const title = isGamePkg ? appLabel : pkgMeta.title?.trim() || packageId;

      let subtitle = "";
      if (activeArtifact) {
        subtitle = tf("正在同步 {version} · {stage}", {
          version: activeArtifact.spec.version,
          stage: artifactStageShortLabel(activeArtifact),
        });
      } else if (failedArtifact) {
        subtitle = humanizeSyncError(failedArtifact.status?.message);
      } else if (isGamePkg) {
        subtitle = isLocalUpload
          ? t("本地上传安装包")
          : ownerApp?.tagline?.trim()
            ? t(ownerApp.tagline.trim())
            : t("官方发行版");
      } else {
        subtitle = tf("编号 {id}", { id: packageId });
      }

      const iconUrl = isGamePkg
        ? gameCover(ownerApp?.metadata.name || appName, ownerApp?.coverImage)
        : pkgMeta.iconUrl;

      const mergedAvailableVersions = Array.from(
        new Set([...(pkgMeta.availableVersions || []), ...(ownerApp?.versions || [])]),
      );
      const rawUpstreamLatest = (
        pkgMeta.availableVersions?.[0] ||
        pkgMeta.latestVersion ||
        ""
      ).trim();
      const upstreamNewerVersion =
        !isLocalUpload &&
        rawUpstreamLatest &&
        !isFloatingVersionAlias(rawUpstreamLatest) &&
        !sorted.some(
          (a) => a.spec.version === rawUpstreamLatest && a.status?.phase !== "Failed",
        )
          ? rawUpstreamLatest
          : undefined;

      const searchHaystack = [
        title,
        subtitle,
        appLabel,
        packageId,
        ...sorted.map((a) => a.spec.version),
        ...sorted.map((a) => a.metadata.name),
      ]
        .join(" ")
        .toLowerCase();

      groups.push({
        key,
        repository,
        packageId,
        repo,
        isGamePkg,
        isLocalUpload,
        appName,
        ownerAppName: ownerApp?.metadata.name,
        appLabel,
        title,
        subtitle,
        iconUrl,
        availableVersions: mergedAvailableVersions,
        recommendedVersion: ownerApp?.recommendedVersion,
        artifacts: sorted,
        artifactNames: sorted.map((x) => x.metadata.name),
        activeArtifact,
        failedArtifact,
        readyCount: readyArtifacts.length,
        totalSizeBytes: groupSize,
        latestVersion,
        upstreamNewerVersion,
        overallPhase,
        searchHaystack,
      });
    }
    return groups;
  }, [groupedPackages, repoByName, appByRepo, t, tf]);

  const selectedGroup = useMemo(
    () =>
      selectedGroupKey
        ? pagedGroups.find((g) => g.key === selectedGroupKey) || null
        : null,
    [pagedGroups, selectedGroupKey],
  );

  useEffect(() => {
    if (!loading && !pageTransitioning && selectedGroupKey && !selectedGroup) {
      selectGroup(null);
    }
  }, [loading, pageTransitioning, selectedGroupKey, selectedGroup, selectGroup]);

  const gameFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    const repoNames = new Set<string>(infoSummary?.cachedRepositories || []);
    for (const g of pagedGroups) repoNames.add(g.repository);
    for (const repository of repoNames) {
      const ownerApp = appByRepo.get(repository);
      const repo = repoByName.get(repository);
      const appName = ownerApp?.metadata.name || repository;
      const appLabel =
        (ownerApp?.displayName ? t(ownerApp.displayName) : "") ||
        t(cleanRepoDisplayTitle(repo, repository)) ||
        repository;
      map.set(appName, appLabel);
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, locale === "en" ? "en-US" : "zh-Hans-CN"));
  }, [infoSummary?.cachedRepositories, pagedGroups, appByRepo, repoByName, locale, t]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery]);

  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
  useEffect(() => {
    setPage((p) => Math.min(p, totalPages));
  }, [totalPages]);

  const totalPackageCount = infoSummary?.cachedPackageCount ?? totalFiltered;
  const totalSizeBytes = useMemo(() => {
    if (infoSummary && typeof infoSummary.totalSizeBytes === "number") {
      return infoSummary.totalSizeBytes;
    }
    return pagedGroups.reduce((acc, g) => acc + g.totalSizeBytes, 0);
  }, [infoSummary, pagedGroups]);

  const hasProxy = useMemo(
    () => upstreams.some((u) => Boolean(u.proxyURL?.trim())),
    [upstreams],
  );

  const autoPrewarmEnabled = useMemo(() => {
    const adminTenant = tenants.find((t) => t.metadata.name === "admin");
    return (
      (adminTenant?.metadata.annotations?.[AUTO_PREWARM_ANNOTATION] || "").toLowerCase() ===
      "true"
    );
  }, [tenants]);

  const prePullApps = useMemo(
    () =>
      apps.filter((a) => {
        const sRepo = a.serverBinding?.repository
          ? repoByName.get(a.serverBinding.repository)
          : undefined;
        const canGameProxy = Boolean(
          a.serverBinding?.repository &&
            a.serverBinding?.package &&
            sRepo?.spec.mode !== "Hosted",
        );
        const canModProxy = Boolean(a.addonBinding?.repository);
        return canGameProxy || canModProxy;
      }),
    [apps, repoByName],
  );

  const selectedPrePullApp = useMemo(
    () => prePullApps.find((a) => a.metadata.name === prePullAppName) || prePullApps[0],
    [prePullApps, prePullAppName],
  );

  const selectedAppSupportsGame = useMemo(() => {
    if (!selectedPrePullApp?.serverBinding?.repository || !selectedPrePullApp.serverBinding?.package) {
      return false;
    }
    const r = repoByName.get(selectedPrePullApp.serverBinding.repository);
    return r?.spec.mode !== "Hosted";
  }, [selectedPrePullApp, repoByName]);

  const selectedAppSupportsMod = Boolean(selectedPrePullApp?.addonBinding?.repository);

  const effectivePrePullKind: PrePullKind =
    prePullKind === "game" && !selectedAppSupportsGame && selectedAppSupportsMod
      ? "mod"
      : prePullKind === "mod" && !selectedAppSupportsMod && selectedAppSupportsGame
        ? "game"
        : prePullKind;

  const prePullKindItems = useMemo<Array<{ value: PrePullKind; label: string }>>(
    () => [
      ...(selectedAppSupportsGame ? [{ value: "game" as const, label: t("游戏版本") }] : []),
      ...(selectedAppSupportsMod ? [{ value: "mod" as const, label: t("模组") }] : []),
    ],
    [selectedAppSupportsGame, selectedAppSupportsMod, t],
  );

  useEffect(() => {
    if (!prePullOpen || !selectedPrePullApp) return;
    if (prePullKind === "game" && !selectedAppSupportsGame && selectedAppSupportsMod) {
      setPrePullKind("mod");
    } else if (prePullKind === "mod" && !selectedAppSupportsMod && selectedAppSupportsGame) {
      setPrePullKind("game");
    }
  }, [prePullOpen, selectedPrePullApp, prePullKind, selectedAppSupportsGame, selectedAppSupportsMod]);

  useEffect(() => {
    if (!prePullOpen || !selectedAppSupportsGame || !selectedPrePullApp?.serverBinding) {
      setLoadingVersions(false);
      setPrePullAvailableVersions([]);
      return;
    }
    const sRepo = selectedPrePullApp.serverBinding.repository;
    const sPkg = selectedPrePullApp.serverBinding.package;
    if (!sRepo || !sPkg) return;
    let cancelled = false;
    const fallbackVersions = selectedPrePullApp.versions || [];
    setLoadingVersions(true);
    setPrePullAvailableVersions(fallbackVersions);
    setPrePullVersion(selectedPrePullApp.recommendedVersion || fallbackVersions[0] || "");
    const coord = `${sRepo}.${sPkg}`;
    void (async () => {
      try {
        const res = await apiFetch(
          `/apis/registry.gamepanel.io/v1/packages/${encodeURIComponent(coord)}`,
        );
        if (!res.ok) return;
        const pkg = (await res.json()) as RegistryPackage;
        if (cancelled) return;
        const upstream = (pkg.availableVersions || []).filter(Boolean);
        const appVers = selectedPrePullApp.versions || [];
        const combined = Array.from(new Set([...appVers, ...upstream]));
        setPrePullAvailableVersions(combined);
        setPrePullVersion((prev) =>
          prev && (combined.includes(prev) || prev === "__custom__")
            ? prev
            : selectedPrePullApp.recommendedVersion || combined[0] || "",
        );
      } finally {
        if (!cancelled) setLoadingVersions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [prePullOpen, selectedAppSupportsGame, selectedPrePullApp, apiFetch]);

  function openPrePullModal(preferredAppName?: string) {
    const preferred =
      (preferredAppName
        ? prePullApps.find((a) => a.metadata.name === preferredAppName)
        : undefined) ||
      (appFilter !== "all"
        ? prePullApps.find((a) => a.metadata.name === appFilter)
        : undefined) ||
      prePullApps[0];
    setPrePullAppName(preferred?.metadata.name || "");
    const supportsGame = Boolean(
      preferred?.serverBinding?.repository &&
        repoByName.get(preferred.serverBinding.repository)?.spec.mode !== "Hosted",
    );
    setPrePullKind(supportsGame ? "game" : "mod");
    setPrePullVersion(preferred?.recommendedVersion || preferred?.versions?.[0] || "");
    setPrePullCustomVersion("");
    setPrePullAddonInput("");
    setPrePullOpen(true);
  }

  async function handlePrePull(e: FormEvent) {
    e.preventDefault();
    if (!selectedPrePullApp) return;

    let spec: { repository: string; package: string; version: string };
    if (effectivePrePullKind === "game") {
      const sb = selectedPrePullApp.serverBinding;
      const ver = (prePullVersion === "__custom__" ? prePullCustomVersion : prePullVersion).trim();
      if (!sb?.repository || !sb?.package || !ver) {
        toast("error", t("请选择或填写游戏版本号"));
        return;
      }
      spec = { repository: sb.repository, package: sb.package, version: ver };
    } else {
      const ab = selectedPrePullApp.addonBinding;
      const pkg = parseAddonInput(prePullAddonInput);
      if (!ab?.repository || !pkg) {
        toast("error", t("请输入模组编号 / 链接"));
        return;
      }
      spec = { repository: ab.repository, package: pkg, version: "latest" };
    }

    setPrePullBusy(true);
    try {
      const res = await apiFetch(`/apis/registry.gamepanel.io/v1/artifacts`, {
        method: "POST",
        body: JSON.stringify({
          metadata: {
            annotations: {
              "registry.gamepanel.io/retry-requested-at": new Date().toISOString(),
            },
          },
          spec,
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("添加资源失败")));
      toast("success", t("已加入镜像站拉取队列，正在后台同步"));
      setPrePullOpen(false);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("添加资源失败"));
    } finally {
      setPrePullBusy(false);
    }
  }

  async function handlePullGameVersion(group: PackageGroup, version: string) {
    const cleanVer = version.trim();
    if (!cleanVer) return;
    const coord = `${group.repository}.${group.packageId}.${cleanVer}`;
    setBusyCoord(coord);
    try {
      const res = await apiFetch(`/apis/registry.gamepanel.io/v1/artifacts`, {
        method: "POST",
        body: JSON.stringify({
          metadata: {
            annotations: {
              "registry.gamepanel.io/retry-requested-at": new Date().toISOString(),
            },
          },
          spec: {
            repository: group.repository,
            package: group.packageId,
            version: cleanVer,
          },
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("发起拉取失败")));
      toast(
        "success",
        tf("已将 {title} {version} 加入拉取队列", { title: group.title, version: cleanVer }),
      );
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("拉取失败"));
    } finally {
      setBusyCoord(null);
    }
  }

  async function handleRefreshArtifact(art: RegistryArtifact) {
    const coord = art.metadata.name;
    const repo = repoByName.get(art.spec.repository);
    const ownerApp = appByRepo.get(art.spec.repository);
    const isGamePkg =
      repo?.spec.format === "server_package" ||
      (ownerApp?.serverBinding?.repository === art.spec.repository &&
        !appHasAddonRepo(ownerApp, art.spec.repository));
    const isRetryable = art.status?.phase === "Failed" || art.status?.phase === "Cancelled";
    const latestTaskID = (art.status?.latestTaskID || "").trim();

    setBusyCoord(coord);
    try {
      const retryAt = new Date().toISOString();
      const res = isRetryable
        ? await apiFetch(`/apis/registry.gamepanel.io/v1/tasks`, {
            method: "POST",
            body: JSON.stringify({
              spec: latestTaskID
                ? { kind: "ArtifactSync", retryOf: latestTaskID }
                : { kind: "ArtifactSync", targetRef: { kind: "Artifact", name: coord } },
            }),
          })
        : await apiFetch(`/apis/registry.gamepanel.io/v1/artifacts`, {
            method: "POST",
            body: JSON.stringify({
              metadata: {
                annotations: {
                  "registry.gamepanel.io/retry-requested-at": retryAt,
                },
              },
              spec: {
                repository: art.spec.repository,
                package: art.spec.package,
                version: isGamePkg ? art.spec.version : "latest",
              },
            }),
          });
      if (!res.ok) throw new Error(await errorMessage(res, t("同步上游失败")));
      toast(
        "success",
        isRetryable ? t("已创建新的拉取任务并加入队列") : t("已触发上游版本校验与更新"),
      );
      void loadData(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("操作失败"));
    } finally {
      setBusyCoord(null);
    }
  }

  async function handleCancelArtifact(art: RegistryArtifact) {
    const taskID = (art.status?.activeTaskID || "").trim();
    if (!taskID) return;
    setBusyCoord(art.metadata.name);
    try {
      const res = await apiFetch(
        `/apis/registry.gamepanel.io/v1/tasks/${encodeURIComponent(taskID)}/state`,
        {
          method: "PUT",
          body: JSON.stringify({
            state: "Cancelled",
            reason: t("用户手动取消"),
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("取消任务失败")));
      toast("success", t("已发送取消请求"));
      void loadData(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("取消任务失败"));
    } finally {
      setBusyCoord(null);
    }
  }

  async function handleHydrateArtifact(coord: string) {
    setHydratingCoord(coord);
    try {
      const res = await apiFetch(
        `/apis/registry.gamepanel.io/v1/artifacts/${encodeURIComponent(coord)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            metadata: {
              annotations: {
                "registry.gamepanel.io/hydrate-requested-at": new Date().toISOString(),
              },
            },
          }),
        },
      );
      if (!res.ok) return;
      const hydrated = (await res.json()) as RegistryArtifact;
      setGroupedPackages((prev) =>
        prev.map((pkg) => ({
          ...pkg,
          cachedArtifacts: (pkg.cachedArtifacts || []).map((item) =>
            item.metadata.name === hydrated.metadata.name ? hydrated : item,
          ),
        })),
      );
    } catch {
      // keep existing metadata on silent hydration error
    } finally {
      setHydratingCoord((cur) => (cur === coord ? null : cur));
    }
  }

  async function handleUpdateToLatest(group: PackageGroup) {
    if (group.isGamePkg && group.upstreamNewerVersion) {
      await handlePullGameVersion(group, group.upstreamNewerVersion);
      return;
    }
    const coord = `${group.repository}.${group.packageId}.latest`;
    const primaryCoord = group.artifacts[0]?.metadata.name || coord;
    setBusyCoord(primaryCoord);
    try {
      const res = await apiFetch(`/apis/registry.gamepanel.io/v1/artifacts`, {
        method: "POST",
        body: JSON.stringify({
          metadata: {
            annotations: {
              "registry.gamepanel.io/retry-requested-at": new Date().toISOString(),
            },
          },
          spec: {
            repository: group.repository,
            package: group.packageId,
            version: "latest",
          },
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("检查更新失败")));
      const returned = (await res.json()) as RegistryArtifact;
      setGroupedPackages((prev) =>
        prev.map((pkg) => {
          if (`${pkg.repository}.${pkg.package}` !== group.key) return pkg;
          const list = [...(pkg.cachedArtifacts || [])];
          const idx = list.findIndex((a) => a.metadata.name === returned.metadata.name);
          if (idx >= 0) {
            list[idx] = returned;
          } else {
            list.unshift(returned);
          }
          return { ...pkg, cachedArtifacts: list };
        }),
      );
      const verLabel = formatAddonVersion(
        returned.spec.version || group.upstreamNewerVersion || "latest",
      );
      if (returned.status?.phase === "Ready") {
        toast(
          "info",
          tf("「{title}」当前已是最新版本（{version}）", {
            title: group.title,
            version: verLabel,
          }),
        );
      } else {
        toast("success", tf("发现新版本 {version}，已加入同步队列", { version: verLabel }));
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("操作失败"));
    } finally {
      setBusyCoord(null);
    }
  }

  async function confirmCleanTarget() {
    if (!cleaningTarget) return;
    setCleanBusy(true);
    try {
      await Promise.all(
        cleaningTarget.artifactNames.map(async (coord) => {
          const res = await apiFetch(
            `/apis/registry.gamepanel.io/v1/artifacts/${encodeURIComponent(coord)}`,
            { method: "DELETE" },
          );
          if (!res.ok && res.status !== 404) {
            throw new Error(await errorMessage(res, t("清理缓存文件失败")));
          }
        }),
      );
      toast("success", tf("已清理「{label}」的镜像缓存", { label: cleaningTarget.label }));
      setCleaningTarget(null);
      await Promise.all([loadData(true), loadInfoSummary()]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("清理失败"));
    } finally {
      setCleanBusy(false);
    }
  }

  const headerSubtitle = useMemo(() => {
    if (loading && pagedGroups.length === 0) {
      return t("正在加载镜像资源...");
    }
    const sizeText = totalSizeBytes > 0 ? formatBytes(totalSizeBytes) : "0 B";
    if (isExternalRegistry) {
      return tf("外部镜像站 · {source} · 共 {count} 项（{size}）", {
        source: externalSourceLabel,
        count: totalPackageCount,
        size: sizeText,
      });
    }
    const parts = [
      tf("共 {count} 项（{size}）", { count: totalPackageCount, size: sizeText }),
      hasProxy ? t("代理已开启") : t("直连上游"),
      ...(hasPrewarm ? [autoPrewarmEnabled ? t("自动预热已开启") : t("自动预热已关闭")] : []),
    ];
    return parts.join(" · ");
  }, [
    loading,
    pagedGroups.length,
    totalPackageCount,
    totalSizeBytes,
    isExternalRegistry,
    externalSourceLabel,
    hasProxy,
    hasPrewarm,
    autoPrewarmEnabled,
    t,
    tf,
  ]);

  const activeLogArtifact = useMemo(() => {
    if (!logArtifactName) return null;
    for (const grp of pagedGroups) {
      const hit = grp.artifacts.find((a) => a.metadata.name === logArtifactName);
      if (hit) return hit;
    }
    return null;
  }, [pagedGroups, logArtifactName]);

  const activeLogTitle = useMemo(() => {
    if (!activeLogArtifact) return undefined;
    const key = `${activeLogArtifact.spec.repository}.${activeLogArtifact.spec.package}`;
    const grp = pagedGroups.find((g) => g.key === key);
    return grp?.title || activeLogArtifact.spec.package;
  }, [activeLogArtifact, pagedGroups]);

  return (
    <div>
      <PageHeader
        mobileStackActions
        title={t("镜像站")}
        description={headerSubtitle}
        actions={
          isExternalRegistry ? (
            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              <Link href="/console/admin/settings?tab=registry">
                <Button type="button" variant="secondary" icon={<Settings className="h-4 w-4" />}>
                  {t("镜像源设置")}
                </Button>
              </Link>
              <Button
                type="button"
                variant="secondary"
                icon={<RefreshCw className="h-4 w-4" />}
                aria-label={t("刷新")}
                onClick={() => void loadData(false)}
              >
                <span className="hidden sm:inline">{t("刷新")}</span>
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              <Button
                type="button"
                variant="secondary"
                icon={<Settings className="h-4 w-4" />}
                onClick={() => setProxyModalOpen(true)}
              >
                {t("镜像设置")}
              </Button>
              <Button
                type="button"
                variant="primary"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => openPrePullModal()}
                disabled={prePullApps.length === 0}
              >
                {t("添加资源")}
              </Button>
            </div>
          )
        }
      />

      <search aria-label={t("镜像站缓存筛选")} className="mb-5 flex flex-wrap items-center gap-2.5 sm:gap-3">
        <div className="order-2 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-1">
          <Segmented
            label={t("缓存资源类型")}
            value={category}
            onChange={(v) => changeCategory(v as CategoryFilter)}
            items={[
              { value: "all", label: t("全部") },
              { value: "game", label: t("游戏") },
              { value: "mod", label: t("模组") },
            ]}
          />
        </div>
        <div className="order-3 grid w-full grid-cols-2 gap-2 sm:order-2 sm:ml-auto sm:flex sm:w-auto sm:items-center sm:gap-2.5">
          <div className="sm:w-36 sm:shrink-0">
            <Select
              aria-label={t("状态筛选")}
              value={statusFilter}
              onChange={(e) => changeStatusFilter(e.target.value as StatusFilter)}
            >
              <option value="all">{t("全部状态")}</option>
              <option value="syncing">{t("同步中")}</option>
              <option value="failed">{t("异常")}</option>
              <option value="ready">{t("已就绪")}</option>
            </Select>
          </div>
          <div className="sm:w-44 sm:shrink-0">
            <Select
              aria-label={t("所属游戏筛选")}
              value={appFilter}
              onChange={(e) => changeAppFilter(e.target.value)}
            >
              <option value="all">{t("全部游戏")}</option>
              {gameFilterOptions.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="order-1 relative w-full sm:order-3 sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" />
          <Input
            type="search"
            name="q"
            aria-label={t("搜索缓存文件")}
            placeholder={t("搜索名称、版本号或模组编号...")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="pl-10"
          />
        </div>
      </search>

      <Card className="flex flex-col overflow-hidden sm:min-h-[460px]">
        {loading && pagedGroups.length === 0 ? (
          <div className="overflow-x-auto [scrollbar-gutter:stable]">
            <table className="w-full min-w-[840px] table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[34%]" />
                <col className="w-[18%]" />
                <col className="w-[23%]" />
                <col className="w-[11%]" />
                <col className="w-[14%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-[#EEF0F7] text-[12px] font-semibold text-[#5B6075]">
                  <th className="px-6 py-3.5">{t("名称")}</th>
                  <th className="px-4 py-3.5">{t("所属游戏")}</th>
                  <th className="px-4 py-3.5">{t("版本与大小")}</th>
                  <th className="px-4 py-3.5">{t("状态")}</th>
                  <th className="px-6 py-3.5 text-right">{t("操作")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F7]">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <tr key={i}>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
                        <div className="min-w-0 flex-1 space-y-2">
                          <Skeleton className="h-3.5 w-36" />
                          <Skeleton className="h-3 w-24" />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <Skeleton className="h-3.5 w-24" />
                    </td>
                    <td className="px-4 py-4">
                      <div className="space-y-2">
                        <Skeleton className="h-3.5 w-28" />
                        <Skeleton className="h-3 w-16" />
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <Skeleton className="h-5 w-14 rounded-full" />
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex justify-end gap-2">
                        <Skeleton className="h-7 w-14 rounded-lg" />
                        <Skeleton className="h-7 w-7 rounded-lg" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : pagedGroups.length === 0 ? (
          <div className="flex flex-1 items-center justify-center sm:min-h-[380px]">
            <EmptyState
              title={t("暂无镜像资源")}
              body={
                totalPackageCount === 0
                  ? t("创建服务器时将自动同步所需文件，也可点击右上角「添加资源」提前同步")
                  : t("当前筛选条件下没有匹配的缓存记录")
              }
              action={
                totalPackageCount === 0 ? (
                  <Button
                    type="button"
                    variant="primary"
                    icon={<Plus className="h-4 w-4" />}
                    onClick={() => openPrePullModal()}
                    disabled={prePullApps.length === 0}
                  >
                    {t("添加资源")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      changeCategory("all");
                      changeStatusFilter("all");
                      changeAppFilter("all");
                      setQuery("");
                    }}
                  >
                    {t("重置筛选条件")}
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <div
            className={`gp-content-in flex flex-1 flex-col transition-opacity duration-150 ${
              pageTransitioning ? "opacity-60" : "opacity-100"
            }`}
          >
            {/* Mobile: Registry Cache Key-Value Cards (Plan A) */}
            <div className="divide-y divide-[#EEF0F7] md:hidden">
              {pagedGroups.map((group) => {
                const activeArt = group.activeArtifact;
                const failedArt = group.failedArtifact;
                const logTarget = activeArt || failedArt || group.artifacts[0];
                const singleArt = group.artifacts.length === 1 ? group.artifacts[0] : null;
                const activeProgress = activeArt?.status?.progress ?? 0;
                const activeProcessed = activeArt?.status?.processedBytes ?? 0;
                const activeTotal = activeArt?.status?.totalBytes ?? 0;
                const activeSpeed = activeArt?.status?.speedBytesPerSec ?? 0;
                const isIndeterminate =
                  Boolean(activeArt) &&
                  (activeArt?.status?.stage === "Queued" ||
                    activeArt?.status?.stage === "Resolving" ||
                    activeArt?.status?.stage === "Archiving" ||
                    (activeProgress <= 0 && activeTotal <= 0));
                const activeTelemetry =
                  activeSpeed > 0
                    ? `${formatByteValue(activeSpeed)}/s`
                    : activeTotal > 0
                      ? `${formatByteValue(activeProcessed)} / ${formatByteValue(activeTotal)}`
                      : `${activeProgress}%`;
                const versionSummaryText = group.isGamePkg
                  ? singleArt &&
                    isFloatingVersionAlias(singleArt.spec.version) &&
                    singleArt.status?.build
                    ? `${singleArt.spec.version} (Build ${singleArt.status.build.slice(0, 12)})`
                    : group.latestVersion
                  : formatAddonVersion(group.latestVersion);
                const versionPrimaryText =
                  group.artifacts.length > 1
                    ? tf("{version} 等 {count} 个版本", {
                        version: versionSummaryText,
                        count: group.artifacts.length,
                      })
                    : versionSummaryText;
                const sizeSummaryText = formatByteValue(group.totalSizeBytes);
                const newerLabel = group.upstreamNewerVersion
                  ? group.isGamePkg
                    ? group.upstreamNewerVersion
                    : formatAddonVersion(group.upstreamNewerVersion)
                  : "";
                const isRowBusy = Boolean(
                  (failedArt && busyCoord === failedArt.metadata.name) ||
                    (singleArt && busyCoord === singleArt.metadata.name) ||
                    busyCoord === group.artifacts[0]?.metadata.name,
                );
                const floatingArt =
                  !group.isLocalUpload &&
                  !activeArt &&
                  !failedArt &&
                  !newerLabel &&
                  group.isGamePkg
                    ? group.artifacts.find(
                        (a) =>
                          isFloatingVersionAlias(a.spec.version) &&
                          a.status?.phase === "Ready",
                      )
                    : undefined;
                const overflowItems: MenuItem[] = [
                  {
                    label: t("版本管理"),
                    icon: <Layers className="h-4 w-4" />,
                    onSelect: () => selectGroup(group.key),
                  },
                ];
                if (!isExternalRegistry) {
                  if (!group.isLocalUpload && activeArt?.status?.activeTaskID) {
                    overflowItems.push({
                      label: t("取消拉取"),
                      icon: <Square className="h-3.5 w-3.5" />,
                      danger: true,
                      disabled: isRowBusy,
                      onSelect: () => void handleCancelArtifact(activeArt),
                    });
                  }
                  if (!group.isLocalUpload && !activeArt && failedArt) {
                    overflowItems.push({
                      label: t("重新拉取"),
                      icon: <RefreshCw className="h-4 w-4" />,
                      disabled: isRowBusy,
                      onSelect: () => void handleRefreshArtifact(failedArt),
                    });
                  } else if (!group.isLocalUpload && !activeArt && !failedArt && newerLabel) {
                    overflowItems.push({
                      label: tf("更新至 {version}", { version: newerLabel }),
                      icon: <ArrowUpCircle className="h-4 w-4" />,
                      disabled: isRowBusy,
                      onSelect: () => void handleUpdateToLatest(group),
                    });
                  } else if (floatingArt) {
                    overflowItems.push({
                      label: t("检查更新"),
                      icon: <RefreshCw className="h-4 w-4" />,
                      disabled: busyCoord === floatingArt.metadata.name,
                      onSelect: () => void handleRefreshArtifact(floatingArt),
                    });
                  } else if (
                    !group.isGamePkg &&
                    !group.isLocalUpload &&
                    !activeArt &&
                    !failedArt
                  ) {
                    overflowItems.push({
                      label: t("检查更新"),
                      icon: <RefreshCw className="h-4 w-4" />,
                      disabled: isRowBusy,
                      onSelect: () => void handleUpdateToLatest(group),
                    });
                  }
                  if (logTarget && !group.isLocalUpload) {
                    overflowItems.push({
                      label: t("查看日志"),
                      icon: <LogIcon className="h-4 w-4" />,
                      onSelect: () => setLogArtifactName(logTarget.metadata.name),
                    });
                  }
                  if (!group.isLocalUpload) {
                    overflowItems.push({
                      label: t("清理缓存"),
                      icon: <Trash2 className="h-4 w-4" />,
                      danger: true,
                      onSelect: () =>
                        setCleaningTarget({
                          artifactNames: group.artifactNames,
                          label: group.title,
                        }),
                    });
                  }
                }

                return (
                  <div key={`${group.key}-m`} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {group.iconUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={group.iconUrl}
                            alt=""
                            className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-[#E3E6F2]"
                          />
                        ) : (
                          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F4F6FC] text-[#5B6075] ring-1 ring-[#E3E6F2]">
                            <PackageIcon className="h-4 w-4" />
                          </span>
                        )}
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => selectGroup(group.key)}
                            className="block max-w-full truncate text-left text-[14px] font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                            title={group.title}
                          >
                            {group.title}
                          </button>
                          <div
                            className={`mt-0.5 truncate text-[11px] ${
                              group.overallPhase === "Failed" ? "text-[#B42318]" : "text-[#8A90A6]"
                            }`}
                            title={group.subtitle}
                          >
                            {group.subtitle}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {group.overallPhase === "Syncing" && activeArt ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#2B3AE8]">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            {artifactStageShortLabel(activeArt)}
                          </span>
                        ) : group.overallPhase === "Failed" ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B42318]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#D92D20]" aria-hidden />
                            {t("异常")}
                          </span>
                        ) : group.overallPhase === "Local" ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6075]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#9CA3AF]" aria-hidden />
                            {t("本地上传")}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#067647]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#1F9D55]" aria-hidden />
                            {t("已就绪")}
                          </span>
                        )}
                        <MoreMenu
                          label={tf("更多操作 ({title})", { title: group.title })}
                          className="h-7 w-7 bg-transparent"
                          items={overflowItems}
                        />
                      </div>
                    </div>

                    {activeArt && (
                      <div className="space-y-1">
                        {isIndeterminate ? (
                          <progress max={100} className="gp-progress h-[5px] w-full" aria-label={t("同步进度")} />
                        ) : (
                          <progress
                            max={100}
                            value={Math.min(100, Math.max(0, activeProgress))}
                            className="gp-progress h-[5px] w-full"
                            aria-label={t("同步进度")}
                          />
                        )}
                      </div>
                    )}

                    <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                      <div className="flex items-center justify-between gap-3 py-2">
                        <dt className="shrink-0 text-[#8A90A6]">{t("所属游戏")}</dt>
                        <dd className="min-w-0 truncate text-right text-[#5B6075]">{group.appLabel}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 py-2">
                        <dt className="shrink-0 text-[#8A90A6]">{activeArt ? t("同步进度") : t("版本与大小")}</dt>
                        <dd className="min-w-0 truncate text-right font-mono tabular-nums text-[#14161F]">
                          {activeArt
                            ? `${activeArt.spec.version} · ${activeTelemetry}`
                            : `${versionPrimaryText} · ${sizeSummaryText}`}
                        </dd>
                      </div>
                      {!activeArt && newerLabel && (
                        <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                          <dt className="shrink-0 text-[#8A90A6]">{t("上游更新")}</dt>
                          <dd className="min-w-0 truncate text-right">
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => void handleUpdateToLatest(group)}
                              className="font-medium text-[#2B3AE8] hover:underline disabled:opacity-50"
                            >
                              {tf("可升级至 {version}", { version: newerLabel })}
                            </button>
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                );
              })}
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-label={t("镜像缓存列表")}
              className="hidden flex-1 overflow-x-auto [scrollbar-gutter:stable] focus:outline-none md:block"
            >
                <table className="w-full min-w-[840px] table-fixed text-left text-sm">
                  <colgroup>
                    <col className="w-[34%]" />
                    <col className="w-[18%]" />
                    <col className="w-[23%]" />
                    <col className="w-[11%]" />
                    <col className="w-[14%]" />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-[#EEF0F7] text-[12px] font-semibold text-[#5B6075]">
                      <th className="px-6 py-3.5">{t("名称")}</th>
                      <th className="px-4 py-3.5">{t("所属游戏")}</th>
                      <th className="px-4 py-3.5">{t("版本与大小")}</th>
                      <th className="px-4 py-3.5">{t("状态")}</th>
                      <th className="px-6 py-3.5 text-right">{t("操作")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F7]">
                    {pagedGroups.map((group) => {
                      const activeArt = group.activeArtifact;
                      const failedArt = group.failedArtifact;
                      const logTarget = activeArt || failedArt || group.artifacts[0];
                      const singleArt = group.artifacts.length === 1 ? group.artifacts[0] : null;
                      const activeProgress = activeArt?.status?.progress ?? 0;
                      const activeProcessed = activeArt?.status?.processedBytes ?? 0;
                      const activeTotal = activeArt?.status?.totalBytes ?? 0;
                      const activeSpeed = activeArt?.status?.speedBytesPerSec ?? 0;
                      const isIndeterminate =
                        Boolean(activeArt) &&
                        (activeArt?.status?.stage === "Queued" ||
                          activeArt?.status?.stage === "Resolving" ||
                          activeArt?.status?.stage === "Archiving" ||
                          (activeProgress <= 0 && activeTotal <= 0));
                      const activeTelemetry =
                        activeSpeed > 0
                          ? `${formatByteValue(activeSpeed)}/s`
                          : activeTotal > 0
                            ? `${formatByteValue(activeProcessed)} / ${formatByteValue(activeTotal)}`
                            : `${activeProgress}%`;
                      const versionSummaryText = group.isGamePkg
                        ? singleArt &&
                          isFloatingVersionAlias(singleArt.spec.version) &&
                          singleArt.status?.build
                          ? `${singleArt.spec.version} (Build ${singleArt.status.build.slice(0, 12)})`
                          : group.latestVersion
                        : formatAddonVersion(group.latestVersion);
                      const versionPrimaryText =
                        group.artifacts.length > 1
                          ? tf("{version} 等 {count} 个版本", {
                              version: versionSummaryText,
                              count: group.artifacts.length,
                            })
                          : versionSummaryText;
                      const sizeSummaryText = formatByteValue(group.totalSizeBytes);
                      const newerLabel = group.upstreamNewerVersion
                        ? group.isGamePkg
                          ? group.upstreamNewerVersion
                          : formatAddonVersion(group.upstreamNewerVersion)
                        : "";
                      const isRowBusy = Boolean(
                        (failedArt && busyCoord === failedArt.metadata.name) ||
                          (singleArt && busyCoord === singleArt.metadata.name) ||
                          busyCoord === group.artifacts[0]?.metadata.name,
                      );
                      const floatingArt =
                        !group.isLocalUpload &&
                        !activeArt &&
                        !failedArt &&
                        !newerLabel &&
                        group.isGamePkg
                          ? group.artifacts.find(
                              (a) =>
                                isFloatingVersionAlias(a.spec.version) &&
                                a.status?.phase === "Ready",
                            )
                          : undefined;
                      const overflowItems: MenuItem[] = [];
                      if (!isExternalRegistry) {
                        if (!group.isLocalUpload && activeArt?.status?.activeTaskID) {
                          overflowItems.push({
                            label: t("取消拉取"),
                            icon: <Square className="h-3.5 w-3.5" />,
                            danger: true,
                            disabled: isRowBusy,
                            onSelect: () => void handleCancelArtifact(activeArt),
                          });
                        }
                        if (!group.isLocalUpload && !activeArt && failedArt) {
                          overflowItems.push({
                            label: t("重新拉取"),
                            icon: <RefreshCw className="h-4 w-4" />,
                            disabled: isRowBusy,
                            onSelect: () => void handleRefreshArtifact(failedArt),
                          });
                        } else if (!group.isLocalUpload && !activeArt && !failedArt && newerLabel) {
                          overflowItems.push({
                            label: tf("更新至 {version}", { version: newerLabel }),
                            icon: <ArrowUpCircle className="h-4 w-4" />,
                            disabled: isRowBusy,
                            onSelect: () => void handleUpdateToLatest(group),
                          });
                        } else if (floatingArt) {
                          overflowItems.push({
                            label: t("检查更新"),
                            icon: <RefreshCw className="h-4 w-4" />,
                            disabled: busyCoord === floatingArt.metadata.name,
                            onSelect: () => void handleRefreshArtifact(floatingArt),
                          });
                        } else if (
                          !group.isGamePkg &&
                          !group.isLocalUpload &&
                          !activeArt &&
                          !failedArt
                        ) {
                          overflowItems.push({
                            label: t("检查更新"),
                            icon: <RefreshCw className="h-4 w-4" />,
                            disabled: isRowBusy,
                            onSelect: () => void handleUpdateToLatest(group),
                          });
                        }
                        if (logTarget && !group.isLocalUpload) {
                          overflowItems.push({
                            label: t("查看日志"),
                            icon: <LogIcon className="h-4 w-4" />,
                            onSelect: () => setLogArtifactName(logTarget.metadata.name),
                          });
                        }
                        if (!group.isLocalUpload) {
                          overflowItems.push({
                            label: t("清理缓存"),
                            icon: <Trash2 className="h-4 w-4" />,
                            danger: true,
                            onSelect: () =>
                              setCleaningTarget({
                                artifactNames: group.artifactNames,
                                label: group.title,
                              }),
                          });
                        }
                      }

                      return (
                        <tr key={group.key} className="transition-colors hover:bg-[#F7F8FC]/60">
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              {group.iconUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={group.iconUrl}
                                  alt=""
                                  className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-[#E3E6F2]"
                                />
                              ) : (
                                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F4F6FC] text-[#5B6075] ring-1 ring-[#E3E6F2]">
                                  <PackageIcon className="h-4 w-4" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => selectGroup(group.key)}
                                  className="block max-w-full truncate text-left font-semibold text-[#14161F] hover:text-[#2B3AE8]"
                                  title={group.title}
                                >
                                  {group.title}
                                </button>
                                <div
                                  className={`mt-0.5 truncate text-xs ${group.overallPhase === "Failed" ? "text-[#B42318]" : "text-[#8A90A6]"}`}
                                  title={group.subtitle}
                                >
                                  {group.subtitle}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-4">
                            <span className="block truncate font-medium text-[#14161F]" title={group.appLabel}>
                              {group.appLabel}
                            </span>
                          </td>
                          <td className="px-4 py-4 tabular-nums text-[#5B6075]">
                            {activeArt ? (
                              <div className="flex max-w-[200px] flex-col gap-1.5">
                                <div className="flex items-center justify-between gap-2 text-xs leading-4">
                                  <span
                                    className="truncate font-medium text-[#5B6075]"
                                    title={activeArt.spec.version}
                                  >
                                    {activeArt.spec.version}
                                  </span>
                                  <span className="shrink-0 tabular-nums text-[#8A90A6]">
                                    {activeTelemetry}
                                  </span>
                                </div>
                                {isIndeterminate ? (
                                  <progress
                                    max={100}
                                    className="gp-progress h-[5px] w-full"
                                    aria-label={t("同步进度")}
                                  />
                                ) : (
                                  <progress
                                    max={100}
                                    value={Math.min(100, Math.max(0, activeProgress))}
                                    className="gp-progress h-[5px] w-full"
                                    aria-label={t("同步进度")}
                                  />
                                )}
                              </div>
                            ) : (
                              <div className="min-w-0 space-y-0.5">
                                <div
                                  className="truncate text-[13px] font-medium text-[#14161F]"
                                  title={versionPrimaryText}
                                >
                                  {versionPrimaryText}
                                </div>
                                <div className="flex items-center gap-1.5 text-xs">
                                  <span className="shrink-0 text-[#8A90A6]">{sizeSummaryText}</span>
                                  {newerLabel && (
                                    <>
                                      <span className="text-[#D0D5E4]" aria-hidden="true">
                                        ·
                                      </span>
                                      <button
                                        type="button"
                                        disabled={isRowBusy}
                                        title={tf("点击更新至 {version}", { version: newerLabel })}
                                        onClick={() => void handleUpdateToLatest(group)}
                                        className="truncate font-medium text-[#2B3AE8] hover:underline disabled:opacity-50"
                                      >
                                        {tf("新版 {version}", { version: newerLabel })}
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-4">
                            {group.overallPhase === "Syncing" && activeArt ? (
                              <Badge tone="accent">
                                <span className="inline-flex items-center gap-1">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  {artifactStageShortLabel(activeArt)}
                                </span>
                              </Badge>
                            ) : group.overallPhase === "Failed" ? (
                              <Badge tone="danger">{t("异常")}</Badge>
                            ) : group.overallPhase === "Local" ? (
                              <Badge tone="neutral">{t("本地上传")}</Badge>
                            ) : (
                              <Badge tone="success">{t("已就绪")}</Badge>
                            )}
                          </td>
                          <td className="px-6 py-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                              <IconButton
                                label={t("版本管理")}
                                className="h-8 w-8 bg-transparent"
                                onClick={() => selectGroup(group.key)}
                              >
                                <Layers className="h-4 w-4" aria-hidden="true" />
                              </IconButton>
                              <MoreMenu
                                label={tf("更多操作 ({title})", { title: group.title })}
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

              {totalFiltered > PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF0F7] px-6 py-3.5 text-xs text-[#5B6075]">
                  <span>
                    {tf("第 {page} / {total} 页 · 共 {count} 项", {
                      page: Math.min(page, totalPages),
                      total: totalPages,
                      count: totalFiltered,
                    })}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      {t("上一页")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      {t("下一页")}
                    </Button>
                  </div>
                </div>
              )}
          </div>
        )}
      </Card>

      <RegistryVersionModal
        open={Boolean(selectedGroup) && !logArtifactName && !cleaningTarget}
        group={selectedGroup}
        busyCoord={busyCoord}
        hydratingCoord={hydratingCoord}
        onClose={() => selectGroup(null)}
        onPullGameVersion={handlePullGameVersion}
        onCheckGameUpdates={async (group) => {
          await refreshRepoMetadata(group.repository);
          toast(
            "info",
            tf("已向官方上游刷新「{title}」最新可用版本列表", { title: group.title }),
          );
        }}
        onPullLatestAddon={handleUpdateToLatest}
        onRefreshArtifact={(art) => void handleRefreshArtifact(art)}
        onCancelArtifact={(art) => void handleCancelArtifact(art)}
        onHydrateArtifact={handleHydrateArtifact}
        onOpenLogs={(coord) => setLogArtifactName(coord)}
        onRequestClean={(artifactNames, label) =>
          setCleaningTarget({ artifactNames, label })
        }
      />

      <DownloadProxyModal
        open={proxyModalOpen}
        onClose={() => setProxyModalOpen(false)}
        onSaved={() => void loadData(true)}
      />

      <ArtifactLogModal
        open={Boolean(logArtifactName)}
        onClose={() => setLogArtifactName(null)}
        artifact={activeLogArtifact}
        title={activeLogTitle}
        token={token}
        cancelling={Boolean(activeLogArtifact && busyCoord === activeLogArtifact.metadata.name)}
        onCancel={(art) => void handleCancelArtifact(art)}
        retrying={Boolean(activeLogArtifact && busyCoord === activeLogArtifact.metadata.name)}
        onRetry={(art) => void handleRefreshArtifact(art)}
        backLabel={selectedGroup ? t("返回版本列表") : t("关闭")}
      />

      <Modal
        open={prePullOpen}
        onClose={() => setPrePullOpen(false)}
        title={t("添加资源")}
        description={t("从上游同步指定游戏版本或创意工坊模组至镜像站")}
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setPrePullOpen(false)}>
              {t("取消")}
            </Button>
            <Button type="submit" form="mirror-prepull-form" loading={prePullBusy}>
              {t("开始同步")}
            </Button>
          </>
        }
      >
        <form id="mirror-prepull-form" onSubmit={(e) => void handlePrePull(e)} className="space-y-4">
          <Field label={t("所属游戏")} htmlFor="prepull-app">
            <Select
              id="prepull-app"
              name="appName"
              value={selectedPrePullApp?.metadata.name || ""}
              onChange={(e) => setPrePullAppName(e.target.value)}
            >
              {prePullApps.map((a) => (
                <option key={a.metadata.name} value={a.metadata.name}>
                  {t(a.displayName)}
                </option>
              ))}
            </Select>
          </Field>

          {prePullKindItems.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[13px] font-medium text-[#3D4258]">{t("资源类型")}</div>
              <Segmented
                label={t("资源类型")}
                value={effectivePrePullKind}
                onChange={(v) => setPrePullKind(v as PrePullKind)}
                items={prePullKindItems}
              />
            </div>
          )}

          {(() => {
            const isGamePrePull = effectivePrePullKind === "game" && selectedAppSupportsGame;
            const useCustomGameVer = prePullAvailableVersions.length > 0 && prePullVersion === "__custom__";
            return (
              <div className="grid grid-cols-1">
                <div
                  role="tabpanel"
                  aria-label={t("游戏版本")}
                  inert={!isGamePrePull}
                  aria-hidden={!isGamePrePull}
                  className={
                    isGamePrePull
                      ? "col-start-1 row-start-1"
                      : "invisible pointer-events-none col-start-1 row-start-1 select-none"
                  }
                >
                  <Field
                    label={t("游戏版本号")}
                    htmlFor={useCustomGameVer ? "prepull-custom-ver" : "prepull-game-ver"}
                    hint={loadingVersions ? t("正在从上游获取可用版本...") : undefined}
                  >
                    {prePullAvailableVersions.length > 0 ? (
                      useCustomGameVer ? (
                        <div className="flex items-center gap-2">
                          <Input
                            id="prepull-custom-ver"
                            name="customVersion"
                            value={prePullCustomVersion}
                            onChange={(e) => setPrePullCustomVersion(e.target.value)}
                            disabled={!isGamePrePull}
                            placeholder={t("输入指定版本号，如 1.21.4")}
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            className="flex-1"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={!isGamePrePull}
                            onClick={() => setPrePullVersion(prePullAvailableVersions[0] || "")}
                          >
                            {t("返回列表")}
                          </Button>
                        </div>
                      ) : (
                        <Select
                          id="prepull-game-ver"
                          name="version"
                          value={prePullVersion}
                          onChange={(e) => setPrePullVersion(e.target.value)}
                          disabled={!isGamePrePull}
                        >
                          {prePullAvailableVersions.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                          <option value="__custom__">{t("手动输入其他版本号...")}</option>
                        </Select>
                      )
                    ) : (
                      <Input
                        id="prepull-game-ver"
                        name="version"
                        value={prePullVersion}
                        onChange={(e) => setPrePullVersion(e.target.value)}
                        disabled={!isGamePrePull}
                        placeholder={t("例如 latest 或 1.21.4")}
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                      />
                    )}
                  </Field>
                </div>
                <div
                  role="tabpanel"
                  aria-label={t("模组")}
                  inert={isGamePrePull}
                  aria-hidden={isGamePrePull}
                  className={
                    !isGamePrePull
                      ? "col-start-1 row-start-1"
                      : "invisible pointer-events-none col-start-1 row-start-1 select-none"
                  }
                >
                  <Field
                    label={t("模组 / 插件编号或链接")}
                    htmlFor="prepull-addon-id"
                    hint={t("支持 Steam 创意工坊、Thunderstore、Modrinth、Factorio Mod 门户、Vintage Story Mod DB、ficsit.app、mod.io 或 GitHub 模组/插件链接")}
                  >
                    <Input
                      id="prepull-addon-id"
                      name="addonId"
                      value={prePullAddonInput}
                      onChange={(e) => setPrePullAddonInput(e.target.value)}
                      disabled={isGamePrePull}
                      placeholder={t("例如 1207269058 或 https://steamcommunity.com/sharedfiles/filedetails/?id=...")}
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                    />
                  </Field>
                </div>
              </div>
            );
          })()}
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(cleaningTarget)}
        onClose={() => setCleaningTarget(null)}
        title={t("确认清理镜像缓存")}
        body={
          cleaningTarget ? (
            <>
              {t("确定从镜像站清理")} <Mono>{cleaningTarget.label}</Mono>{" "}
              {t("吗？清理后若有新服务器需要该文件，平台将重新按需从上游拉取。")}
            </>
          ) : undefined
        }
        confirmLabel={t("确认清理")}
        danger
        loading={cleanBusy}
        onConfirm={() => void confirmCleanTarget()}
      />
    </div>
  );
}
