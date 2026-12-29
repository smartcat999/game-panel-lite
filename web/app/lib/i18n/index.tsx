"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { WEB_EN } from "./en";

export type WebLocale = "zh" | "en";

const STORAGE_KEY = "gp.web.locale";
let activeWebLocale: WebLocale = "zh";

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
  return WEB_EN[text] ?? text;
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
  const [locale, setLocaleState] = useState<WebLocale>("zh");

  useEffect(() => {
    setLocaleState(readInitialWebLocale());
  }, []);

  useEffect(() => {
    activeWebLocale = locale;
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      /* ignore */
    }
  }, [locale]);

  const setLocale = useCallback((next: WebLocale) => {
    activeWebLocale = next;
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next = prev === "zh" ? "en" : "zh";
      activeWebLocale = next;
      return next;
    });
  }, []);

  const t = useCallback((text: string) => translateWeb(text, locale), [locale]);
  const tf = useCallback(
    (template: string, params: Record<string, string | number>) => formatWeb(template, params, locale),
    [locale],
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
