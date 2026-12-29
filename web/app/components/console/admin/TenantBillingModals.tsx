"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Ban, Check, Copy, Gift, Ticket } from "lucide-react";
import { useConsole } from "../../../console/ConsoleProvider";
import { useWebI18n } from "../../../lib/i18n";
import { formatDateTime } from "../../../console/lib/format";
import { errorMessage } from "../../../console/lib/session";
import type {
  QuotaOrderItem,
  RedeemCodeBatchResponse,
  RedeemCodeItem,
  ResourcePlanItem,
  Tenant,
} from "../../../console/lib/types";
import {
  Badge,
  Button,
  CopyButton,
  Field,
  Input,
  Modal,
  Mono,
  Select,
  Skeleton,
} from "../ui";
import { ORDER_SOURCE_LABEL, ORDER_STATE_META } from "../usage/subscription-format";

function usePlansList(open: boolean) {
  const { apiFetch } = useConsole();
  const [plans, setPlans] = useState<ResourcePlanItem[]>([]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void apiFetch("/apis/core.gamepanel.io/v1/resourceplans")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setPlans(Array.isArray(data.items) ? data.items : []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [apiFetch, open]);

  return plans;
}

export function RedeemCodeBatchModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { apiFetch, toast } = useConsole();
  const { t, tf } = useWebI18n();
  const plans = usePlansList(open);
  const [planName, setPlanName] = useState("");
  const [durationDays, setDurationDays] = useState("30");
  const [count, setCount] = useState("5");
  const [batchName, setBatchName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdBatch, setCreatedBatch] = useState<RedeemCodeBatchResponse | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [codes, setCodes] = useState<RedeemCodeItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyCodeId, setBusyCodeId] = useState<string | null>(null);

  const planLabel = useCallback(
    (name: string) => {
      const found = plans.find((p) => p.metadata.name === name);
      return found?.displayName || name;
    },
    [plans],
  );

  useEffect(() => {
    if (plans.length === 0) return;
    const preferred = plans.find((p) => p.published) ?? plans[0];
    if (!planName || !plans.some((p) => p.metadata.name === planName)) {
      setPlanName(preferred.metadata.name);
    }
  }, [plans, planName]);

  const loadCodes = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/apis/core.gamepanel.io/v1/redeemcodes?limit=30");
      if (res.ok) {
        const data = await res.json();
        setCodes(Array.isArray(data?.items) ? data.items : []);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (open) {
      setCreatedBatch(null);
      void loadCodes();
    }
  }, [open, loadCodes]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const days = Number(durationDays);
    const cnt = Number(count);
    if (!Number.isInteger(days) || days < 1 || !Number.isInteger(cnt) || cnt < 1 || cnt > 100) {
      toast("error", t("请输入有效的天数 (>=1) 和生成数量 (1-100)"));
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch("/apis/core.gamepanel.io/v1/redeemcodes", {
        method: "POST",
        body: JSON.stringify({
          planName,
          durationDays: days,
          count: cnt,
          batchName: batchName.trim() || undefined,
        }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("生成兑换码失败")));
      }
      const batch: RedeemCodeBatchResponse = await res.json();
      setCreatedBatch(batch);
      toast("success", tf("已生成 {count} 个「{plan}」兑换码", { count: batch.count, plan: planLabel(batch.planName) }));
      await loadCodes();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("生成兑换码失败"));
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleCodeDisabled(c: RedeemCodeItem, disabled: boolean) {
    setBusyCodeId(c.id);
    try {
      const res = await apiFetch(`/apis/core.gamepanel.io/v1/redeemcodes/${encodeURIComponent(c.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ disabled }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, disabled ? t("作废兑换码失败") : t("恢复兑换码失败")));
      }
      toast("success", disabled ? tf("已作废 {code}", { code: c.codeHint }) : tf("已恢复 {code}", { code: c.codeHint }));
      await loadCodes();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("操作失败"));
    } finally {
      setBusyCodeId(null);
    }
  }

  async function deleteCode(c: RedeemCodeItem) {
    setBusyCodeId(c.id);
    try {
      const res = await apiFetch(`/apis/core.gamepanel.io/v1/redeemcodes/${encodeURIComponent(c.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("删除兑换码失败")));
      }
      toast("success", tf("已删除 {code}", { code: c.codeHint }));
      await loadCodes();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("删除失败"));
    } finally {
      setBusyCodeId(null);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("订阅兑换码管理")}
      description={t("出于安全考虑，明文仅在生成时展示一次（后台仅存不可逆哈希）；若未保存，可随时在下方作废或删除未使用的兑换码。")}
      width="max-w-2xl"
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t("关闭")}
        </Button>
      }
    >
      <div className="space-y-5">
        <form
          onSubmit={(e) => void submit(e)}
          className="grid gap-3 rounded-2xl bg-[#F7F8FC] p-4 sm:grid-cols-[1.6fr_0.75fr_0.75fr_1.1fr]"
        >
          <Field label={t("套餐规格")} htmlFor="rc-plan">
            <Select id="rc-plan" name="planName" value={planName} onChange={(e) => setPlanName(e.target.value)}>
              {(plans.length > 0
                ? plans
                : [
                    { metadata: { name: "starter" }, displayName: t("体验版") },
                    { metadata: { name: "standard" }, displayName: t("标准版") },
                    { metadata: { name: "pro" }, displayName: t("专业版") },
                    { metadata: { name: "team" }, displayName: t("团队版") },
                  ]
              ).map((p) => (
                <option key={p.metadata.name} value={p.metadata.name}>
                  {p.displayName || p.metadata.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("有效天数")} htmlFor="rc-days">
            <Input
              id="rc-days"
              name="durationDays"
              type="text"
              inputMode="numeric"
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
            />
          </Field>
          <Field label={t("数量")} htmlFor="rc-count">
            <Input
              id="rc-count"
              name="count"
              type="text"
              inputMode="numeric"
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          </Field>
          <Field label={t("批次备注")} htmlFor="rc-batch">
            <Input
              id="rc-batch"
              name="batchName"
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="promo-nov"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </Field>
          <div className="sm:col-span-4 flex justify-end">
            <Button type="submit" variant="primary" icon={<Ticket className="h-4 w-4" />} loading={submitting}>
              {t("生成一次性兑换码")}
            </Button>
          </div>
        </form>

        {createdBatch && createdBatch.codes.length > 0 && (
          <div className="rounded-2xl border border-[#2B3AE8]/25 bg-[#F4F6FF] p-4">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-[#2B3AE8]">
              <span>{t("新生成的明文兑换码（请立即复制保存）")}</span>
              {createdBatch.codes.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const text = createdBatch.codes.map((c) => c.code).join("\n");
                    void navigator.clipboard.writeText(text).then(() => {
                      setCopiedAll(true);
                      toast("success", tf("已复制全部 {count} 个兑换码", { count: createdBatch.codes.length }));
                      setTimeout(() => setCopiedAll(false), 1600);
                    });
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#2B3AE8] transition hover:bg-[#2B3AE8]/10"
                >
                  {copiedAll ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedAll ? t("已复制全部") : tf("复制全部 ({count})", { count: createdBatch.codes.length })}</span>
                </button>
              )}
            </div>
            <div className={createdBatch.codes.length > 1 ? "grid gap-2 sm:grid-cols-2" : "grid gap-2"}>
              {createdBatch.codes.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-xs">
                  <Mono>{c.code}</Mono>
                  <CopyButton text={c.code} label={tf("复制 {code}", { code: c.codeHint })} />
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <h4 id="redeem-history-heading" className="mb-2 text-xs font-semibold text-[#3D4258]">{t("最近发放记录")}</h4>
          {loading && codes.length === 0 ? (
            <Skeleton className="h-24" />
          ) : codes.length === 0 ? (
            <p className="text-xs text-[#8A90A6]">{t("暂无兑换码记录。")}</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="redeem-history-heading"
              className="max-h-60 overflow-auto rounded-xl bg-[#F7F8FC]"
            >
              <table className="w-full min-w-[540px] text-xs">
                <thead className="sticky top-0 z-10 bg-[#F9FAFE]">
                  <tr className="border-b border-[#EEF0F7] text-left text-[#5B6075]">
                    <th scope="col" className="px-3 py-2 font-medium">{t("脱敏码")}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t("套餐 / 时长")}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t("批次")}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t("状态")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("操作")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF0F7]">
                  {codes.map((c) => {
                    const used = c.redeemedCount >= c.maxRedemptions;
                    const busy = busyCodeId === c.id;
                    return (
                      <tr key={c.id}>
                        <td className="px-3 py-2 whitespace-nowrap"><Mono>{c.codeHint}</Mono></td>
                        <td className="px-3 py-2 whitespace-nowrap">{tf("{plan} · {days}天", { plan: planLabel(c.planName), days: c.durationDays })}</td>
                        <td className="px-3 py-2 text-[#6B7188]">{c.batchName || "—"}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {used ? (
                            <Badge tone="neutral">{t("已使用")}</Badge>
                          ) : c.disabled ? (
                            <Badge tone="danger">{t("已作废")}</Badge>
                          ) : (
                            <Badge tone="success">{t("可用")}</Badge>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          {used ? (
                            <span className="text-[#9AA0B8]">—</span>
                          ) : c.disabled ? (
                            <span className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void toggleCodeDisabled(c, false)}
                                className="font-medium text-[#2B3AE8] hover:underline disabled:opacity-50"
                              >
                                {t("恢复")}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void deleteCode(c)}
                                className="font-medium text-[#B42318] hover:underline disabled:opacity-50"
                              >
                                {t("删除")}
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void toggleCodeDisabled(c, true)}
                              className="font-medium text-[#B42318] hover:underline disabled:opacity-50"
                            >
                              {t("作废")}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function TenantOrdersModal({
  tenant,
  onClose,
  onUpdated,
}: {
  tenant: Tenant | null;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const { apiFetch, toast } = useConsole();
  const { t, tf } = useWebI18n();
  const plans = usePlansList(Boolean(tenant));
  const [planName, setPlanName] = useState("");
  const [durationDays, setDurationDays] = useState("30");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [orders, setOrders] = useState<QuotaOrderItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (plans.length > 0 && !plans.some((p) => p.metadata.name === planName)) {
      setPlanName(plans[0].metadata.name);
    }
  }, [plans, planName]);

  const loadOrders = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant.metadata.name)}/orders?limit=30`,
      );
      if (res.ok) {
        const data = await res.json();
        setOrders(Array.isArray(data?.items) ? data.items : []);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, [apiFetch, tenant]);

  useEffect(() => {
    if (tenant) {
      setReason("");
      void loadOrders();
    }
  }, [tenant, loadOrders]);

  async function submitGrant(e: FormEvent) {
    e.preventDefault();
    if (!tenant) return;
    if (!reason.trim()) {
      toast("error", t("管理员发放权益订单必须填写原因（reason）"));
      return;
    }
    const days = Number(durationDays);
    if (!Number.isInteger(days) || days < 1) {
      toast("error", t("请输入大于 0 的有效天数"));
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant.metadata.name)}/orders`,
        {
          method: "POST",
          body: JSON.stringify({
            planName,
            durationDays: days,
            reason: reason.trim(),
          }),
        },
      );
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("发放权益订单失败")));
      }
      toast("success", tf("已为 {tenant} 发放 {plan} ({days}天)", { tenant: tenant.metadata.name, plan: planName, days }));
      setReason("");
      await Promise.all([loadOrders(), onUpdated()]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("发放权益订单失败"));
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelOrder(orderId: string) {
    if (!tenant) return;
    setCancellingId(orderId);
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant.metadata.name)}/orders/${encodeURIComponent(orderId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ state: "Cancelled", reason: t("管理员在工作区管理面板撤销") }),
        },
      );
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("撤销订单失败")));
      }
      toast("success", tf("已撤销订单 {id}", { id: orderId }));
      await Promise.all([loadOrders(), onUpdated()]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("撤销订单失败"));
    } finally {
      setCancellingId(null);
    }
  }

  const display = tenant?.spec?.displayName || tenant?.metadata.name || "";

  return (
    <Modal
      open={Boolean(tenant)}
      onClose={onClose}
      title={tf("权益订单管理 · {name}", { name: display })}
      description={t("为订阅制工作区发放管理员补偿/赠送套餐订单，或撤销误发订单。")}
      width="max-w-2xl"
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t("关闭")}
        </Button>
      }
    >
      <div className="space-y-5">
        <form onSubmit={(e) => void submitGrant(e)} className="grid gap-3 rounded-2xl bg-[#F7F8FC] p-4 sm:grid-cols-3">
          <Field label={t("套餐规格")} htmlFor="ord-plan">
            <Select id="ord-plan" name="planName" value={planName} onChange={(e) => setPlanName(e.target.value)}>
              {(plans.length > 0
                ? plans
                : [
                    { metadata: { name: "starter" }, displayName: t("体验版") },
                    { metadata: { name: "standard" }, displayName: t("标准版") },
                    { metadata: { name: "pro" }, displayName: t("专业版") },
                    { metadata: { name: "team" }, displayName: t("团队版") },
                  ]
              ).map((p) => (
                <option key={p.metadata.name} value={p.metadata.name}>
                  {p.displayName || p.metadata.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("有效天数")} htmlFor="ord-days">
            <Input
              id="ord-days"
              name="durationDays"
              type="text"
              inputMode="numeric"
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
            />
          </Field>
          <Field label={t("发放原因（必填）")} htmlFor="ord-reason">
            <Input
              id="ord-reason"
              name="reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("内测赠送 / 故障补偿")}
            />
          </Field>
          <div className="sm:col-span-3 flex justify-end">
            <Button type="submit" variant="primary" icon={<Gift className="h-4 w-4" />} loading={submitting}>
              {t("发放权益订单")}
            </Button>
          </div>
        </form>

        <div>
          <h4 id="tenant-orders-heading" className="mb-2 text-xs font-semibold text-[#3D4258]">{t("订单历史")}</h4>
          {loading && orders.length === 0 ? (
            <Skeleton className="h-24" />
          ) : orders.length === 0 ? (
            <p className="text-xs text-[#8A90A6]">{t("该工作区暂无订单记录。")}</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="tenant-orders-heading"
              className="max-h-60 overflow-auto rounded-xl border border-[#EEF0F7]"
            >
              <table className="w-full min-w-[520px] text-xs">
                <thead className="sticky top-0 z-10 bg-[#F9FAFE]">
                  <tr className="border-b border-[#EEF0F7] text-left text-[#5B6075]">
                    <th scope="col" className="px-3 py-2 font-medium">{t("订单")}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t("套餐 / 来源")}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t("有效期至")}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t("状态")}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t("操作")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF0F7]">
                  {orders.map((ord) => {
                    const st = ORDER_STATE_META[ord.state] || { label: ord.state, tone: "neutral" as const };
                    const sourceLabel = ORDER_SOURCE_LABEL[ord.source];
                    return (
                      <tr key={ord.id}>
                        <td className="px-3 py-2"><Mono>{ord.id}</Mono></td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-[#14161F]">
                            {tf("{plan} · {days}天", { plan: ord.planName, days: ord.durationDays })}
                          </div>
                          <div className="text-[#8A90A6]">
                            {sourceLabel ? t(sourceLabel) : ord.source}
                            {ord.reason ? ` · ${ord.reason}` : ""}
                          </div>
                        </td>
                        <td className="px-3 py-2 tabular-nums text-[#5B6075]">
                          {ord.expiresAt ? formatDateTime(ord.expiresAt) : "—"}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={st.tone}>{t(st.label)}</Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          {ord.state === "Paid" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Ban className="h-3.5 w-3.5" />}
                              loading={cancellingId === ord.id}
                              onClick={() => void cancelOrder(ord.id)}
                            >
                              {t("撤销")}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
