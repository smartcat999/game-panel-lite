"use client";

import { Fragment, useEffect } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, X } from "lucide-react";
import type { AuditEventItem } from "../../console/lib/types";
import {
  type NotificationDeliveryRecord,
  describeAuditAction,
  describeAuditMethodPath,
  describeAuditTargetBase,
  describeChannelType,
  formatAuditActor,
  formatAuditPathShort,
  formatAuditRole,
  formatDateTime,
  summarizeUserAgent,
} from "../../console/lib/observability";
import { Badge, CopyButton, focusRing, Modal, Mono } from "./ui";
import { useWebI18n } from "@/app/lib/i18n";

function renderBreakablePath(uri: string) {
  const parts = uri.split("/");
  return parts.map((seg, idx) =>
    idx === 0 ? (
      <Fragment key={idx}>{seg}</Fragment>
    ) : (
      <Fragment key={idx}>
        <wbr />/{seg}
      </Fragment>
    ),
  );
}

export function AuditDetailModal({
  event,
  onClose,
  onTraceLogs,
}: {
  event: AuditEventItem | null;
  onClose: () => void;
  onTraceLogs?: (requestId: string) => void;
}) {
  const { t, tf } = useWebI18n();
  if (!event) {
    return <Modal open={false} onClose={onClose} title={t("操作审计详情")} width="max-w-[480px]" />;
  }

  const code = event.statusCode || 200;
  const tone = code >= 500 ? "danger" : code >= 400 ? "warning" : "success";
  const statusLabel =
    code === 403
      ? t("403 拒绝")
      : code === 401
        ? t("401 未授权")
        : code >= 400
          ? tf("{code} 异常", { code })
          : tf("{code} 成功", { code });

  const methodPath = describeAuditMethodPath(event);
  const spaceIdx = methodPath.indexOf(" ");
  const httpMethod = spaceIdx > 0 ? methodPath.slice(0, spaceIdx) : "POST";
  const httpUri = spaceIdx > 0 ? methodPath.slice(spaceIdx + 1) : methodPath;
  const reqId = event.requestID || event.metadata.name;
  const rawUa = event.attributes?.userAgent || "GamePanel Console Client";
  const targetBase = describeAuditTargetBase(event);
  const roleLabel = formatAuditRole(event.attributes?.role);
  const targetName = event.targetName || event.resourceName || event.metadata.name || "";
  const filePath = formatAuditPathShort(event.attributes?.path, event.metadata.tenant, targetName);
  const hasDiff = Boolean(event.attributes?.diffBefore || event.attributes?.diffAfter);

  const title = (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="truncate">{describeAuditAction(event)}</span>
      <Badge tone={tone}>{statusLabel}</Badge>
    </span>
  );

  return (
    <Modal open={true} onClose={onClose} title={title} width="max-w-[480px]">
      <div className="pb-1">
        <dl className="divide-y divide-[#EEF0F7] text-[13px]">
          <div className="grid grid-cols-[76px_1fr] items-center gap-3 py-2.5">
            <dt className="text-[#5B6075]">{t("目标资源")}</dt>
            <dd className="flex min-w-0 items-center gap-2 font-medium text-[#14161F]">
              <Mono className="truncate">{targetBase}</Mono>
              {roleLabel && <Badge tone="accent">{roleLabel}</Badge>}
            </dd>
          </div>

          {filePath && (
            <div className="grid grid-cols-[76px_1fr] items-center gap-3 py-2.5">
              <dt className="text-[#5B6075]">{t("文件路径")}</dt>
              <dd className="min-w-0">
                <Mono className="block truncate text-xs text-[#3D4258]">{filePath}</Mono>
              </dd>
            </div>
          )}

          <div className="grid grid-cols-[76px_1fr] items-center gap-3 py-2.5">
            <dt className="text-[#5B6075]">{t("操作主体")}</dt>
            <dd className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium text-[#14161F]">{formatAuditActor(event.actor)}</span>
              <span className="text-[#8A90A6]">·</span>
              <Mono className="shrink-0 text-xs text-[#5B6075]">{event.clientIP || "127.0.0.1"}</Mono>
            </dd>
          </div>

          <div className="grid grid-cols-[76px_1fr] items-center gap-3 py-2.5">
            <dt className="text-[#5B6075]">{t("发生时间")}</dt>
            <dd className="font-mono text-[#14161F]">
              {formatDateTime(event.timestamp || event.metadata.creationTimestamp)}
            </dd>
          </div>

          <div className="grid grid-cols-[76px_1fr] items-center gap-3 py-2.5">
            <dt className="text-[#5B6075]">{t("客户端")}</dt>
            <dd className="truncate text-[#14161F]" title={rawUa}>
              {summarizeUserAgent(rawUa)}
            </dd>
          </div>

          <div className="grid grid-cols-[76px_1fr] items-center gap-3 py-2.5">
            <dt className="text-[#5B6075]">{t("请求 ID")}</dt>
            <dd className="flex min-w-0 items-center justify-between gap-2">
              <Mono className="truncate text-xs text-[#3D4258]">{reqId}</Mono>
              <div className="flex shrink-0 items-center gap-1">
                {onTraceLogs && event.requestID && (
                  <button
                    type="button"
                    onClick={() => onTraceLogs(event.requestID!)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-[#2B3AE8] transition-colors hover:bg-[#EEF1FF] ${focusRing}`}
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                    {t("追踪日志")}
                  </button>
                )}
                <CopyButton text={reqId} label={t("复制请求 ID")} />
              </div>
            </dd>
          </div>
        </dl>

        <div className="mt-4">
          <div className="mb-1.5 text-xs text-[#5B6075]">{t("请求接口")}</div>
          <div className="flex items-baseline gap-2.5 rounded-xl bg-[#F7F8FC] px-3.5 py-2.5 font-mono text-xs leading-relaxed">
            <span className="shrink-0 font-semibold text-[#2B3AE8]">{httpMethod}</span>
            <span className="min-w-0 break-words text-[#3D4258]">{renderBreakablePath(httpUri)}</span>
          </div>
        </div>

        {hasDiff && (
          <div className="mt-3.5">
            <div className="mb-1.5 text-xs text-[#5B6075]">{t("变更内容")}</div>
            <div className="space-y-1.5 font-mono text-xs leading-relaxed">
              {event.attributes?.diffBefore && (
                <div className="break-words rounded-xl bg-[#FDECEC]/80 px-3.5 py-2 text-[#B42318]">
                  - {event.attributes.diffBefore}
                </div>
              )}
              {event.attributes?.diffAfter && (
                <div className="break-words rounded-xl bg-[#E8F8EF]/80 px-3.5 py-2 text-[#16794B]">
                  + {event.attributes.diffAfter}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function NotificationDetailModal({
  delivery,
  onClose,
}: {
  delivery: NotificationDeliveryRecord | null;
  onClose: () => void;
}) {
  const { t, tf } = useWebI18n();
  useEffect(() => {
    if (!delivery) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [delivery, onClose]);

  if (!delivery || typeof document === "undefined") {
    return null;
  }

  const tone =
    delivery.status === "delivered"
      ? "success"
      : delivery.status === "retrying"
        ? "warning"
        : "danger";
  const statusLabel =
    delivery.status === "delivered"
      ? t("已送达")
      : delivery.status === "retrying"
        ? t("重试中")
        : t("发送失败");

  return createPortal(
    <div
      className="gp-fade-in fixed inset-0 z-50 flex justify-end bg-[#14161F]/22 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tf("{channelName} 通知详情", { channelName: delivery.channelName })}
        onClick={(e) => e.stopPropagation()}
        className="gp-drawer-in flex h-full w-[min(460px,100vw)] flex-col border-l border-[#E3E6F2] bg-[#FAFBFD] shadow-2xl"
      >
        <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[#E6E8F0] bg-white px-5">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-[#14161F]">
              {delivery.channelName}
            </h3>
            <Badge tone={tone} className="shrink-0">
              {statusLabel}
            </Badge>
          </div>
          <button
            type="button"
            aria-label={t("关闭通知详情")}
            onClick={onClose}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#697089] transition-colors hover:bg-[#F1F3F9] hover:text-[#14161F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#EEF0F7] bg-white p-4 tabular-nums">
            <div className="min-w-0">
              <div className="text-[#8A90A6]">{t("渠道类型")}</div>
              <div className="mt-0.5 truncate font-medium text-[#14161F]">
                {describeChannelType(delivery.channelType)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#8A90A6]">{t("投递尝试")}</div>
              <div className="mt-0.5 truncate font-mono text-[#14161F]">
                {t("共")} {delivery.attempts} {t("次")}
              </div>
            </div>
            <div className="col-span-2 border-t border-[#F1F3F9] pt-2.5">
              <div className="text-[#8A90A6]">{t("发送时间")}</div>
              <div className="mt-0.5 font-mono text-[#3D4258]">
                {formatDateTime(delivery.timestamp)}
              </div>
            </div>
            {delivery.nextRetryAt && (
              <div className="col-span-2 border-t border-[#F1F3F9] pt-2.5">
                <div className="text-[#8A90A6]">{t("下次重试")}</div>
                <div className="mt-0.5 font-mono text-[#B54708]">
                  {formatDateTime(delivery.nextRetryAt)}
                </div>
              </div>
            )}
            <div className="col-span-2 border-t border-[#F1F3F9] pt-2.5">
              <div className="text-[#8A90A6]">{t("记录 ID")}</div>
              <div className="mt-0.5 flex items-center justify-between gap-2">
                <Mono className="truncate text-[#3D4258]">{delivery.deliveryId}</Mono>
                <CopyButton text={delivery.deliveryId} label={t("复制记录 ID")} />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#EEF0F7] bg-white p-4">
            <div className="mb-1.5 font-medium text-[#3D4258]">{t("推送内容")}</div>
            <div className="space-y-1.5">
              <div className="text-[13px] font-medium text-[#14161F]">{delivery.title}</div>
              {delivery.message && (
                <div className="whitespace-pre-wrap break-words leading-relaxed text-[#4B556B]">
                  {delivery.message}
                </div>
              )}
            </div>
          </div>

          {delivery.error && (
            <div className="rounded-xl border border-[#FECDCA] bg-[#FEF3F2]/70 p-4">
              <div className="mb-1.5 font-medium text-[#B42318]">{t("错误响应")}</div>
              <div className="break-words font-mono leading-relaxed text-[#B42318]">
                {delivery.error}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
