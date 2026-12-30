"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type WebLocale = "zh" | "en";

const STORAGE_KEY = "gp.web.locale";
let activeWebLocale: WebLocale = "zh";

// Lazy-loaded English dictionary slices so default Chinese sessions ship 0 KB of EN dictionaries
// and non-admin English sessions never download the admin dictionary.
let enCoreDict: Record<string, string> | null = null;
let enConsoleDict: Record<string, string> | null = null;
let enGamesDict: Record<string, string> | null = null;
let enAdminDict: Record<string, string> | null = null;
let mergedEnDict: Record<string, string> = {};

let baseLoadPromise: Promise<void> | null = null;
let adminLoadPromise: Promise<void> | null = null;

function isEnBaseReady(): boolean {
  return Boolean(enCoreDict && enConsoleDict && enGamesDict);
}

function rebuildMergedEnDict(): void {
  // Preserve historical override precedence: games < console < admin < core.
  mergedEnDict = {
    ...(enGamesDict ?? {}),
    ...(enConsoleDict ?? {}),
    ...(enAdminDict ?? {}),
    ...(enCoreDict ?? {}),
  };
}

function ensureEnBaseLoaded(): Promise<void> {
  if (isEnBaseReady()) {
    return Promise.resolve();
  }
  if (!baseLoadPromise) {
    baseLoadPromise = Promise.all([
      import("./en"),
      import("./en_console"),
      import("./en_games"),
    ])
      .then(([coreMod, consoleMod, gamesMod]) => {
        enCoreDict = coreMod.WEB_EN_CORE;
        enConsoleDict = consoleMod.WEB_EN_CONSOLE;
        enGamesDict = gamesMod.WEB_EN_GAMES;
        rebuildMergedEnDict();
      })
      .catch((err) => {
        baseLoadPromise = null;
        throw err;
      });
  }
  return baseLoadPromise;
}

function ensureEnAdminLoaded(): Promise<void> {
  if (enAdminDict) {
    return Promise.resolve();
  }
  if (!adminLoadPromise) {
    adminLoadPromise = import("./en_admin")
      .then((adminMod) => {
        enAdminDict = adminMod.WEB_EN_ADMIN;
        rebuildMergedEnDict();
      })
      .catch((err) => {
        adminLoadPromise = null;
        throw err;
      });
  }
  return adminLoadPromise;
}

function ensureEnSlicesLoaded(includeAdmin: boolean): Promise<void> {
  const tasks: Promise<void>[] = [ensureEnBaseLoaded()];
  if (includeAdmin) {
    tasks.push(ensureEnAdminLoaded());
  }
  return Promise.all(tasks).then(() => undefined);
}

function readInitialWebLocale(): WebLocale {
  if (typeof window === "undefined") return "zh";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "zh") {
      activeWebLocale = saved;
      return saved;
    }
  } catch {
    /* ignore */
  }
  activeWebLocale = "zh";
  return "zh";
}

export function getWebLocale(): WebLocale {
  return activeWebLocale;
}

export function trWeb(text: string): string {
  return translateWeb(text, activeWebLocale);
}

export function trfWeb(template: string, params: Record<string, string | number>): string {
  return formatWeb(template, params, activeWebLocale);
}

export function translateWeb(text: string, locale: WebLocale): string {
  if (locale === "zh" || !text) return text;
  return mergedEnDict[text] ?? text;
}

export function formatWeb(
  template: string,
  params: Record<string, string | number>,
  locale: WebLocale,
): string {
  const base = translateWeb(template, locale);
  return base.replace(/\{(\w+)\}/g, (_, key: string) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`,
  );
}

interface WebI18nContextValue {
  locale: WebLocale;
  setLocale: (next: WebLocale) => void;
  toggleLocale: () => void;
  t: (text: string) => string;
  tf: (template: string, params: Record<string, string | number>) => string;
}

const WebI18nContext = createContext<WebI18nContextValue>({
  locale: "zh",
  setLocale: () => undefined,
  toggleLocale: () => undefined,
  t: (text) => text,
  tf: (template, params) => formatWeb(template, params, "zh"),
});

export function WebI18nProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isAdminRoute = Boolean(pathname?.startsWith("/console/admin"));
  const [locale, setLocaleState] = useState<WebLocale>("zh");
  const [dictRev, setDictRev] = useState(0);

  useEffect(() => {
    const initial = readInitialWebLocale();
    if (initial !== "en") {
      setLocaleState("zh");
      return;
    }
    let cancelled = false;
    void ensureEnSlicesLoaded(isAdminRoute)
      .then(() => {
        if (!cancelled) {
          setLocaleState("en");
          setDictRev((v) => v + 1);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLocaleState("en");
        }
      });
    return () => {
      cancelled = true;
    };
    // Initial hydration reads localStorage once; route-driven admin slice loads in the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    activeWebLocale = locale;
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      /* ignore */
    }
    if (locale !== "en") return;
    if (isEnBaseReady() && (!isAdminRoute || enAdminDict)) return;
    let cancelled = false;
    void ensureEnSlicesLoaded(isAdminRoute)
      .then(() => {
        if (!cancelled) {
          setDictRev((v) => v + 1);
        }
      })
      .catch(() => {
        /* ignore transient chunk load errors */
      });
    return () => {
      cancelled = true;
    };
  }, [locale, isAdminRoute]);

  const setLocale = useCallback(
    (next: WebLocale) => {
      activeWebLocale = next;
      if (next === "en" && (!isEnBaseReady() || (isAdminRoute && !enAdminDict))) {
        void ensureEnSlicesLoaded(isAdminRoute)
          .then(() => {
            setLocaleState("en");
            setDictRev((v) => v + 1);
          })
          .catch(() => {
            setLocaleState("en");
          });
        return;
      }
      setLocaleState(next);
    },
    [isAdminRoute],
  );

  const toggleLocale = useCallback(() => {
    const next: WebLocale = activeWebLocale === "zh" ? "en" : "zh";
    setLocale(next);
  }, [setLocale]);

  const t = useCallback(
    (text: string) => {
      void dictRev;
      return translateWeb(text, locale);
    },
    [locale, dictRev],
  );
  const tf = useCallback(
    (template: string, params: Record<string, string | number>) => {
      void dictRev;
      return formatWeb(template, params, locale);
    },
    [locale, dictRev],
  );

  const value = useMemo(
    () => ({ locale, setLocale, toggleLocale, t, tf }),
    [locale, setLocale, toggleLocale, t, tf],
  );

  return <WebI18nContext.Provider value={value}>{children}</WebI18nContext.Provider>;
}

export function useWebI18n(): WebI18nContextValue {
  return useContext(WebI18nContext);
}
