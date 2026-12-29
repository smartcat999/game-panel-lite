"use client";

import { useMemo } from "react";
import { focusRing } from "./ui";
import { useWebI18n } from "@/app/lib/i18n";

export interface HistogramDatum {
  timestamp?: string;
  isError?: boolean;
}

export interface HistogramBucket {
  startTime: string;
  endTime: string;
  total: number;
  errors: number;
}

interface HistogramBounds {
  startMs: number;
  endMs: number;
  stepMs: number;
}

const WINDOW_DURATION_MS: Record<string, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function parseWindowDurationMs(windowKey?: string): number | null {
  if (!windowKey) return null;
  const key = windowKey.trim().toLowerCase();
  if (WINDOW_DURATION_MS[key]) return WINDOW_DURATION_MS[key];
  const match = key.match(/^(\d+)([mhd])$/);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (match[2] === "m") return value * 60 * 1000;
  if (match[2] === "h") return value * 60 * 60 * 1000;
  return value * 24 * 60 * 60 * 1000;
}

function resolveHistogramBounds(
  timestampsMs: number[],
  bucketCount: number,
  windowKey?: string,
): HistogramBounds | null {
  if (timestampsMs.length === 0) return null;
  let minTs = timestampsMs[0];
  let maxTs = timestampsMs[0];
  for (let i = 1; i < timestampsMs.length; i += 1) {
    if (timestampsMs[i] < minTs) minTs = timestampsMs[i];
    if (timestampsMs[i] > maxTs) maxTs = timestampsMs[i];
  }
  const minSpanMs = parseWindowDurationMs(windowKey) ?? 60 * 1000;
  const endMs = maxTs;
  const startMs = Math.min(minTs, endMs - minSpanMs);
  const spanMs = Math.max(minSpanMs, endMs - startMs);
  return {
    startMs,
    endMs,
    stepMs: spanMs / bucketCount,
  };
}

function bucketIndexFor(tsMs: number, bounds: HistogramBounds, bucketCount: number): number {
  const raw = Math.floor((tsMs - bounds.startMs) / bounds.stepMs);
  if (raw < 0) return 0;
  if (raw >= bucketCount) return bucketCount - 1;
  return raw;
}

function formatBucketClock(ms: number, longSpan: boolean, showSeconds = false): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (longSpan) {
    const mon = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${mon}-${day} ${hh}:${mm}`;
  }
  if (!showSeconds) return `${hh}:${mm}`;
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function filterByHistogramBucket<T>(
  items: T[],
  getTimestamp: (item: T) => string | undefined,
  windowKey: string,
  bucketIndex: number | null,
  bucketCount = 24,
): T[] {
  if (bucketIndex === null || bucketIndex < 0 || bucketIndex >= bucketCount) {
    return items;
  }
  const validMs: number[] = [];
  for (const item of items) {
    const raw = getTimestamp(item);
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) validMs.push(ms);
  }
  const bounds = resolveHistogramBounds(validMs, bucketCount, windowKey);
  if (!bounds) return items;
  return items.filter((item) => {
    const raw = getTimestamp(item);
    if (!raw) return false;
    const ms = Date.parse(raw);
    if (Number.isNaN(ms)) return false;
    return bucketIndexFor(ms, bounds, bucketCount) === bucketIndex;
  });
}

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export function TimelineHistogram({
  title,
  windowKey,
  items,
  buckets: serverBuckets,
  selectedBucket,
  onSelectBucket,
  onlyErrors = false,
  onToggleOnlyErrors,
  bucketCount = 24,
  className,
}: {
  title: string;
  windowKey: string;
  items: HistogramDatum[];
  buckets?: HistogramBucket[];
  selectedBucket: number | null;
  onSelectBucket: (idx: number | null) => void;
  onlyErrors?: boolean;
  onToggleOnlyErrors?: () => void;
  bucketCount?: number;
  className?: string;
}) {
  const { t, tf } = useWebI18n();
  const model = useMemo(() => {
    if (serverBuckets && serverBuckets.length > 0) {
      const startMs = Date.parse(serverBuckets[0].startTime);
      const endMs = Date.parse(serverBuckets[serverBuckets.length - 1].endTime);
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
        const buckets = serverBuckets.map((b) => ({
          total: Math.max(0, b.total),
          errors: Math.max(0, b.errors),
        }));
        const total = buckets.reduce((acc, b) => acc + b.total, 0);
        const errorTotal = buckets.reduce((acc, b) => acc + b.errors, 0);
        const maxCount = Math.max(...buckets.map((b) => b.total), 1);
        return {
          bounds: {
            startMs,
            endMs,
            stepMs: (endMs - startMs) / buckets.length,
          },
          buckets,
          maxCount,
          total,
          errorTotal,
        };
      }
    }
    const parsed: Array<{ ms: number; isError: boolean }> = [];
    const tsOnly: number[] = [];
    for (const item of items) {
      if (!item.timestamp) continue;
      const ms = Date.parse(item.timestamp);
      if (Number.isNaN(ms)) continue;
      parsed.push({ ms, isError: Boolean(item.isError) });
      tsOnly.push(ms);
    }
    const bounds = resolveHistogramBounds(tsOnly, bucketCount, windowKey);
    const buckets = Array.from({ length: bucketCount }, () => ({ total: 0, errors: 0 }));
    if (bounds) {
      for (const p of parsed) {
        const idx = bucketIndexFor(p.ms, bounds, bucketCount);
        buckets[idx].total += 1;
        if (p.isError) buckets[idx].errors += 1;
      }
    }
    const maxCount = Math.max(...buckets.map((b) => b.total), 1);
    const errorTotal = parsed.filter((p) => p.isError).length;
    return { bounds, buckets, maxCount, total: parsed.length, errorTotal };
  }, [items, serverBuckets, bucketCount, windowKey]);

  if (!model.bounds || model.total === 0) {
    return null;
  }

  const spanMs = model.bounds.endMs - model.bounds.startMs;
  const longSpan = spanMs >= 48 * 60 * 60 * 1000;
  const showSeconds = !longSpan && spanMs <= 6 * 60 * 60 * 1000;
  const activeStartMs =
    selectedBucket !== null ? model.bounds.startMs + selectedBucket * model.bounds.stepMs : 0;
  const activeEndMs =
    selectedBucket !== null ? model.bounds.startMs + (selectedBucket + 1) * model.bounds.stepMs : 0;

  return (
    <div className={cx("rounded-2xl bg-[#FAFBFD] px-4 py-2.5", className)}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-[#5B6075]">
          <span className="font-medium text-[#14161F]">{title}</span>
          {model.errorTotal > 0 &&
            (onToggleOnlyErrors ? (
              <button
                type="button"
                aria-pressed={onlyErrors}
                onClick={onToggleOnlyErrors}
                className={cx(
                  "rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors",
                  onlyErrors
                    ? "bg-[#DC2626] text-white hover:bg-[#B91C1C]"
                    : "bg-[#FEE4E2] text-[#B42318] hover:bg-[#FECDCA]",
                  focusRing,
                )}
              >
                {onlyErrors ? tf("仅看异常 {errorTotal} 条 ×", { errorTotal: model.errorTotal }) : tf("异常 {errorTotal} 条", { errorTotal: model.errorTotal })}
              </button>
            ) : (
              <span className="font-mono text-[#B42318]">{t("异常")} {model.errorTotal} {t("条")}</span>
            ))}
        </div>
        {selectedBucket !== null ? (
          <button
            type="button"
            onClick={() => onSelectBucket(null)}
            className={cx(
              "inline-flex items-center gap-1.5 rounded-md bg-[var(--gp-accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--gp-accent)] transition-opacity hover:opacity-85",
              focusRing,
            )}
          >
            <span>
              {formatBucketClock(activeStartMs, longSpan, showSeconds)} - {formatBucketClock(activeEndMs, longSpan, showSeconds)}
            </span>
            <span>{t("清除 ×")}</span>
          </button>
        ) : (
          <div className="flex items-center gap-3 text-[11px] text-[#8A90A6]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-xs bg-[var(--gp-accent)] opacity-50" aria-hidden />
              {t("常规")}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-xs bg-[#DC2626]/80" aria-hidden />
              {t("含异常")}
            </span>
          </div>
        )}
      </div>

      <div className="flex h-9 items-end gap-1" role="group" aria-label={title}>
        {model.buckets.map((bucket, idx) => {
          const isSel = selectedBucket === idx;
          const dimmed = selectedBucket !== null && !isSel;
          const startLabel = formatBucketClock(model.bounds!.startMs + idx * model.bounds!.stepMs, longSpan, showSeconds);
          const endLabel = formatBucketClock(model.bounds!.startMs + (idx + 1) * model.bounds!.stepMs, longSpan, showSeconds);
          if (bucket.total === 0) {
            return (
              <div
                key={idx}
                className="flex h-full flex-1 flex-col justify-end"
                title={tf("{startLabel} - {endLabel}：0 条", { startLabel, endLabel })}
              >
                <div className="h-[2px] w-full rounded-full bg-[#E6E9F4]" />
              </div>
            );
          }
          const heightPct = Math.max(16, Math.round((bucket.total / model.maxCount) * 100));
          const hasErrors = bucket.errors > 0;
          const errShare =
            bucket.errors === bucket.total
              ? 100
              : Math.max(35, Math.round((bucket.errors / bucket.total) * 100));
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSelectBucket(isSel ? null : idx)}
              title={tf("{startLabel} - {endLabel}：共 {total} 条{v3}", { startLabel, endLabel, total: bucket.total, v3: hasErrors ? tf("（含异常 {errors} 条）", { errors: bucket.errors }) : "" })}
              aria-label={tf("时段 {startLabel} 到 {endLabel}，共 {total} 条", { startLabel, endLabel, total: bucket.total })}
              aria-pressed={isSel}
              className={cx(
                "group flex h-full flex-1 cursor-pointer flex-col justify-end rounded-xs px-[1px] transition-opacity duration-200",
                dimmed ? "opacity-25 hover:opacity-75" : "opacity-100",
                focusRing,
              )}
            >
              <div
                style={{ height: `${heightPct}%`, animationDelay: `${idx * 10}ms` }}
                className={cx(
                  "gp-bar-grow flex w-full flex-col overflow-hidden rounded-t-[3px] transition-[height,opacity] duration-300 ease-out",
                  isSel ? "opacity-100 ring-1 ring-[var(--gp-accent)]" : "opacity-45 group-hover:opacity-85",
                )}
              >
                {hasErrors ? (
                  <>
                    <div style={{ height: `${errShare}%` }} className="w-full shrink-0 bg-[#DC2626]" />
                    {errShare < 100 && <div className="w-full flex-1 bg-[var(--gp-accent)]" />}
                  </>
                ) : (
                  <div className="h-full w-full bg-[var(--gp-accent)]" />
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div className="mt-1 flex items-center justify-between font-mono text-[10.5px] text-[#8A90A6]">
        <span>{formatBucketClock(model.bounds.startMs, longSpan)}</span>
        <span>{formatBucketClock(model.bounds.endMs, longSpan)}</span>
      </div>
    </div>
  );
}
