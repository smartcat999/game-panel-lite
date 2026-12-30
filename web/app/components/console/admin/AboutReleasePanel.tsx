"use client";

import { useState } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Badge, Button, buttonClass, CopyButton, Mono } from "../ui";
import type { ReleaseInfo, ReleaseNote } from "../../../console/lib/types";
import { useWebI18n } from "../../../lib/i18n";

interface AboutReleasePanelProps {
  releaseInfo: ReleaseInfo | null;
  onCheckUpdate: () => Promise<void>;
}

const DEFAULT_UPGRADE_CMD = "curl -fsSL https://gamepanel.site/install.sh | bash";

function normalizeVersion(v?: string): string {
  return (v || "").trim().replace(/^v/i, "");
}

function buildChangelogEntries(info: ReleaseInfo | null): ReleaseNote[] {
  if (!info) return [];
  if (info.recent && info.recent.length > 0) return info.recent;
  if (!info.latestVersion) return [];
  return [
    {
      version: info.latestVersion,
      date: info.publishedAt,
      title: info.title,
      summary: info.summary,
      highlights: info.highlights,
      releaseNotes: info.releaseNotes,
    },
  ];
}

function renderInlineCode(text: string) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, i) =>
    part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
      <code
        key={i}
        className="mx-0.5 rounded bg-[#F2F4FA] px-1 py-0.5 font-mono text-[11px] text-[#14161F]"
      >
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

export function AboutReleasePanel({ releaseInfo, onCheckUpdate }: AboutReleasePanelProps) {
  const { locale, t, tf } = useWebI18n();
  const [checking, setChecking] = useState(false);

  const currentVer = normalizeVersion(releaseInfo?.currentVersion) || "—";
  const latestVer = normalizeVersion(releaseInfo?.latestVersion) || currentVer;
  const hasUpdate = Boolean(releaseInfo?.hasUpdate);
  const upgradeCmd = (releaseInfo?.upgradeCommand || "").trim() || DEFAULT_UPGRADE_CMD;
  const changelogUrl =
    releaseInfo?.changelogUrl ||
    (locale === "en" ? "https://gamepanel.site/en/changelog" : "https://gamepanel.site/changelog");
  const entries = buildChangelogEntries(releaseInfo);

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onCheckUpdate();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col divide-y divide-[#EEF0F7]">
      {/* Version summary */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-[#14161F]">GamePanel Lite</h2>
            <Mono className="text-sm font-medium text-[#5B6075]">v{currentVer}</Mono>
            {releaseInfo &&
              (hasUpdate ? (
                <Badge tone="accent">{tf("可升级至 v{version}", { version: latestVer })}</Badge>
              ) : (
                <Badge tone="success">{t("已是最新版本")}</Badge>
              ))}
          </div>
          <p className="text-xs text-[#8A90A6]">
            {t("开源轻量化游戏服管理面板")}
            {releaseInfo?.publishedAt ? tf(" · 最新版本发布于 {date}", { date: releaseInfo.publishedAt.slice(0, 10) }) : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={checking}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void handleCheck()}
          >
            {t("检查更新")}
          </Button>
          <a
            href={changelogUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass("secondary", "sm")}
          >
            {t("更新日志")}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Upgrade command bar when a newer release exists */}
      {hasUpdate && (
        <div className="flex flex-col gap-3 bg-[#F7F9FF] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="text-sm font-medium text-[#14161F]">
              {tf("宿主机一键升级至 v{version}", { version: latestVer })}
            </div>
            <div className="mt-0.5 text-xs text-[#5B6075]">
              {t("自动拉取最新镜像并平滑重启容器，保留全部实例数据与面板配置。")}
            </div>
          </div>
          <div className="flex max-w-full items-center gap-2 rounded-lg bg-white/85 px-3 py-1.5">
            <Mono className="truncate text-xs text-[#14161F]">{upgradeCmd}</Mono>
            <CopyButton text={upgradeCmd} label={t("复制命令")} />
          </div>
        </div>
      )}

      {/* In-app Changelog timeline */}
      <div className="flex-1 space-y-5 px-6 py-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#14161F]">{t("更新日志")}</h3>
          {entries.length > 0 && (
            <span className="text-xs text-[#8A90A6]">{tf("最近 {count} 个版本", { count: entries.length })}</span>
          )}
        </div>

        {entries.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#8A90A6]">
            {t("暂未获取到版本更新记录，可点击右上角「检查更新」重试或前往官网查看。")}
          </div>
        ) : (
          <div className="space-y-5">
            {entries.map((entry, idx) => {
              const ver = normalizeVersion(entry.version);
              const isLatest = idx === 0 && ver === latestVer;
              const isCurrent = ver === currentVer;
              return (
                <div
                  key={`${ver}-${idx}`}
                  className={`space-y-1.5 border-l-2 pl-4 ${
                    isLatest && hasUpdate ? "border-[#2E5BFF]" : "border-[#E3E6F2]"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Mono className="text-sm font-semibold text-[#14161F]">v{ver}</Mono>
                    {isLatest && hasUpdate ? (
                      <Badge tone="accent">{t("最新")}</Badge>
                    ) : isCurrent ? (
                      <Badge tone="neutral">{t("当前")}</Badge>
                    ) : null}
                    {entry.date && (
                      <span className="text-xs text-[#8A90A6]">{entry.date.slice(0, 10)}</span>
                    )}
                  </div>
                  {entry.title && (
                    <div className="text-[13px] font-medium text-[#14161F]">{entry.title}</div>
                  )}
                  {entry.summary && !entry.highlights?.length && (
                    <p className="text-xs leading-relaxed text-[#5B6075]">{entry.summary}</p>
                  )}
                  {entry.highlights && entry.highlights.length > 0 && (
                    <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-[#5B6075]">
                      {entry.highlights.slice(0, 6).map((item, i) => (
                        <li key={i}>{renderInlineCode(item)}</li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
