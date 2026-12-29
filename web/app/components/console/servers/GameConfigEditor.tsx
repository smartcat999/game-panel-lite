"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ExternalLink, Search, Sparkles, Undo2, X } from "lucide-react";
import { Badge, Button, Input, Mono, Segmented, Select, Switch, focusRing } from "../ui";
import { useConsole } from "../../../console/ConsoleProvider";
import { subscribeResourceWatch } from "../../../console/lib/ws";
import type { AppConfigField, AppConfigOption, AppItem, InstanceAddon, RegistryArtifact } from "../../../console/lib/types";
import { defaultAppConfigValues, resolveRichApp } from "../../../console/lib/presets";
import { CONFIG_OPTIONS_SOURCE_ADDON_MAPS, mergeDynamicFieldOptions, useAddonMapOptions } from "./shared";
import { useWebI18n } from "@/app/lib/i18n";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

const KLEI_TOKEN_URL = "https://accounts.klei.com/account/game/servers?game=DontStarveTogether";

export function isFloatingVersionAlias(v: string): boolean {
  const low = v.trim().toLowerCase();
  return low === "latest" || low === "stable";
}

export function compareGameVersionsDesc(a: string, b: string, _recommended?: string): number {
  void _recommended;
  const va = a.trim();
  const vb = b.trim();
  if (va === vb) return 0;
  const aAlias = isFloatingVersionAlias(va);
  const bAlias = isFloatingVersionAlias(vb);
  if (aAlias !== bAlias) return aAlias ? 1 : -1;
  return vb.replace(/^v/i, "").localeCompare(va.replace(/^v/i, ""), undefined, { numeric: true, sensitivity: "base" });
}

function parseGroupParts(groupRaw?: string): {
  isBasic: boolean;
  scope: string;
  category: string;
} {
  const g = (groupRaw || "").trim() || "基础设置";
  if (g === "基础设置") {
    return { isBasic: true, scope: "基础设置", category: "基础设置" };
  }
  const slashIdx = g.indexOf(" / ");
  if (slashIdx > 0) {
    return {
      isBasic: false,
      scope: g.slice(0, slashIdx).trim(),
      category: g.slice(slashIdx + 3).trim(),
    };
  }
  return { isBasic: false, scope: "高级游戏设置", category: g };
}

export function GameConfigEditor({
  app: rawApp,
  values,
  onChange,
  version,
  onVersionChange,
  addons,
  disabled,
  syncUrlParams = true,
}: {
  app: AppItem;
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  version?: string;
  onVersionChange?: (v: string) => void;
  addons?: InstanceAddon[];
  disabled?: boolean;
  syncUrlParams?: boolean;
}) {
  const { t, tf } = useWebI18n();
  const { apiFetch, token } = useConsole();
  const versionSelectId = useId();
  const app = useMemo(() => resolveRichApp(rawApp.metadata.name, [rawApp]) || rawApp, [rawApp]);
  const fields = useMemo(() => app.configSchema || [], [app.configSchema]);
  const needsAddonMaps = useMemo(
    () => fields.some((f) => f.optionsSource === CONFIG_OPTIONS_SOURCE_ADDON_MAPS),
    [fields],
  );
  const addonMapOptions = useAddonMapOptions(addons, needsAddonMaps);
  const presets = useMemo(() => app.configPresets || [], [app.configPresets]);
  const [registryArtifacts, setRegistryArtifacts] = useState<RegistryArtifact[]>([]);

  const registryVersions = useMemo(
    () =>
      Array.from(
        new Set(
          registryArtifacts
            .filter((a) => a.status?.phase === "Ready" && a.spec.version)
            .map((a) => a.spec.version),
        ),
      ),
    [registryArtifacts],
  );

  useEffect(() => {
    const sb = app.serverBinding;
    if (!sb?.repository || !sb?.package) {
      setRegistryArtifacts([]);
      return;
    }
    let cancelled = false;
    const selector = encodeURIComponent(`repository=${sb.repository},package=${sb.package}`);
    const loadArtifacts = () => {
      apiFetch(`/apis/registry.gamepanel.io/v1/artifacts?fieldSelector=${selector}&limit=100`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { items?: RegistryArtifact[] } | null) => {
          if (cancelled || !data?.items) return;
          setRegistryArtifacts(data.items);
        })
        .catch(() => {
          if (!cancelled) setRegistryArtifacts([]);
        });
    };
    loadArtifacts();
    const unsub = subscribeResourceWatch<RegistryArtifact>({
      path: "/apis/registry.gamepanel.io/v1/artifacts",
      token,
      onReconnect: loadArtifacts,
      onEvent: (ev) => {
        const obj = ev.object;
        if (!obj?.metadata?.name) return;
        if (obj.spec?.repository !== sb.repository || obj.spec?.package !== sb.package) return;
        setRegistryArtifacts((prev) => {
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
    return () => {
      cancelled = true;
      unsub();
    };
  }, [apiFetch, token, app.serverBinding]);

  const versions = useMemo(() => {
    const raw = Array.from(new Set([...(app.versions || []), ...registryVersions]));
    const hasConcrete = raw.some((v) => !isFloatingVersionAlias(v));
    const base = hasConcrete
      ? raw.filter((v) => !isFloatingVersionAlias(v) || registryVersions.includes(v))
      : raw;
    if (version && !base.includes(version) && (!isFloatingVersionAlias(version) || !hasConcrete)) {
      base.push(version);
    }
    return base.sort((a, b) => compareGameVersionsDesc(a, b));
  }, [app.versions, registryVersions, version]);
  const defaults = useMemo(() => defaultAppConfigValues(app), [app]);

  const basicFields = useMemo(
    () => fields.filter((f) => parseGroupParts(f.group).isBasic),
    [fields],
  );
  const advancedFields = useMemo(
    () => fields.filter((f) => !parseGroupParts(f.group).isBasic),
    [fields],
  );

  // Scopes inside Advanced View (e.g. ["地上世界", "洞穴世界"] for DST, ["服务器选项", "沙盒规则"] for PZ)
  const advancedScopes = useMemo(() => {
    const out: string[] = [];
    for (const f of advancedFields) {
      const { scope } = parseGroupParts(f.group);
      if (!out.includes(scope)) out.push(scope);
    }
    return out;
  }, [advancedFields]);

  function syncEditorUrl(updates: Record<string, string | null>) {
    if (!syncUrlParams || typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === undefined || v === "") sp.delete(k);
      else sp.set(k, v);
    }
    const qs = sp.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(window.history.state, "", nextUrl);
  }

  const [activeView, setActiveView] = useState<"basic" | "advanced">(() => {
    if (typeof window !== "undefined") {
      const v = new URLSearchParams(window.location.search).get("view");
      if (v === "advanced" && advancedFields.length > 0) return "advanced";
      if (v === "basic" && basicFields.length > 0) return "basic";
    }
    return basicFields.length > 0 ? "basic" : "advanced";
  });
  const [activeScope, setActiveScope] = useState<string>(() => {
    if (typeof window !== "undefined") {
      const s = new URLSearchParams(window.location.search).get("scope");
      if (s && advancedScopes.includes(s)) return s;
    }
    return advancedScopes[0] || "高级游戏设置";
  });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "modified">("all");
  const [activePresetId, setActivePresetId] = useState<string>("");
  const [mobileSheet, setMobileSheet] = useState<null | "filter" | "presets">(null);
  const resultsWrapRef = useRef<HTMLDivElement>(null);
  const [lockedResultsMinHeight, setLockedResultsMinHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!mobileSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileSheet(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileSheet]);

  function handleQueryChange(next: string) {
    const hadQuery = query.trim().length > 0;
    const hasNext = next.trim().length > 0;
    if (!hadQuery && hasNext && resultsWrapRef.current && typeof window !== "undefined" && window.innerWidth >= 640) {
      const measured = Math.ceil(resultsWrapRef.current.getBoundingClientRect().height);
      setLockedResultsMinHeight(Math.max(measured, 420));
    } else if (!hasNext) {
      setLockedResultsMinHeight(null);
    }
    setQuery(next);
  }

  const isDst = app.metadata.name === "dont-starve-together";
  const cavesEnabled =
    !isDst || String(values["caves.enabled"] ?? defaults["caves.enabled"] ?? "true") !== "false";

  const prevAppNameRef = useState(() => app.metadata.name)[0];
  useEffect(() => {
    if (app.metadata.name === prevAppNameRef) return;
    setActiveView(basicFields.length > 0 ? "basic" : "advanced");
    setActiveScope(advancedScopes[0] || "高级游戏设置");
    setQuery("");
    setFilter("all");
    setActivePresetId("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.metadata.name]);

  useEffect(() => {
    if (!advancedScopes.includes(activeScope)) {
      setActiveScope(advancedScopes[0] || "高级游戏设置");
    }
  }, [advancedScopes, activeScope]);

  useEffect(() => {
    if (isDst && !cavesEnabled && activeScope === "洞穴世界") {
      setActiveScope("地上世界");
    }
  }, [isDst, cavesEnabled, activeScope]);

  const scopeFields = useMemo(
    () => advancedFields.filter((f) => parseGroupParts(f.group).scope === activeScope),
    [advancedFields, activeScope],
  );

  const categories = useMemo(() => {
    const out: string[] = [];
    for (const f of scopeFields) {
      const { category } = parseGroupParts(f.group);
      if (!out.includes(category)) out.push(category);
    }
    return out;
  }, [scopeFields]);

  const [activeCategory, setActiveCategory] = useState<string>(categories[0] || "");

  useEffect(() => {
    if (!categories.includes(activeCategory)) {
      setActiveCategory(categories[0] || "");
    }
  }, [categories, activeCategory]);

  const isModified = (f: AppConfigField) => {
    const cur = values[f.name] ?? f.default ?? "";
    const def = defaults[f.name] ?? f.default ?? "";
    return String(cur) !== String(def);
  };

  const currentScopeModifiedCount = useMemo(
    () => scopeFields.filter((f) => isModified(f)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopeFields, values, defaults],
  );

  const normalizedQuery = query.trim().toLowerCase();

  const matchedAdvancedFields = useMemo(() => {
    return scopeFields.filter((f) => {
      if (filter === "modified" && !isModified(f)) return false;
      const { category } = parseGroupParts(f.group);
      if (!normalizedQuery) return category === activeCategory;
      const hay = `${f.label} ${t(f.label)} ${f.labelEn || ""} ${f.name} ${f.help || ""} ${f.help ? t(f.help) : ""} ${f.helpEn || ""} ${f.envKey || ""} ${category} ${t(category)}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeFields, filter, normalizedQuery, activeCategory, values, defaults, t]);

  const visibleCategories = useMemo(() => {
    if (normalizedQuery || filter === "modified") {
      return categories.filter((cat) =>
        matchedAdvancedFields.some((f) => parseGroupParts(f.group).category === cat),
      );
    }
    return activeCategory ? [activeCategory] : [];
  }, [normalizedQuery, filter, categories, matchedAdvancedFields, activeCategory]);

  function updateField(name: string, val: string) {
    setActivePresetId("");
    const next = { ...values, [name]: val };
    // Sync DST gameMode preset overrides like game-panel-lite
    if (isDst && name === "gameplay.gameMode") {
      if (val === "survival") {
        next["world.overrides.spawnmode"] = "fixed";
        next["world.overrides.ghostenabled"] = "always";
        next["world.overrides.portalresurection"] = "none";
        next["world.overrides.ghostsanitydrain"] = "always";
        next["world.overrides.resettime"] = "default";
      } else if (val === "endless") {
        next["world.overrides.spawnmode"] = "fixed";
        next["world.overrides.ghostenabled"] = "always";
        next["world.overrides.portalresurection"] = "always";
        next["world.overrides.ghostsanitydrain"] = "none";
        next["world.overrides.resettime"] = "none";
      } else if (val === "wilderness") {
        next["world.overrides.spawnmode"] = "scatter";
        next["world.overrides.ghostenabled"] = "none";
        next["world.overrides.portalresurection"] = "none";
        next["world.overrides.ghostsanitydrain"] = "none";
        next["world.overrides.resettime"] = "none";
      }
    }
    onChange(next);
  }

  function applyPreset(presetId: string) {
    const p = presets.find((x) => x.id === presetId);
    if (!p) return;
    setActivePresetId(presetId);
    onChange({ ...defaults, ...values, ...p.values });
  }

  const basicModifiedCount = useMemo(
    () => basicFields.filter((f) => isModified(f)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [basicFields, values, defaults],
  );

  function restoreBasicDefaults() {
    const next = { ...values };
    for (const f of basicFields) {
      next[f.name] = defaults[f.name] ?? "";
    }
    setActivePresetId("");
    onChange(next);
  }

  function restoreScopeDefaults() {
    const next = { ...values };
    for (const f of scopeFields) {
      next[f.name] = defaults[f.name] ?? "";
    }
    setActivePresetId("");
    onChange(next);
  }

  const categoryCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of scopeFields) {
      const { category } = parseGroupParts(f.group);
      counts.set(category, (counts.get(category) || 0) + 1);
    }
    return counts;
  }, [scopeFields]);

  if (fields.length === 0) return null;

  const newestVersion = versions.find((v) => !isFloatingVersionAlias(v)) || versions[0];
  const defaultVersion =
    app.recommendedVersion && versions.includes(app.recommendedVersion) ? app.recommendedVersion : newestVersion;
  const upgradeAvailable =
    !!version &&
    !!newestVersion &&
    !isFloatingVersionAlias(newestVersion) &&
    !isFloatingVersionAlias(version) &&
    compareGameVersionsDesc(newestVersion, version) < 0;
  const basicNonBoolean = basicFields.filter((f) => f.type !== "boolean");
  const basicBooleans = basicFields.filter((f) => f.type === "boolean");
  const activeModifiedCount = activeView === "basic" ? basicModifiedCount : currentScopeModifiedCount;
  const restoreActiveDefaults = activeView === "basic" ? restoreBasicDefaults : restoreScopeDefaults;
  const restoreButtonTitle =
    activeView === "basic"
      ? basicModifiedCount > 0
        ? tf("恢复基础设置为默认值（当前已改 {basicModifiedCount} 项）", { basicModifiedCount })
        : t("当前基础设置均为默认值")
      : currentScopeModifiedCount > 0
        ? tf("恢复{v0}为默认值（当前已改 {v1} 项）", { v0: advancedScopes.length > 1 ? t(activeScope) : t("高级设置"), v1: currentScopeModifiedCount })
        : t("当前范围均为默认值");
  const showSingleWorldGenBadge =
    visibleCategories.length === 1 &&
    (visibleCategories[0].startsWith("生成 ·") || visibleCategories[0].includes("世界生成"));
  const hasPresetsOrVersion = presets.length > 0 || (versions.length > 0 && Boolean(onVersionChange));
  const compactCategoryLabel = activeCategory.replace(/^(?:规则|生成)\s*·\s*/, "") || activeCategory;

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Desktop Top Bar: Playstyle Presets & Version Picker (hidden on mobile; accessed via clean bottom sheet) */}
      {(presets.length > 0 || (versions.length > 1 && onVersionChange)) && (
        <div className="hidden flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#F7F8FC] px-4 py-2.5 sm:flex">
          {presets.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5B6075]">
                <Sparkles className="h-3.5 w-3.5 text-[#2B3AE8]" />
                {t("预设")}
              </span>
              {presets.map((p) => {
                const active = activePresetId === p.id;
                const shortName = p.name.replace(/[（(].*[）)]$/, "").trim() || p.name;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={disabled}
                    title={p.description ? `${t(p.name)} — ${t(p.description)}` : t(p.name)}
                    onClick={() => applyPreset(p.id)}
                    className={cx(
                      "h-7 rounded-md border px-2.5 text-xs font-medium transition",
                      active
                        ? "border-[#2B3AE8] bg-[#EEF1FF] font-semibold text-[#2B3AE8]"
                        : "border-[#E3E6F2] bg-white text-[#5B6075] hover:border-[#B8C0E6] hover:text-[#14161F]",
                      focusRing,
                    )}
                  >
                    {t(shortName)}
                  </button>
                );
              })}
            </div>
          ) : (
            <div />
          )}

          {versions.length > 0 && (
            <div className="flex items-center">
              {versions.length >= 1 && onVersionChange ? (
                <div className="relative inline-flex items-center gap-2">
                  <label htmlFor={versionSelectId} className="text-xs font-medium text-[#5B6075]">
                    {t("游戏版本")}
                  </label>
                  <Select
                    id={versionSelectId}
                    name="gameVersion"
                    disabled={disabled}
                    title={upgradeAvailable ? tf("有新版本 {newestVersion}，选择后保存即可升级", { newestVersion }) : undefined}
                    value={version && versions.includes(version) ? version : defaultVersion}
                    onChange={(e) => onVersionChange(e.target.value)}
                    className="h-7 w-auto rounded-lg border-[#D5DAEE] pl-2.5 font-mono text-xs font-semibold"
                  >
                    {versions.map((ver) => {
                      const isNewest = ver === newestVersion && !isFloatingVersionAlias(ver);
                      const isPinnedDefault = ver === defaultVersion && defaultVersion !== newestVersion;
                      return (
                        <option key={ver} value={ver}>
                          {ver}
                          {isNewest ? t(" · 最新") : isPinnedDefault ? t(" · 默认") : ""}
                        </option>
                      );
                    })}
                  </Select>
                  {upgradeAvailable && (
                    <span
                      aria-label={t("有新版本可升级")}
                      className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#2B3AE8] ring-2 ring-white"
                    />
                  )}
                </div>
              ) : (
                <span className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white px-2.5 text-xs font-medium text-[#5B6075] ring-1 ring-[#E3E6F2]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#1F9D55]" />
                  <span>{t("游戏版本")}</span>
                  <Mono className="font-semibold text-[#14161F]">
                    {version || defaultVersion || versions[0]}
                  </Mono>
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mobile Compact Header Row (C3): Mode Switcher + Subtle Presets/Version Trigger */}
      {(advancedFields.length > 0 || hasPresetsOrVersion) && (
        <div className="flex items-center justify-between gap-2 sm:hidden">
          {advancedFields.length > 0 ? (
            <Segmented
              size="sm"
              label={t("配置模式切换")}
              value={activeView}
              onChange={(v) => {
                const next = v as "basic" | "advanced";
                setActiveView(next);
                syncEditorUrl({
                  view: next === "basic" ? null : next,
                  scope: next === "basic" ? null : activeScope,
                });
              }}
              items={[
                { value: "basic", label: t("基础设置") },
                { value: "advanced", label: t("高级设置") },
              ]}
            />
          ) : (
            <div />
          )}

          <div className="flex shrink-0 items-center gap-1.5">
            {hasPresetsOrVersion && (
              <button
                type="button"
                onClick={() => setMobileSheet("presets")}
                className={cx(
                  "relative inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[#3D4258] transition-colors hover:bg-[#F4F6FB] hover:text-[#14161F]",
                  focusRing,
                )}
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--gp-accent)]" />
                <span>{presets.length > 0 && versions.length > 0 && onVersionChange ? t("预设 · 版本") : presets.length > 0 ? t("预设") : t("版本")}</span>
                {upgradeAvailable && (
                  <span
                    aria-label={t("有新版本可升级")}
                    className="h-1.5 w-1.5 rounded-full bg-[#2B3AE8]"
                  />
                )}
              </button>
            )}
            {!disabled && (
              <button
                type="button"
                disabled={activeModifiedCount === 0}
                title={restoreButtonTitle}
                aria-label={t("恢复默认")}
                onClick={restoreActiveDefaults}
                className={cx(
                  "inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#5B6075] transition-colors hover:bg-[#F4F6FB] hover:text-[#14161F] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#5B6075]",
                  focusRing,
                )}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Desktop Level 1 Navigation (基础设置 | 高级设置 + optional 世界维度) + Fixed Right Reset Action */}
      {advancedFields.length > 0 && (
        <div className="hidden flex-wrap items-center justify-between gap-3 sm:flex">
          <div className="flex flex-wrap items-center gap-2.5">
            <Segmented
              size="sm"
              label={t("配置模式切换")}
              value={activeView}
              onChange={(v) => {
                const next = v as "basic" | "advanced";
                setActiveView(next);
                syncEditorUrl({
                  view: next === "basic" ? null : next,
                  scope: next === "basic" ? null : activeScope,
                });
              }}
              items={[
                { value: "basic", label: t("基础设置") },
                { value: "advanced", label: t("高级设置") },
              ]}
            />

            {activeView === "advanced" && advancedScopes.length > 1 && (
              <>
                <span className="h-4 w-px shrink-0 bg-[#E3E6F2]" aria-hidden />
                <Segmented
                  size="sm"
                  label={t("世界或规则维度切换")}
                  value={activeScope}
                  onChange={(scope) => {
                    setActiveScope(scope);
                    setQuery("");
                    syncEditorUrl({ view: "advanced", scope });
                  }}
                  items={advancedScopes.map((scope) => {
                    const scopeDisabled = isDst && scope === "洞穴世界" && !cavesEnabled;
                    return {
                      value: scope,
                      label: t(scope),
                      disabled: scopeDisabled,
                      title: scopeDisabled ? t("请先在「基础设置」中开启「启用洞穴世界」") : undefined,
                    };
                  })}
                />
              </>
            )}
          </div>

          {!disabled && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={activeModifiedCount === 0}
              title={restoreButtonTitle}
              icon={<Undo2 className="h-3.5 w-3.5" />}
              className="disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#3D4258]"
              onClick={restoreActiveDefaults}
            >
              {t("恢复默认")}
            </Button>
          )}
        </div>
      )}

      {/* VIEW A: Basic Settings (2-Column Borderless Controls + Characteristic Toggles) */}
      {activeView === "basic" ? (
        <div className="space-y-5">
          {basicNonBoolean.length > 0 && (
            <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
              {basicNonBoolean.map((f) => (
                <ConfigFieldControl
                  key={f.name}
                  field={f}
                  rawVal={values[f.name] ?? f.default ?? ""}
                  modified={isModified(f)}
                  dynamicOptions={f.optionsSource === CONFIG_OPTIONS_SOURCE_ADDON_MAPS ? addonMapOptions : undefined}
                  disabled={disabled}
                  onUpdate={(val) => updateField(f.name, val)}
                />
              ))}
            </div>
          )}

          {basicBooleans.length > 0 && (
            <div className={cx("space-y-2.5", basicNonBoolean.length > 0 && "border-t border-[#EEF0F7] pt-4")}>
              <div className="text-xs font-medium text-[#5B6075]">{t("特性开关")}</div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {basicBooleans.map((f) => {
                  const switchId = `game-cfg-${f.name}`;
                  const raw = values[f.name] ?? f.default ?? "";
                  const checked = String(raw).toLowerCase() === "true";
                  const modified = isModified(f);
                  return (
                    <div
                      key={f.name}
                      title={f.help ? `${t(f.label)} — ${t(f.help)}` : t(f.label)}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[#F7F8FC] px-4 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <label
                          htmlFor={switchId}
                          className="cursor-pointer truncate text-[13px] font-medium text-[#14161F] select-none"
                        >
                          {t(f.label)}
                        </label>
                        {modified && (
                          <span
                            aria-label={t("已修改")}
                            title={t("已修改")}
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2B3AE8]"
                          />
                        )}
                      </div>
                      <Switch
                        id={switchId}
                        checked={checked}
                        disabled={disabled}
                        onChange={(next) => updateField(f.name, next ? "true" : "false")}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* VIEW B: Advanced Game Settings (Mobile C3 Clean Filter Strip + Desktop Filter Bar) */
        <div className="space-y-3.5 sm:space-y-4">
          {/* Mobile C3: Full-width Search + Understated Text Filter Strip */}
          <div className="space-y-2.5 sm:hidden">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A90A6]" />
              <Input
                placeholder={t("搜索参数名称或说明...")}
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                className="h-9 bg-[#F7F8FC] pl-8.5 pr-8 text-xs focus:bg-white"
              />
              {query && (
                <button
                  type="button"
                  aria-label={t("清空搜索")}
                  onClick={() => handleQueryChange("")}
                  className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[#8A90A6] hover:bg-[#E8ECF5] hover:text-[#14161F]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-y border-[#EEF0F7] py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2.5">
                {advancedScopes.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setMobileSheet("filter")}
                      className={cx(
                        "inline-flex shrink-0 items-center gap-0.5 font-medium text-[#14161F] transition-colors hover:text-[var(--gp-accent)]",
                        focusRing,
                      )}
                    >
                      <span>{t(activeScope)}</span>
                      <ChevronDown className="h-3.5 w-3.5 text-[#8A90A6]" />
                    </button>
                    <span className="h-3 w-px shrink-0 bg-[#E3E6F2]" aria-hidden />
                  </>
                )}

                {categories.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setMobileSheet("filter")}
                      className={cx(
                        "inline-flex min-w-0 items-center gap-0.5 font-medium transition-colors hover:text-[var(--gp-accent)]",
                        normalizedQuery ? "text-[#8A90A6]" : "text-[#14161F]",
                        focusRing,
                      )}
                    >
                      <span className="truncate">{t(compactCategoryLabel)}</span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8A90A6]" />
                    </button>
                    <span className="h-3 w-px shrink-0 bg-[#E3E6F2]" aria-hidden />
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setFilter((prev) => (prev === "modified" ? "all" : "modified"))}
                  className={cx(
                    "inline-flex shrink-0 items-center gap-1 transition-colors",
                    filter === "modified"
                      ? "font-semibold text-[var(--gp-accent)]"
                      : "text-[#5B6075] hover:text-[#14161F]",
                    focusRing,
                  )}
                >
                  <span>{t("仅看已改")}</span>
                  {currentScopeModifiedCount > 0 && (
                    <span
                      className={cx(
                        "rounded px-1 font-mono text-[10px] font-semibold",
                        filter === "modified"
                          ? "bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]"
                          : "bg-[#EEF0F7] text-[#5B6075]",
                      )}
                    >
                      {currentScopeModifiedCount}
                    </span>
                  )}
                </button>
              </div>

              <span className="shrink-0 pl-1 text-[11px] tabular-nums text-[#8A90A6]">
                {matchedAdvancedFields.length} {t("项")}
              </span>
            </div>

            {showSingleWorldGenBadge && (
              <div className="flex items-center gap-2">
                <Badge tone="warning">{t("仅新世界生效")}</Badge>
              </div>
            )}
          </div>

          {/* Desktop Filter Bar */}
          <div className="hidden flex-wrap items-center justify-between gap-3 border-y border-[#EEF0F7] py-3 sm:flex">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {categories.length > 1 &&
                (categories.length <= 4 ? (
                  <Segmented
                    size="sm"
                    label={t("参数分类")}
                    value={normalizedQuery ? "" : activeCategory}
                    onChange={(cat) => {
                      handleQueryChange("");
                      setActiveCategory(cat);
                    }}
                    items={categories.map((cat) => ({ value: cat, label: t(cat) }))}
                  />
                ) : (
                  <Select
                    aria-label={t("参数分类")}
                    value={activeCategory}
                    onChange={(e) => {
                      handleQueryChange("");
                      setActiveCategory(e.target.value);
                    }}
                    className="h-8 w-auto min-w-[168px] text-xs"
                  >
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {t(cat)}
                      </option>
                    ))}
                  </Select>
                ))}
            </div>

            <div className="ml-auto flex w-auto items-center gap-2">
              <div className="relative w-44 flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A90A6]" />
                <Input
                  placeholder={t("搜索参数...")}
                  value={query}
                  onChange={(e) => handleQueryChange(e.target.value)}
                  className="h-8 bg-white pl-8 text-xs"
                />
              </div>

              <Segmented
                size="sm"
                label={t("全部或已修改过滤")}
                value={filter}
                onChange={(v) => setFilter(v as "all" | "modified")}
                items={[
                  { value: "all", label: t("全部") },
                  {
                    value: "modified",
                    title: currentScopeModifiedCount > 0 ? tf("已修改 {v0} 项", { v0: currentScopeModifiedCount }) : t("暂无已修改参数"),
                    label: (
                      <span className="relative inline-flex items-center">
                        {t("已改")}
                        {currentScopeModifiedCount > 0 && (
                          <span
                            aria-hidden
                            className="pointer-events-none absolute -right-1.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#2B3AE8]"
                          />
                        )}
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="hidden min-h-6 flex-wrap items-center gap-2 text-xs text-[#8A90A6] sm:flex">
              {showSingleWorldGenBadge && <Badge tone="warning">{t("仅新世界生效")}</Badge>}
              <span className="tabular-nums">
                {t("共")} {matchedAdvancedFields.length} {t("项")}
                {currentScopeModifiedCount > 0 ? tf(" · 已改 {v0} 项", { v0: currentScopeModifiedCount }) : ""}
              </span>
            </div>

            <div
              ref={resultsWrapRef}
              style={lockedResultsMinHeight ? { minHeight: `${lockedResultsMinHeight}px` } : undefined}
              className="gp-scrollbar min-h-[clamp(240px,38dvh,360px)] max-h-[clamp(360px,54dvh,560px)] space-y-5 overflow-y-auto overscroll-contain pr-1.5 [overflow-anchor:none] sm:min-h-[420px] sm:max-h-none sm:overflow-visible sm:pr-0"
            >
              {visibleCategories.map((cat) => {
                const groupFields = matchedAdvancedFields.filter(
                  (f) => parseGroupParts(f.group).category === cat,
                );
                if (groupFields.length === 0) return null;
                const isWorldGen = cat.startsWith("生成 ·") || cat.includes("世界生成");

                return (
                  <section
                    key={cat}
                    className={cx(
                      visibleCategories.length > 1 && "border-t border-[#EEF0F7] pt-4 first:border-t-0 first:pt-0",
                    )}
                  >
                    {visibleCategories.length > 1 && (
                      <div className="mb-3 flex items-center gap-2">
                        <h4 className="text-xs font-semibold text-[#5B6075]">{t(cat)}</h4>
                        {isWorldGen && <Badge tone="warning">{t("仅新世界生效")}</Badge>}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                      {groupFields.map((f) => (
                        <ConfigFieldControl
                          key={f.name}
                          field={f}
                          rawVal={values[f.name] ?? f.default ?? ""}
                          modified={isModified(f)}
                          dynamicOptions={f.optionsSource === CONFIG_OPTIONS_SOURCE_ADDON_MAPS ? addonMapOptions : undefined}
                          disabled={disabled}
                          onUpdate={(val) => updateField(f.name, val)}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}

              {matchedAdvancedFields.length === 0 && (
                <div className="flex min-h-[clamp(240px,38dvh,360px)] flex-col items-center justify-center gap-2 text-center text-sm text-[#8A90A6] sm:min-h-[320px]">
                  <span>{filter === "modified" && !normalizedQuery ? t("当前范围暂无已修改的参数") : t("未找到匹配参数")}</span>
                  {filter === "modified" && !normalizedQuery && (
                    <button
                      type="button"
                      onClick={() => setFilter("all")}
                      className="text-xs font-medium text-[var(--gp-accent)] hover:underline"
                    >
                      {t("查看全部参数")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Dedicated Bottom Sheet 1: Scope & Category Picker (Airy, single-purpose) */}
      <MobileConfigSheet
        open={mobileSheet === "filter"}
        title={t("切换范围与分类")}
        onClose={() => setMobileSheet(null)}
        footer={
          <div className="flex items-center justify-between gap-3">
            {!disabled ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={activeModifiedCount === 0}
                icon={<Undo2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  restoreActiveDefaults();
                  setMobileSheet(null);
                }}
              >
                {t("恢复默认")}
              </Button>
            ) : (
              <div />
            )}
            <Button type="button" size="sm" variant="primary" onClick={() => setMobileSheet(null)}>
              {t("完成")}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {advancedScopes.length > 1 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#5B6075]">{t("世界维度")}</div>
              <div className="grid grid-cols-2 gap-2.5">
                {advancedScopes.map((scope) => {
                  const scopeDisabled = isDst && scope === "洞穴世界" && !cavesEnabled;
                  const active = activeScope === scope;
                  return (
                    <button
                      key={scope}
                      type="button"
                      disabled={scopeDisabled}
                      title={scopeDisabled ? t("请先在「基础设置」中开启「启用洞穴世界」") : undefined}
                      onClick={() => {
                        setActiveScope(scope);
                        setQuery("");
                        syncEditorUrl({ view: "advanced", scope });
                      }}
                      className={cx(
                        "flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40",
                        active
                          ? "border-[var(--gp-accent)] bg-[var(--gp-accent-soft)] font-semibold text-[var(--gp-accent)]"
                          : "border-[#E3E6F2] bg-white text-[#3D4258] hover:border-[#C6D4FF]",
                        focusRing,
                      )}
                    >
                      <span>{t(scope)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {categories.length > 1 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#5B6075]">{t("参数分类")}</span>
                <span className="text-[11px] text-[#8A90A6]">{t("共")} {categories.length} {t("个分类")}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {categories.map((cat) => {
                  const active = !normalizedQuery && activeCategory === cat;
                  const count = categoryCountMap.get(cat) || 0;
                  const shortCat = cat.replace(/^(?:规则|生成)\s*·\s*/, "") || cat;
                  const isWorldGen = cat.startsWith("生成 ·") || cat.includes("世界生成");
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        handleQueryChange("");
                        setActiveCategory(cat);
                        setMobileSheet(null);
                      }}
                      className={cx(
                        "flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition",
                        active
                          ? "border-[var(--gp-accent)] bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]"
                          : "border-[#E3E6F2] bg-white text-[#14161F] hover:border-[#C6D4FF]",
                        focusRing,
                      )}
                    >
                      <span className="line-clamp-1 text-[13px] font-semibold leading-snug">{t(shortCat)}</span>
                      <span className={cx("text-[11px] tabular-nums", active ? "text-[var(--gp-accent)]/80" : "text-[#8A90A6]")}>
                        {count} {t("项")}{isWorldGen ? t(" · 仅新世界") : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </MobileConfigSheet>

      {/* Mobile Dedicated Bottom Sheet 2: Presets & Game Version (Airy, spacious cards) */}
      <MobileConfigSheet
        open={mobileSheet === "presets"}
        title={presets.length > 0 && versions.length > 0 && onVersionChange ? t("玩法预设与版本") : presets.length > 0 ? t("玩法预设") : t("游戏版本")}
        onClose={() => setMobileSheet(null)}
        footer={
          <div className="flex justify-end">
            <Button type="button" size="sm" variant="primary" onClick={() => setMobileSheet(null)}>
              {t("完成")}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {versions.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor={`${versionSelectId}-mobile`} className="text-xs font-semibold text-[#5B6075]">
                  {t("游戏版本")}
                </label>
                {upgradeAvailable && (
                  <span className="rounded-full bg-[#EEF1FF] px-2 py-0.5 text-[11px] font-medium text-[#2B3AE8]">
                    {t("可升级至")} {newestVersion}
                  </span>
                )}
              </div>
              {onVersionChange ? (
                <Select
                  id={`${versionSelectId}-mobile`}
                  name="gameVersionMobile"
                  disabled={disabled}
                  value={version && versions.includes(version) ? version : defaultVersion}
                  onChange={(e) => onVersionChange(e.target.value)}
                  className="h-10 font-mono text-xs font-semibold"
                >
                  {versions.map((ver) => {
                    const isNewest = ver === newestVersion && !isFloatingVersionAlias(ver);
                    const isPinnedDefault = ver === defaultVersion && defaultVersion !== newestVersion;
                    return (
                      <option key={ver} value={ver}>
                        {ver}
                        {isNewest ? t(" · 最新") : isPinnedDefault ? t(" · 默认") : ""}
                      </option>
                    );
                  })}
                </Select>
              ) : (
                <div className="rounded-xl border border-[#E3E6F2] bg-[#F7F8FC] px-3.5 py-2.5 font-mono text-xs font-semibold text-[#14161F]">
                  {version || defaultVersion || versions[0]}
                </div>
              )}
            </div>
          )}

          {presets.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-[#5B6075]">{t("一键套用玩法预设")}</div>
              <div className="space-y-2">
                {presets.map((p) => {
                  const active = activePresetId === p.id;
                  const shortName = p.name.replace(/[（(].*[）)]$/, "").trim() || p.name;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        applyPreset(p.id);
                        setMobileSheet(null);
                      }}
                      className={cx(
                        "flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition disabled:opacity-50",
                        active
                          ? "border-[var(--gp-accent)] bg-[var(--gp-accent-soft)]"
                          : "border-[#E3E6F2] bg-white hover:border-[#C6D4FF]",
                        focusRing,
                      )}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className={cx("text-sm font-semibold", active ? "text-[var(--gp-accent)]" : "text-[#14161F]")}>
                          {t(shortName)}
                        </div>
                        {p.description && (
                          <div className="text-xs leading-relaxed text-[#5B6075]">{t(p.description)}</div>
                        )}
                      </div>
                      {active && <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gp-accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </MobileConfigSheet>
    </div>
  );
}

function MobileConfigSheet({
  open,
  title,
  onClose,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useWebI18n();
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:hidden">
      <div
        aria-hidden
        onClick={onClose}
        className="gp-fade-in absolute inset-0 bg-[#14161F]/38 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="gp-modal-in relative flex max-h-[80dvh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-[#E3E6F2] bg-white shadow-[0_-20px_50px_-20px_rgba(20,22,31,0.35)]"
      >
        <div className="flex shrink-0 flex-col items-center border-b border-[#EEF0F7] px-5 pb-3.5 pt-2.5">
          <span className="mb-2.5 h-1 w-9 rounded-full bg-[#D5DAEE]" aria-hidden />
          <div className="flex w-full items-center justify-between gap-3">
            <h3 className="text-[15px] font-semibold text-[#14161F]">{title}</h3>
            <button
              type="button"
              aria-label={t("关闭")}
              onClick={onClose}
              className={cx(
                "flex h-8 w-8 items-center justify-center rounded-full bg-[#F4F6FB] text-[#5B6075] transition-colors hover:bg-[#E8ECF5] hover:text-[#14161F]",
                focusRing,
              )}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="gp-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t border-[#EEF0F7] bg-[#FAFBFD] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function ConfigFieldControl({
  field: f,
  rawVal,
  modified,
  dynamicOptions,
  disabled,
  onUpdate,
}: {
  field: AppConfigField;
  rawVal: string;
  modified: boolean;
  dynamicOptions?: AppConfigOption[];
  disabled?: boolean;
  onUpdate: (val: string) => void;
}) {
  const { locale, t } = useWebI18n();
  const displayLabel = locale === "en" && f.labelEn ? f.labelEn : t(f.label);
  const displayHelp = f.help ? (locale === "en" && f.helpEn ? f.helpEn : t(f.help)) : "";
  const selectOptions = useMemo(() => {
    if (f.type !== "select") return f.options || [];
    if (f.optionsSource === CONFIG_OPTIONS_SOURCE_ADDON_MAPS) {
      return mergeDynamicFieldOptions(f.options, dynamicOptions || [], rawVal);
    }
    return f.options || [];
  }, [dynamicOptions, f.options, f.optionsSource, f.type, rawVal]);
  const id = `game-cfg-${f.name}`;
  const isSlider = f.type === "number" && f.min !== undefined && f.max !== undefined;
  const numVal = Number(rawVal || f.default || f.min || 0);
  const min = f.min ?? 0;
  const max = f.max ?? 100;
  const step = f.step ?? 1;
  const pct = max > min ? Math.min(100, Math.max(0, ((numVal - min) / (max - min)) * 100)) : 0;
  const isKleiToken = f.name === "clusterToken" || f.name === "identity.clusterToken";
  const checked = String(rawVal).toLowerCase() === "true";

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <label
            htmlFor={id}
            title={displayHelp ? `${displayLabel} (${f.name}) — ${displayHelp}` : `${displayLabel} (${f.name})`}
            className="truncate text-[13px] font-medium text-[#3D4258]"
          >
            {displayLabel}
            {f.required && <span className="ml-1 text-[#D92D20]">*</span>}
          </label>
          {modified && <span className="shrink-0 text-[11px] font-medium text-[var(--gp-accent)]">{t("已改")}</span>}
        </div>

        {isKleiToken ? (
          <a
            href={KLEI_TOKEN_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--gp-accent)] hover:underline"
          >
            {t("获取 Klei 令牌")}
            <ExternalLink className="h-3 w-3" />
          </a>
        ) : isSlider ? (
          <Mono className="text-xs font-semibold text-[var(--gp-accent)]">{rawVal}</Mono>
        ) : null}
      </div>

      {f.type === "boolean" ? (
        <div className="flex h-10 items-center justify-between rounded-xl bg-[#F7F8FC] px-3.5 text-[13px] text-[#5B6075]">
          <span>{checked ? t("已开启") : t("已关闭")}</span>
          <Switch
            id={id}
            checked={checked}
            disabled={disabled}
            onChange={(next) => onUpdate(next ? "true" : "false")}
          />
        </div>
      ) : f.type === "select" ? (
        <Select
          id={id}
          disabled={disabled}
          value={String(rawVal)}
          onChange={(e) => onUpdate(e.target.value)}
          className="h-10 text-[13px]"
        >
          {selectOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {locale === "en" && opt.labelEn ? opt.labelEn : t(opt.label)}
            </option>
          ))}
        </Select>
      ) : isSlider ? (
        <div className="pt-1.5">
          <div className="relative flex h-5 items-center">
            <input
              id={id}
              type="range"
              min={min}
              max={max}
              step={step}
              disabled={disabled}
              value={numVal}
              onChange={(e) => onUpdate(e.target.value)}
              className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#E3E6F2] accent-[var(--gp-accent)]"
              style={{
                background: `linear-gradient(to right, var(--gp-accent) 0%, var(--gp-accent) ${pct}%, #E3E6F2 ${pct}%, #E3E6F2 100%)`,
              }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#8A90A6]">
            <span>{min}</span>
            <span>{max}</span>
          </div>
        </div>
      ) : (
        <Input
          id={id}
          type={f.type === "password" ? "password" : f.type === "number" ? "number" : "text"}
          disabled={disabled}
          value={String(rawVal)}
          placeholder={f.default || ""}
          onChange={(e) => onUpdate(e.target.value)}
          className="h-10 text-[13px]"
        />
      )}
    </div>
  );
}
