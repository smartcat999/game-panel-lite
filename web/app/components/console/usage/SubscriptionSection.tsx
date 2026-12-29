"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConsole } from "../../../console/ConsoleProvider";
import { formatDateTime } from "../../../console/lib/format";
import { errorMessage } from "../../../console/lib/session";
import type { ResourcePlanItem, Tenant, TenantQuota, TenantRelayQuotaStatus } from "../../../console/lib/types";
import { Button, Input, Skeleton } from "../ui";
import {
  SUBSCRIPTION_STATE_META,
  daysUntil,
  formatP2PRoomsQuota,
  formatPrice,
  formatQuotaValue,
  formatRelayBandwidthBps,
  formatRelayBandwidthQuota,
  formatRelayRoomsQuota,
  formatRelayTrafficQuota,
  quotaValue,
  trimNum,
  type QuotaDimension,
} from "./subscription-format";
import { useWebI18n } from "@/app/lib/i18n";

const COMPARE_ROWS: Array<{ key: QuotaDimension; label: string }> = [
  { key: "cpu", label: "CPU" },
  { key: "memory", label: "内存" },
  { key: "storage", label: "存储" },
  { key: "instances", label: "服务器" },
];

function sortPlans(items: ResourcePlanItem[]): ResourcePlanItem[] {
  return [...items].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || quotaValue(a.quota, "cpu") - quotaValue(b.quota, "cpu"),
  );
}

function AddonPlus({ addon, dim }: { addon?: TenantQuota; dim: QuotaDimension }) {
  const v = quotaValue(addon, dim);
  if (v <= 0) return null;
  return <span className="ml-1 text-[12px] font-medium text-[#2B3AE8]">+{trimNum(v)}</span>;
}

export function SubscriptionSection({
  tenant,
  tenantObj,
  canManageTenant,
}: {
  tenant: string;
  tenantObj: Tenant | undefined;
  canManageTenant: boolean;
}) {
  const { t, tf } = useWebI18n();
  const { apiFetch, toast, reload } = useConsole();
  const [plans, setPlans] = useState<ResourcePlanItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [target, setTarget] = useState("");
  const [redeeming, setRedeeming] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [now] = useState(() => Date.now());

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/apis/core.gamepanel.io/v1/resourceplans?fieldSelector=published=true");
      if (res.ok) {
        const data = await res.json();
        setPlans(Array.isArray(data?.items) ? data.items : []);
      }
    } catch {
      /* transient fetch failure keeps previous catalog */
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  async function submitRedeem(e: FormEvent) {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    setRedeeming(true);
    try {
      const res = await apiFetch(`/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/redeem`, {
        method: "POST",
        body: JSON.stringify({ code: trimmed }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("兑换失败，请检查兑换码是否有效")));
      toast("success", t("兑换成功，工作区配额已更新"));
      setCode("");
      setTarget("");
      await reload();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("兑换失败"));
    } finally {
      setRedeeming(false);
    }
  }

  function pickTarget(name: string) {
    setTarget(name);
    inputRef.current?.focus();
  }

  const isSubscription = tenantObj?.spec?.billingMode === "Subscription";
  const sub = tenantObj?.status?.subscription;
  const relayQuota = tenantObj?.status?.relay;
  const state = sub?.state && sub.planName ? sub.state : "None";
  const basePlans = useMemo(() => sortPlans(plans.filter((p) => p.planKind !== "Addon")), [plans]);
  const addonPlans = useMemo(() => sortPlans(plans.filter((p) => p.planKind === "Addon")), [plans]);

  if (!isSubscription) {
    const trafficText = relayQuota?.trafficUnlimited
      ? t("不限流量")
      : relayQuota && relayQuota.limitBytes > 0
        ? tf("{v0} GB / 月", { v0: trimNum(Math.round((relayQuota.limitBytes / (1024 * 1024 * 1024)) * 10) / 10) })
        : t("3 GB / 月");
    const speedText = relayQuota
      ? formatRelayBandwidthBps(relayQuota.maxBandwidthBps, relayQuota.bandwidthUnlimited)
      : "512 KB/s";
    const roomsText = relayQuota?.roomsUnlimited
      ? t("不限房间数")
      : tf("{v0} 个房间", { v0: relayQuota?.maxLeases || 1 });
    const p2pActive = Boolean(relayQuota?.p2pUnlimited || relayQuota?.p2pEnabled);
    const p2pText = relayQuota?.p2pUnlimited
      ? t("已开启（不限房间数）")
      : relayQuota?.p2pEnabled
        ? tf("已开启（{v0} 个房间）", { v0: relayQuota.maxP2PRooms || 1 })
        : t("未开启");
    return (
      <div className="p-5 sm:p-6">
        <div className="text-[16px] font-semibold text-[#14161F]">{t("手动配额模式")}</div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[#5B6075]">
          {t("当前工作区由平台管理员直接配置配额，不支持通过兑换码变更套餐。")}
        </p>
        <dl className="mt-4 divide-y divide-[#EEF0F7] border-t border-[#EEF0F7] text-[13px] sm:grid sm:grid-cols-4 sm:gap-4 sm:divide-y-0 sm:pt-4">
          <div className="flex items-center justify-between gap-3 py-3 sm:block sm:py-0">
            <dt className="shrink-0 text-[#5B6075] sm:text-[12px] sm:text-[#8A90A6]">{t("公网中继流量")}</dt>
            <dd className="font-mono font-semibold tabular-nums text-[#14161F] sm:mt-1 sm:font-medium">{trafficText}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-3 sm:block sm:py-0">
            <dt className="shrink-0 text-[#5B6075] sm:text-[12px] sm:text-[#8A90A6]">{t("单路中继限速")}</dt>
            <dd className="font-mono font-semibold tabular-nums text-[#14161F] sm:mt-1 sm:font-medium">{speedText}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-3 sm:block sm:py-0">
            <dt className="shrink-0 text-[#5B6075] sm:text-[12px] sm:text-[#8A90A6]">{t("同时公网房间")}</dt>
            <dd className="font-mono font-semibold tabular-nums text-[#14161F] sm:mt-1 sm:font-medium">{roomsText}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 pt-3 pb-0.5 sm:block sm:py-0">
            <dt className="shrink-0 text-[#5B6075] sm:text-[12px] sm:text-[#8A90A6]">{t("智能 P2P 联机")}</dt>
            <dd
              className={`inline-flex items-center gap-1.5 text-right font-semibold sm:mt-1 sm:text-left sm:font-medium ${
                p2pActive ? "text-[#14161F]" : "text-[#8A90A6]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${p2pActive ? "bg-[#1F9D55]" : "bg-[#B8C0D6]"}`}
                aria-hidden
              />
              <span>{p2pText}</span>
            </dd>
          </div>
        </dl>
      </div>
    );
  }

  return (
    <>
      <StatusStrip state={state} expiresAt={sub?.expiresAt} graceUntil={sub?.graceUntil} />
      <div className="flex flex-wrap items-end justify-between gap-6 border-b border-[#EEF0F7] p-6">
        <StatusHero
          state={state}
          planName={sub?.planDisplayName || sub?.planName || ""}
          expiresAt={sub?.expiresAt}
          graceUntil={sub?.graceUntil}
          hasAddon={quotaValue(sub?.addonQuota, "cpu") + quotaValue(sub?.addonQuota, "storage") > 0}
          relayQuota={relayQuota}
          now={now}
        />
        {canManageTenant && (
          <form onSubmit={(e) => void submitRedeem(e)} className="flex w-full flex-col gap-2 sm:w-auto">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="redeem-code" className="text-[13px] font-medium text-[#3D4258]">
                {t("兑换码")}
              </label>
              <a
                href="https://gamepanel.site/join"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[12px] text-[#5B6075] transition-colors hover:text-[#2B3AE8]"
              >
                {t("如何获取 ↗")}
              </a>
            </div>
            <div className="flex gap-2">
              <Input
                id="redeem-code"
                ref={inputRef}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={target ? tf("输入「{target}」兑换码", { target }) : "GP-XXXX-XXXX-XXXX"}
                autoComplete="off"
                className="w-full font-mono text-[13px] uppercase sm:w-[260px]"
              />
              <Button type="submit" variant="primary" loading={redeeming} disabled={redeeming}>
                {t("兑换")}
              </Button>
            </div>
          </form>
        )}
      </div>

      {loading && plans.length === 0 ? (
        <div className="grid gap-3 p-6 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      ) : basePlans.length === 0 ? (
        <RelayTierCompareTable isVip={relayQuota?.tier === "vip"} />
      ) : (
        <PlanCompareTable
          plans={basePlans}
          currentPlan={state === "None" ? "" : sub?.planName || ""}
          expired={state === "Suspended" || state === "Grace"}
          addonQuota={sub?.addonQuota}
          showFreeTier={Boolean(relayQuota)}
          onPick={canManageTenant ? pickTarget : undefined}
        />
      )}

      {addonPlans.length > 0 && <AddonList plans={addonPlans} onPick={canManageTenant ? pickTarget : undefined} />}
    </>
  );
}

function StatusStrip({ state, expiresAt, graceUntil }: { state: string; expiresAt?: string; graceUntil?: string }) {
  const { t } = useWebI18n();
  if (state === "Grace") {
    return (
      <div role="status" className="border-b border-[#FEDF89] bg-[#FFFAEB] px-6 py-3 text-[13px] text-[#B54708]">
        {t("套餐已于")} {formatDateTime(expiresAt)} {t("到期，服务器已停服保号。")}{formatDateTime(graceUntil)}{" "}
        {t("前兑换任意基础套餐即可自动恢复运行，逾期资源将被回收。")}
      </div>
    );
  }
  if (state === "Suspended") {
    return (
      <div role="status" className="border-b border-[#FECDCA] bg-[#FEF3F2] px-6 py-3 text-[13px] text-[#B42318]">
        {t("宽限期已于")} {formatDateTime(graceUntil)} {t("结束，服务器资源等待回收。兑换基础套餐可恢复配额。")}
      </div>
    );
  }
  return null;
}

function StatusHero({
  state,
  planName,
  expiresAt,
  graceUntil,
  hasAddon,
  relayQuota,
  now,
}: {
  state: string;
  planName: string;
  expiresAt?: string;
  graceUntil?: string;
  hasAddon: boolean;
  relayQuota?: TenantRelayQuotaStatus;
  now: number;
}) {
  const { t } = useWebI18n();
  const meta = SUBSCRIPTION_STATE_META[state] || { label: state, tone: "neutral" as const };
  const exhausted = Boolean(relayQuota?.exhausted && state === "None");
  const dotColor =
    state === "Active"
      ? "#1F9D55"
      : state === "Grace" || exhausted
        ? "#B54708"
        : state === "Suspended"
          ? "#D92D20"
          : "#2B3AE8";
  let headline: ReactNode;
  if (state === "None") {
    headline = exhausted ? (
      <>
        <b className="text-[28px] font-bold leading-none tracking-tight text-[#B54708]">0 GB</b>
        <span className="text-[14px] text-[#5B6075]">{t("本月体验流量剩余")}</span>
      </>
    ) : (
      <b className="text-[28px] font-bold leading-none tracking-tight text-[#14161F]">
        {relayQuota ? t("免费体验中") : t("未开通")}
      </b>
    );
  } else if (state === "Suspended") {
    headline = <b className="text-[28px] font-bold leading-none tracking-tight text-[#B42318]">{t("已过期")}</b>;
  } else {
    const grace = state === "Grace";
    const days = daysUntil(grace ? graceUntil : expiresAt, now) ?? 0;
    headline = (
      <>
        <b className={`text-[28px] font-bold leading-none tracking-tight ${grace ? "text-[#B54708]" : "text-[#14161F]"}`}>
          {days}
        </b>
        <span className="text-[14px] text-[#5B6075]">{grace ? t("天宽限期剩余") : t("天后到期")}</span>
      </>
    );
  }
  return (
    <div>
      <div className="flex items-baseline gap-2 tabular-nums">{headline}</div>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        {state === "None" ? (
          relayQuota ? (
            <>
              <span className="text-[15px] font-semibold text-[#14161F]">{t("免费体验版")}</span>
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#5B6075]">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: dotColor }} aria-hidden />
                {exhausted ? t("已达上限") : t("生效中")}
              </span>
              <span className="text-[13px] text-[#8A90A6]">
                · {exhausted ? t("下月 1 日重置，或输入兑换码立即扩容") : t("每月含 3 GB 公网中继流量 · 输入兑换码可升至 VIP")}
              </span>
            </>
          ) : (
            <span className="text-[13px] text-[#5B6075]">{t("兑换基础套餐后即可创建服务器")}</span>
          )
        ) : (
          <>
            <span className="text-[16px] font-semibold text-[#14161F]">{planName}</span>
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#5B6075]">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: dotColor }} aria-hidden />
              {t(meta.label)}
            </span>
            <span className="ml-1 text-[13px] tabular-nums text-[#8A90A6]">
              {hasAddon ? t("含扩容包 · ") : ""}{t("到期时间")} {formatDateTime(expiresAt)}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function RelayTierCompareTable({ isVip }: { isVip: boolean }) {
  const { t } = useWebI18n();
  const rows: Array<{ label: string; free: string; vip: string }> = [
    { label: t("公网中继流量"), free: t("3 GB / 月"), vip: t("30 GB / 月") },
    { label: t("单路中继限速"), free: "512 KB/s", vip: "2 MB/s" },
    { label: t("同时公网房间"), free: t("1 个"), vip: t("3 个") },
  ];
  return (
    <>
      {/* Mobile Stacked Relay Tier Cards */}
      <div className="space-y-3 p-4 md:hidden">
        {(
          [
            {
              key: "free",
              title: t("免费体验版"),
              desc: t("注册即享，适合轻度联机体验与存档同步"),
              active: !isVip,
              values: rows.map((r) => ({ label: r.label, value: r.free })),
            },
            {
              key: "vip",
              title: t("VIP 联机加速包"),
              desc: t("高带宽大流量中继与多房间并发支持"),
              active: isVip,
              values: rows.map((r) => ({ label: r.label, value: r.vip })),
            },
          ] as const
        ).map((tier) => (
          <div
            key={tier.key}
            className={`rounded-2xl border p-4 ${
              tier.active ? "border-[#2B3AE8]/40 bg-[#F6F8FF]" : "border-[#EEF0F7] bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[15px] font-semibold text-[#14161F]">{tier.title}</span>
              {tier.active && (
                <span className="rounded-full bg-[#EEF1FF] px-2 py-0.5 text-[11px] font-medium text-[#2B3AE8]">
                  {t("当前")}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#8A90A6]">{tier.desc}</p>
            <dl className="mt-3 divide-y divide-[#EEF0F7] text-xs">
              {tier.values.map((v) => (
                <div key={v.label} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <dt className="text-[#5B6075]">{v.label}</dt>
                  <dd className="font-mono font-semibold text-[#14161F]">{v.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>

      {/* Desktop Comparison Table */}
      <div className="hidden overflow-x-auto md:block" tabIndex={0} role="region" aria-label={t("公网联机档位对比")}>
        <table className="w-full min-w-[600px] table-fixed border-collapse text-left">
        <colgroup>
          <col className="w-40" />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr className="border-b border-[#EEF0F7]">
            <th scope="col" className="px-6 pb-4 pt-6 text-[12px] font-medium text-[#8A90A6]">
              {t("配额项目")}
            </th>
            <th
              scope="col"
              className={`px-5 pb-4 pt-6 align-top font-normal ${!isVip ? "bg-[#F6F8FF] shadow-[inset_0_2px_0_#2B3AE8]" : ""}`}
            >
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[#14161F]">
                {t("免费体验版")}
                {!isVip && <span className="text-[12px] font-medium text-[#2B3AE8]">{t("当前")}</span>}
              </div>
              <div className="mt-1 text-[12px] text-[#8A90A6]">{t("注册即享，适合轻度联机体验与存档同步")}</div>
            </th>
            <th
              scope="col"
              className={`px-5 pb-4 pt-6 align-top font-normal ${isVip ? "bg-[#F6F8FF] shadow-[inset_0_2px_0_#2B3AE8]" : ""}`}
            >
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[#14161F]">
                {t("VIP 联机加速包")}
                {isVip && <span className="text-[12px] font-medium text-[#2B3AE8]">{t("当前")}</span>}
              </div>
              <div className="mt-1 text-[12px] text-[#8A90A6]">{t("高带宽大流量中继与多房间并发支持")}</div>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEF0F7] text-[13px]">
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row" className="px-6 py-3.5 font-normal text-[#5B6075]">
                {row.label}
              </th>
              <td className={`px-5 py-3.5 font-mono text-[#14161F] ${!isVip ? "bg-[#F6F8FF]" : ""}`}>{row.free}</td>
              <td className={`px-5 py-3.5 font-mono font-semibold text-[#14161F] ${isVip ? "bg-[#F6F8FF]" : ""}`}>
                {row.vip}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

function PlanCompareTable({
  plans,
  currentPlan,
  expired,
  addonQuota,
  showFreeTier,
  onPick,
}: {
  plans: ResourcePlanItem[];
  currentPlan: string;
  expired: boolean;
  addonQuota?: TenantQuota;
  showFreeTier?: boolean;
  onPick?: (name: string) => void;
}) {
  const { t } = useWebI18n();
  const cur = (p: ResourcePlanItem) => p.metadata.name === currentPlan;
  const isFreeCurrent = Boolean(showFreeTier && !currentPlan);
  const tint = (p: ResourcePlanItem) => (cur(p) ? "bg-[#F6F8FF]" : "");
  const freeTint = isFreeCurrent ? "bg-[#F6F8FF]" : "";
  const showAddon = (p: ResourcePlanItem) => cur(p) && !expired;
  const visibleComputeRows = COMPARE_ROWS.filter((row) =>
    plans.some((p) => quotaValue(p.quota, row.key) > 0),
  );
  const relayRows: Array<{ label: string; free: string; value: (q: TenantQuota) => string }> = [
    { label: t("公网中继流量"), free: t("3 GB / 月"), value: (q) => formatRelayTrafficQuota(q.relayTraffic) },
    { label: t("单路中继限速"), free: "512 KB/s", value: (q) => formatRelayBandwidthQuota(q.relayBandwidth) },
    { label: t("同时公网房间"), free: t("1 个"), value: (q) => formatRelayRoomsQuota(q.relayRooms) },
    { label: t("智能 P2P 联机"), free: t("不支持"), value: (q) => formatP2PRoomsQuota(q.p2pRooms) },
  ];

  return (
    <>
      {/* Mobile Stacked Plan Cards */}
      <div className="space-y-3 p-4 md:hidden">
        {showFreeTier && (
          <div
            className={`rounded-2xl border p-4 ${
              isFreeCurrent ? "border-[#2B3AE8]/40 bg-[#F6F8FF]" : "border-[#EEF0F7] bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[15px] font-semibold text-[#14161F]">{t("免费体验版")}</span>
              {isFreeCurrent && (
                <span className="rounded-full bg-[#EEF1FF] px-2 py-0.5 text-[11px] font-medium text-[#2B3AE8]">
                  {t("当前")}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#8A90A6]">{t("注册即享，适合轻度公网联机体验")}</p>
            <div className="mt-2.5 flex items-baseline gap-1.5 tabular-nums">
              <span className="text-lg font-bold text-[#14161F]">{t("免费")}</span>
              <span className="text-xs text-[#8A90A6]">{t("/ 每月重置")}</span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#EEF0F7] pt-3 text-xs">
              {relayRows.map((row) => (
                <div key={row.label} className="min-w-0">
                  <dt className="text-[11px] text-[#8A90A6]">{row.label}</dt>
                  <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">{row.free}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {plans.map((p) => {
          const rawPrice = p.prices?.[0];
          const price = formatPrice(rawPrice);
          const isCodeOnly = !rawPrice || rawPrice.amountCents === 0;
          const active = cur(p);
          return (
            <div
              key={p.metadata.name}
              className={`rounded-2xl border p-4 ${
                active ? "border-[#2B3AE8]/40 bg-[#F6F8FF]" : "border-[#EEF0F7] bg-white"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[15px] font-semibold text-[#14161F]">{p.displayName}</span>
                {active && (
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      expired ? "bg-[#FEF3C7] text-[#B54708]" : "bg-[#EEF1FF] text-[#2B3AE8]"
                    }`}
                  >
                    {expired ? t("已到期") : t("当前")}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-xs text-[#8A90A6]" title={p.description}>
                {p.description || p.metadata.name}
              </p>
              {isCodeOnly ? (
                <div className="mt-2.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-lg font-bold text-[#14161F]">{t("兑换码激活")}</span>
                  {rawPrice?.durationDays ? (
                    <span className="text-xs text-[#8A90A6]">/ {rawPrice.durationDays} {t("天")}</span>
                  ) : null}
                </div>
              ) : price ? (
                <div className="mt-2.5 flex items-baseline gap-1 tabular-nums">
                  <span className="text-lg font-bold text-[#14161F]">{price.amount}</span>
                  <span className="text-xs text-[#8A90A6]">{price.cycle}</span>
                </div>
              ) : null}
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#EEF0F7] pt-3 text-xs">
                {relayRows.map((row) => (
                  <div key={row.label} className="min-w-0">
                    <dt className="text-[11px] text-[#8A90A6]">{t(row.label)}</dt>
                    <dd className="mt-0.5 truncate font-mono font-semibold text-[#14161F]">{row.value(p.quota)}</dd>
                  </div>
                ))}
                <div className="min-w-0">
                  <dt className="text-[11px] text-[#8A90A6]">{t("云存档空间")}</dt>
                  <dd className="mt-0.5 truncate font-medium tabular-nums text-[#14161F]">
                    {formatQuotaValue(p.quota, "backups")} · {formatQuotaValue(p.quota, "backupStorage")}
                  </dd>
                </div>
                {visibleComputeRows.map((row) => (
                  <div key={row.key} className="min-w-0">
                    <dt className="text-[11px] text-[#8A90A6]">{t(row.label)}</dt>
                    <dd className="mt-0.5 truncate font-medium tabular-nums text-[#14161F]">
                      {formatQuotaValue(p.quota, row.key)}
                      {showAddon(p) && <AddonPlus addon={addonQuota} dim={row.key} />}
                    </dd>
                  </div>
                ))}
              </dl>
              {onPick && (
                <Button
                  size="sm"
                  variant={active ? "secondary" : "primary"}
                  className="mt-3.5 w-full"
                  onClick={() => onPick(p.displayName)}
                >
                  {active ? t("续期此档") : t("兑换此档")}
                </Button>
              )}
            </div>
          );
        })}
      </div>

      {/* Desktop Plan Comparison Table */}
      <div className="hidden overflow-x-auto md:block" tabIndex={0} role="region" aria-label={t("套餐对比")}>
        <table className="w-full min-w-[640px] table-fixed border-collapse text-left">
        <colgroup>
          <col className="w-36" />
          {showFreeTier && <col />}
          {plans.map((p) => (
            <col key={p.metadata.name} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-[#EEF0F7]">
            <th scope="col" className="px-6 pb-4 pt-6 text-[12px] font-medium text-[#8A90A6]">
              {t("配额项目")}
            </th>
            {showFreeTier && (
              <th
                scope="col"
                className={`px-5 pb-4 pt-6 align-top font-normal ${freeTint} ${isFreeCurrent ? "shadow-[inset_0_2px_0_#2B3AE8]" : ""}`}
              >
                <div className="flex items-center gap-2 text-[16px] font-semibold text-[#14161F]">
                  {t("免费体验版")}
                  {isFreeCurrent && <span className="text-[12px] font-medium text-[#2B3AE8]">{t("当前")}</span>}
                </div>
                <div className="mt-1 truncate text-[12px] text-[#8A90A6]">
                  {t("注册即享，适合轻度公网联机体验")}
                </div>
                <div className="mt-3 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-[18px] font-bold text-[#14161F]">{t("免费")}</span>
                  <span className="text-[12px] text-[#8A90A6]">{t("/ 每月重置")}</span>
                </div>
              </th>
            )}
            {plans.map((p) => {
              const rawPrice = p.prices?.[0];
              const price = formatPrice(rawPrice);
              const isCodeOnly = !rawPrice || rawPrice.amountCents === 0;
              return (
                <th
                  key={p.metadata.name}
                  scope="col"
                  className={`px-5 pb-4 pt-6 align-top font-normal ${tint(p)} ${cur(p) ? "shadow-[inset_0_2px_0_#2B3AE8]" : ""}`}
                >
                  <div className="flex items-center gap-2 text-[16px] font-semibold text-[#14161F]">
                    {p.displayName}
                    {cur(p) && (
                      <span className={`text-[12px] font-medium ${expired ? "text-[#B54708]" : "text-[#2B3AE8]"}`}>
                        {expired ? t("已到期") : t("当前")}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate text-[12px] text-[#8A90A6]" title={p.description}>
                    {p.description || p.metadata.name}
                  </div>
                  {isCodeOnly ? (
                    <div className="mt-3 flex items-baseline gap-1.5 tabular-nums">
                      <span className="text-[18px] font-bold text-[#14161F]">{t("兑换码激活")}</span>
                      {rawPrice?.durationDays ? (
                        <span className="text-[12px] text-[#8A90A6]">/ {rawPrice.durationDays} {t("天")}</span>
                      ) : null}
                    </div>
                  ) : price ? (
                    <div className="mt-3 flex items-baseline gap-1 tabular-nums">
                      <span className="text-[20px] font-bold text-[#14161F]">{price.amount}</span>
                      <span className="text-[12px] text-[#8A90A6]">{price.cycle}</span>
                    </div>
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEF0F7]">
          {relayRows.map((row) => (
            <tr key={row.label}>
              <th scope="row" className="px-6 py-3.5 text-[13px] font-normal text-[#5B6075]">
                {row.label}
              </th>
              {showFreeTier && (
                <td className={`px-5 py-3.5 font-mono text-[13px] text-[#14161F] ${freeTint}`}>{row.free}</td>
              )}
              {plans.map((p) => (
                <td key={p.metadata.name} className={`px-5 py-3.5 font-mono text-[13px] font-semibold text-[#14161F] ${tint(p)}`}>
                  {row.value(p.quota)}
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <th scope="row" className="px-6 py-3.5 text-[13px] font-normal text-[#5B6075]">
              {t("云存档空间")}
            </th>
            {showFreeTier && (
              <td className={`px-5 py-3.5 text-[13px] text-[#8A90A6] ${freeTint}`}>—</td>
            )}
            {plans.map((p) => (
              <td key={p.metadata.name} className={`px-5 py-3.5 text-[13px] font-medium tabular-nums text-[#14161F] ${tint(p)}`}>
                {formatQuotaValue(p.quota, "backups")} · {formatQuotaValue(p.quota, "backupStorage")}
                {showAddon(p) && <AddonPlus addon={addonQuota} dim="backups" />}
              </td>
            ))}
          </tr>
          {visibleComputeRows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="px-6 py-3.5 text-[13px] font-normal text-[#5B6075]">
                {t(row.label)}
              </th>
              {showFreeTier && (
                <td className={`px-5 py-3.5 text-[13px] text-[#8A90A6] ${freeTint}`}>—</td>
              )}
              {plans.map((p) => (
                <td key={p.metadata.name} className={`px-5 py-3.5 text-[14px] font-medium tabular-nums text-[#14161F] ${tint(p)}`}>
                  {formatQuotaValue(p.quota, row.key)}
                  {showAddon(p) && <AddonPlus addon={addonQuota} dim={row.key} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {onPick && (
          <tfoot>
            <tr>
              <td />
              {showFreeTier && (
                <td className={`px-5 pb-6 pt-4 text-[12px] text-[#8A90A6] ${freeTint}`}>
                  {isFreeCurrent ? t("当前生效档位") : t("默认基础档")}
                </td>
              )}
              {plans.map((p) => (
                <td key={p.metadata.name} className={`px-5 pb-6 pt-4 ${tint(p)}`}>
                  <Button
                    size="sm"
                    variant={cur(p) ? "secondary" : "primary"}
                    onClick={() => onPick(p.displayName)}
                  >
                    {cur(p) ? t("续期此档") : t("兑换此档")}
                  </Button>
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
      </div>
    </>
  );
}

function AddonList({ plans, onPick }: { plans: ResourcePlanItem[]; onPick?: (name: string) => void }) {
  const { t, tf } = useWebI18n();
  const spec = (q: TenantQuota) =>
    (
      [
        "relayTraffic",
        "relayBandwidth",
        "relayRooms",
        "p2pRooms",
        "cpu",
        "memory",
        "storage",
        "instances",
        "backups",
        "backupStorage",
      ] as QuotaDimension[]
    )
      .filter((k) => quotaValue(q, k) > 0)
      .map((k) => (k === "relayBandwidth" ? tf("限速 {v0}", { v0: formatQuotaValue(q, k) }) : `+${formatQuotaValue(q, k)}`))
      .join(" · ");
  return (
    <div className="border-t border-[#EEF0F7] pb-3">
      <div className="px-6 pb-2 pt-4 text-[14px] font-semibold text-[#14161F]">{t("扩容包")}</div>
      <ul className="divide-y divide-[#EEF0F7]">
        {plans.map((p) => {
          const price = formatPrice(p.prices?.[0]);
          return (
            <li
              key={p.metadata.name}
              className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-6 py-3 md:grid-cols-[160px_1fr_120px_120px]"
            >
              <span className="text-[14px] font-medium text-[#14161F]">{p.displayName}</span>
              <span className="order-3 col-span-2 text-[13px] tabular-nums text-[#5B6075] md:order-none md:col-span-1">
                {spec(p.quota)}
              </span>
              <span className="text-right text-[14px] font-semibold tabular-nums text-[#14161F]">
                {price ? (
                  <>
                    {price.amount} <span className="text-[12px] font-normal text-[#8A90A6]">{price.cycle}</span>
                  </>
                ) : (
                  "—"
                )}
              </span>
              {onPick && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="order-4 col-span-2 w-full md:order-none md:col-span-1"
                  onClick={() => onPick(p.displayName)}
                >
                  {t("兑换此包")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
