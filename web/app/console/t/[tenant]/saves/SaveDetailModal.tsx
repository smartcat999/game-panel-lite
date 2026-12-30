"use client";

import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { useConsole } from "../../../ConsoleProvider";
import { formatBytes } from "../../../lib/format";
import { errorMessage } from "../../../lib/session";
import type { SaveArchiveItem } from "../../../lib/types";
import { Button, Modal, Segmented } from "../../../../components/console/ui";
import { formatSaveArchiveDisplayName } from "../../../../components/console/servers/backupUtils";
import { useWebI18n } from "@/app/lib/i18n";
import { localizeSaveInspectionMessage } from "@/app/lib/i18n/status_messages";

type DetailTab = "config" | "addons" | "dirs";

export function SaveDetailModal({
  save,
  appLabel,
  sourceText,
  onClose,
  onDownload,
  onRestore,
  onUpdated,
}: {
  save: SaveArchiveItem | null;
  appLabel: string;
  sourceText: string;
  onClose: () => void;
  onDownload: (save: SaveArchiveItem) => void;
  onRestore: (save: SaveArchiveItem) => void;
  onUpdated: (save: SaveArchiveItem) => void;
}) {
  const { locale, t, tf } = useWebI18n();
  const { tenant, apiFetch } = useConsole();
  const [detail, setDetail] = useState<SaveArchiveItem | null>(save);
  const [tab, setTab] = useState<DetailTab>("config");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!save) {
      setDetail(null);
      return;
    }
    setDetail(save);
    setTab("config");
    setError("");

    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const inspectUrl = `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(
      save.metadata.tenant || tenant,
    )}/saves/${encodeURIComponent(save.metadata.name)}?inspect=true`;

    const runInspect = async () => {
      setLoading(true);
      try {
        const res = await apiFetch(inspectUrl);
        if (!res.ok) throw new Error(await errorMessage(res, t("获取存档详情失败")));
        const data = (await res.json()) as SaveArchiveItem;
        if (!alive) return;
        setDetail(data);
        onUpdated(data);
        const phase = data.inspection?.phase || "";
        if (phase === "Pending") {
          timer = setTimeout(() => void runInspect(), 1500);
        } else {
          setLoading(false);
          if ((data.inspection?.configItems?.length || 0) === 0) {
            if ((data.inspection?.addons?.length || 0) > 0) setTab("addons");
            else if ((data.inspection?.archiveDirectories?.length || 0) > 0) setTab("dirs");
          }
        }
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : t("获取存档详情失败"));
        setLoading(false);
      }
    };

    void runInspect();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [save, tenant, apiFetch, onUpdated, t]);

  const active = detail || save;
  const ins = active?.inspection;
  const configs = ins?.configItems ?? [];
  const addons = ins?.addons ?? [];
  const dirs = ins?.archiveDirectories ?? [];

  const sizeTitle =
    active && ins?.uncompressedBytes
      ? tf("压缩包 {v0} · 解压后约 {v1}", { v0: formatBytes(active.sizeBytes), v1: formatBytes(ins.uncompressedBytes) })
      : undefined;

  return (
    <Modal
      open={Boolean(save)}
      onClose={onClose}
      title={active ? formatSaveArchiveDisplayName(active.displayName, active.sourceName) : t("云存档详情")}
      footer={
        active ? (
          <>
            <Button variant="secondary" onClick={() => onDownload(active)}>
              <Download className="h-4 w-4" />
              {t("下载存档")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                onClose();
                onRestore(active);
              }}
            >
              {t("恢复到服务器")}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {active && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-[#F7F8FC] px-4 py-3 sm:grid-cols-4">
            <div className="min-w-0">
              <dt className="text-[11px] font-medium text-[#8A90A6]">{t("所属游戏")}</dt>
              <dd className="mt-0.5 truncate text-[13px] font-medium text-[#14161F]" title={appLabel}>
                {appLabel}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-medium text-[#8A90A6]">{t("存档来源")}</dt>
              <dd className="mt-0.5 truncate text-[13px] font-medium text-[#14161F]" title={sourceText}>
                {sourceText}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-medium text-[#8A90A6]">{t("存档大小")}</dt>
              <dd
                className="mt-0.5 truncate text-[13px] font-medium tabular-nums text-[#14161F]"
                title={sizeTitle}
              >
                {formatBytes(active.sizeBytes)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-medium text-[#8A90A6]">{t("包含文件")}</dt>
              <dd className="mt-0.5 truncate text-[13px] font-medium tabular-nums text-[#14161F]">
                {ins?.fileCount ? tf("{fileCount} 个", { fileCount: ins.fileCount }) : loading ? t("解析中…") : "—"}
              </dd>
            </div>
          </dl>
        )}

        <Segmented
          size="sm"
          label={t("云存档详情视图")}
          value={tab}
          onChange={setTab}
          items={[
            { value: "config", label: t("配置参数") },
            { value: "addons", label: t("模组") },
            { value: "dirs", label: t("目录结构") },
          ]}
        />

        <div className="h-[300px] overflow-y-auto rounded-xl border border-[#EEF0F7] bg-[#FAFBFD]">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-[#5B6075]">
              <Loader2 className="h-4 w-4 animate-spin text-[#2B3AE8]" />
              <span>{t("正在按需解析云存档信息...")}</span>
            </div>
          ) : error ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-[#B42318]">
              {error}
            </div>
          ) : ins?.phase === "Skipped" || ins?.phase === "Failed" ? (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-[#5B6075]">
              {localizeSaveInspectionMessage(ins.reason, ins.message, locale)}
            </div>
          ) : tab === "config" ? (
            configs.length === 0 ? (
              <div className="flex h-full items-center justify-center px-6 text-sm text-[#8A90A6]">
                {t("未检测到可展示的游戏配置项")}
              </div>
            ) : (
              <dl className="divide-y divide-[#EEF0F7]">
                {configs.map((c) => (
                  <div
                    key={`${c.group || ""}:${c.key}`}
                    className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs"
                  >
                    <dt className="truncate text-[#5B6075]">{c.label || c.key}</dt>
                    <dd className="max-w-[55%] truncate font-mono text-[#14161F]">
                      {c.secret ? (c.hasValue ? "••••••" : t("未设置")) : c.value || "—"}
                    </dd>
                  </div>
                ))}
              </dl>
            )
          ) : tab === "addons" ? (
            addons.length === 0 ? (
              <div className="flex h-full items-center justify-center px-6 text-sm text-[#8A90A6]">
                {t("未检测到已启用的模组或插件")}
              </div>
            ) : (
              <ul className="divide-y divide-[#EEF0F7]">
                {addons.map((a, idx) => (
                  <li
                    key={`${a.id || a.name}-${idx}`}
                    className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#14161F]">{a.name}</div>
                      {a.id && a.id !== a.name && (
                        <div className="truncate font-mono text-[11px] text-[#8A90A6]">{a.id}</div>
                      )}
                    </div>
                    {a.version && (
                      <span className="shrink-0 font-mono text-[11px] text-[#8A90A6]">{a.version}</span>
                    )}
                  </li>
                ))}
              </ul>
            )
          ) : dirs.length === 0 ? (
            <div className="flex h-full items-center justify-center px-6 text-sm text-[#8A90A6]">
              {t("暂无目录结构记录")}
            </div>
          ) : (
            <ul className="divide-y divide-[#EEF0F7] font-mono text-xs text-[#464B5E]">
              {dirs.map((d) => (
                <li key={d} className="truncate px-4 py-2">
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
