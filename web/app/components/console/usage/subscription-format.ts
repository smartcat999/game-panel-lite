import { trWeb, trfWeb } from "@/app/lib/i18n";
import { formatCpu, formatGB, parseNumericQuantity } from "../../../console/lib/format";
import type { QuotaOrderItem, ResourcePlanPrice, TenantQuota } from "../../../console/lib/types";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

export const SUBSCRIPTION_STATE_META: Record<string, { label: string; tone: BadgeTone }> = {
  Trialing: { label: "试用中", tone: "accent" },
  Active: { label: "已激活", tone: "success" },
  Grace: { label: "宽限期", tone: "warning" },
  Suspended: { label: "已过宽限期", tone: "danger" },
  None: { label: "未开通", tone: "neutral" },
};

export const ORDER_STATE_META: Record<string, { label: string; tone: BadgeTone }> = {
  Paid: { label: "已生效", tone: "success" },
  Pending: { label: "待支付", tone: "warning" },
  Cancelled: { label: "已撤销", tone: "neutral" },
};

export const ORDER_SOURCE_LABEL: Record<string, string> = {
  Trial: "新手试用",
  Redeem: "兑换码",
  AdminGrant: "管理员发放",
  Checkout: "在线购买",
};

export type QuotaDimension = keyof TenantQuota;

export const QUOTA_DIMENSIONS: Array<{ key: QuotaDimension; label: string; unit: string }> = [
  { key: "cpu", label: "CPU", unit: "核" },
  { key: "memory", label: "内存", unit: "GB" },
  { key: "storage", label: "存储", unit: "GB" },
  { key: "instances", label: "服务器", unit: "台" },
  { key: "backups", label: "备份", unit: "份" },
  { key: "backupStorage", label: "备份空间", unit: "GB" },
];

export const DAY_MS = 24 * 60 * 60 * 1000;

export const trimNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Numeric value of a quota dimension in display units (cores, GB, count). */
export function quotaValue(q: TenantQuota | undefined, key: QuotaDimension): number {
  return parseNumericQuantity(q?.[key] || "0");
}

export function formatQuotaValue(q: TenantQuota | undefined, key: QuotaDimension): string {
  const raw = q?.[key] || "0";
  if (key === "cpu") return formatCpu(raw);
  if (key === "memory" || key === "storage" || key === "backupStorage") return formatGB(raw);
  if (key === "relayTraffic") return formatRelayTrafficQuota(q?.[key]);
  if (key === "relayBandwidth") return formatRelayBandwidthQuota(q?.[key]);
  if (key === "relayRooms") return trfWeb("{count} 个房间", { count: trimNum(parseNumericQuantity(raw)) });
  if (key === "p2pRooms") return trfWeb("{count} 个 P2P 房间", { count: trimNum(parseNumericQuantity(raw)) });
  const count = trimNum(parseNumericQuantity(raw));
  return key === "instances" ? trfWeb("{count} 台", { count }) : trfWeb("{count} 份", { count });
}

export function parseBytesQuantity(raw: string | undefined): number {
  const s = (raw || "").trim();
  if (!s) return 0;
  const m = /^(\d+(?:\.\d+)?)\s*(Ki|Mi|Gi|Ti|K|M|G|T)?$/i.exec(s);
  if (!m) return 0;
  const val = Number(m[1]);
  const unit = (m[2] || "").toLowerCase();
  const mult: Record<string, number> = {
    "": 1,
    ki: 1024,
    k: 1000,
    mi: 1024 * 1024,
    m: 1000 * 1000,
    gi: 1024 * 1024 * 1024,
    g: 1000 * 1000 * 1000,
    ti: 1024 ** 4,
    t: 1000 ** 4,
  };
  return Math.round(val * (mult[unit] ?? 1));
}

export function formatRelayTrafficQuota(raw: string | undefined, fallback = "3 GB / 月"): string {
  const bytes = parseBytesQuantity(raw);
  if (bytes <= 0) return trWeb(fallback);
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return trfWeb("{val} GB / 月", { val: trimNum(Math.round(gb * 10) / 10) });
  const mb = bytes / (1024 * 1024);
  return trfWeb("{val} MB / 月", { val: trimNum(Math.round(mb)) });
}

export function formatRelayBandwidthQuota(raw: string | undefined, fallback = "512 KB/s"): string {
  const bps = parseBytesQuantity(raw);
  if (bps <= 0) return fallback;
  const mbps = bps / (1024 * 1024);
  if (mbps >= 1) return `${trimNum(Math.round(mbps * 10) / 10)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

export function formatRelayBandwidthBps(bps: number, unlimited?: boolean): string {
  if (unlimited || bps <= 0) return trWeb("不限速");
  const mbps = bps / (1024 * 1024);
  if (mbps >= 1) return `${trimNum(Math.round(mbps * 10) / 10)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

export function formatRelayRoomsQuota(raw: string | undefined, fallback = "1 个"): string {
  const n = Math.floor(parseNumericQuantity(raw || "0"));
  return n > 0 ? trfWeb("{count} 个", { count: n }) : trWeb(fallback);
}

export function formatP2PRoomsQuota(raw: string | undefined): string {
  const n = Math.floor(parseNumericQuantity(raw || "0"));
  return n > 0 ? trfWeb("支持 · {count} 个房间", { count: n }) : trWeb("不支持");
}

export function formatPrice(price: ResourcePlanPrice | undefined): { amount: string; cycle: string } | null {
  if (!price) return null;
  const cycle = trfWeb("/ {days} 天", { days: price.durationDays });
  if (!price.amountCents) return { amount: trWeb("免费"), cycle };
  const symbol = price.currency === "USD" ? "$" : "¥";
  const cents = price.amountCents;
  return { amount: `${symbol}${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`, cycle };
}

/** "trial:4599dcf8-…-c223459730c0" -> "trial…30c0" */
export function shortOrderId(id: string): string {
  if (id.length <= 12) return id;
  const prefix = /^([a-z]+)[:-]/i.exec(id)?.[1] ?? "";
  return `${prefix}…${id.slice(-4)}`;
}

export function orderSourceText(order: QuotaOrderItem, planName: string): string {
  return trfWeb("{planName} · {source} · {days} 天", {
    planName,
    source: trWeb(ORDER_SOURCE_LABEL[order.source] || order.source),
    days: order.durationDays,
  });
}

export function daysUntil(iso: string | undefined, now: number): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.ceil((t - now) / DAY_MS));
}
