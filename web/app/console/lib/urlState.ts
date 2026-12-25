/**
 * Shared URL query parameter helpers for console tabs and list filters.
 *
 * Conventions:
 * - Top-level page tabs: `?tab=` (default tab omitted)
 * - Card-level secondary tabs: `?section=` (default section omitted)
 * - List filters: semantic keys (`?source=`, `?category=`, `?provider=`, `?status=`, `?app=`, `?view=`, `?repo=`)
 * - Always omit default values (`all`, first tab, `cards`) to keep URLs clean.
 * - Always preserve `window.history.state` so Next.js App Router history remains intact.
 */

export function readUrlParam(key: string): string | null {
  if (typeof window === "undefined") return null;
  const val = new URLSearchParams(window.location.search).get(key);
  if (val === null) return null;
  const trimmed = val.trim();
  return trimmed ? trimmed : null;
}

export function readUrlEnum<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const val = readUrlParam(key);
  if (val && (allowed as readonly string[]).includes(val)) {
    return val as T;
  }
  return fallback;
}

export interface PatchUrlOptions {
  /** Use `"replace"` for tab/filter changes (default) and `"push"` when opening a detail item. */
  mode?: "replace" | "push";
  /** Start from an empty query string instead of merging with current query parameters. */
  clearAll?: boolean;
}

export function patchUrlParams(
  patch: Record<string, string | null | undefined>,
  options?: PatchUrlOptions,
): void {
  if (typeof window === "undefined") return;
  const sp = options?.clearAll
    ? new URLSearchParams()
    : new URLSearchParams(window.location.search);

  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === "") {
      sp.delete(k);
    } else {
      sp.set(k, v);
    }
  }

  const qs = sp.toString();
  const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
  const curUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl === curUrl) return;

  if (options?.mode === "push") {
    window.history.pushState(window.history.state, "", nextUrl);
  } else {
    window.history.replaceState(window.history.state, "", nextUrl);
  }
}
