// Structured localization helpers for backend-emitted asynchronous task progress,
// registry sync error codes, save archive inspection reasons, and node-agent status messages.

export type StatusLocale = "zh" | "en";

const SYNC_ERROR_CODE_COPY: Record<string, { zh: string; en: string }> = {
  STORAGE_FULL: {
    zh: "对象存储或磁盘空间不足，请清理空间后重试",
    en: "Object storage or disk space is full. Free up space and try again.",
  },
  STORAGE_WRITE: {
    zh: "对象存储写入异常，请检查存储服务后重试",
    en: "Failed to write to object storage. Check your storage service and retry.",
  },
  UPSTREAM_NOT_FOUND: {
    zh: "上游未找到该资源版本 (HTTP 404)",
    en: "Resource version not found upstream (HTTP 404).",
  },
  UPSTREAM_TIMEOUT: {
    zh: "连接上游超时，请检查网络代理设置后重试",
    en: "Upstream request timed out. Check your proxy settings and try again.",
  },
  STEAM_AUTH_REQUIRED: {
    zh: "需要配置拥有该游戏的 Steam 账号才能拉取",
    en: "Configure a Steam account that owns this game to pull this resource.",
  },
  STEAM_SYNC_FAILED: {
    zh: "Steam 上游拉取失败，请稍后重试",
    en: "Steam upstream pull failed. Try again later.",
  },
  UPSTREAM_NETWORK: {
    zh: "上游文件下载失败，请检查网络代理或稍后重试",
    en: "Upstream file download failed. Check your proxy or retry later.",
  },
  INTERNAL: {
    zh: "同步上游失败，请查看下方错误详情与日志",
    en: "Upstream sync failed. Check the error details and logs below.",
  },
};

const SAVE_INSPECT_REASON_COPY: Record<string, { zh: string; en: string }> = {
  ArchiveTooLarge: {
    zh: "归档体积超过 512 MB，已跳过在线解析以节省带宽，下载或拉取后可在本地查看",
    en: "Archive exceeds 512 MB. Online inspection was skipped to save bandwidth — download or pull it to inspect locally.",
  },
  ObjectStorageUnconfigured: {
    zh: "对象存储未配置，无法在线解析归档",
    en: "Object storage is not configured; online archive inspection is unavailable.",
  },
  ArchiveNotFound: {
    zh: "对象存储中未找到该存档文件",
    en: "Save archive file was not found in object storage.",
  },
  ArchiveReadFailed: {
    zh: "读取对象存储归档失败，请稍后重试",
    en: "Failed to read archive from object storage. Try again later.",
  },
  UncompressedQuotaExceeded: {
    zh: "归档解压体积超出安全上限，已跳过在线解析",
    en: "Uncompressed archive size exceeds the safety limit; online inspection was skipped.",
  },
  UnsupportedArchiveFormat: {
    zh: "不支持的压缩格式（仅支持 .tar.gz / .zip）",
    en: "Unsupported archive format (only .tar.gz and .zip are supported).",
  },
  ArchiveInspectFailed: {
    zh: "在线解析存档失败，请下载后本地查看",
    en: "Online archive inspection failed. Download the archive to inspect locally.",
  },
};

export function localizeSyncError(
  errorCode: string | undefined,
  rawMessage: string | undefined,
  locale: StatusLocale,
): string {
  const code = (errorCode || "").trim().toUpperCase();
  if (code && SYNC_ERROR_CODE_COPY[code]) {
    return SYNC_ERROR_CODE_COPY[code][locale];
  }
  const s = (rawMessage || "").trim();
  if (!s) {
    return locale === "en"
      ? "Upstream sync failed. Check proxy settings and retry."
      : "同步上游失败，请检查代理设置后重试";
  }
  if (/blocked loopback resolution/i.test(s)) {
    return locale === "en"
      ? "Upstream DNS resolution was blocked (loopback). Configure a proxy in Registry Settings → Network Proxy and retry."
      : "上游域名解析被拦截（DNS 污染），请在「镜像设置 → 网络代理」配置可用代理后重试";
  }
  if (/no space left|disk full|insufficient storage|quota|对象存储或磁盘空间不足/i.test(s)) {
    return SYNC_ERROR_CODE_COPY.STORAGE_FULL[locale];
  }
  if (/upload part|put s3 blob|internalerror|<\?xml|<error>|对象存储写入异常/i.test(s)) {
    return SYNC_ERROR_CODE_COPY.STORAGE_WRITE[locale];
  }
  if (/status\s+404|http\s+404|not found|上游未找到该资源版本/i.test(s)) {
    return SYNC_ERROR_CODE_COPY.UPSTREAM_NOT_FOUND[locale];
  }
  if (/timeout|deadline|timed out|连接上游超时/i.test(s)) {
    return SYNC_ERROR_CODE_COPY.UPSTREAM_TIMEOUT[locale];
  }
  if (/steam login|steam\s*账号|invalid password|no subscription/i.test(s)) {
    return SYNC_ERROR_CODE_COPY.STEAM_AUTH_REQUIRED[locale];
  }
  if (/steamcmd|app_update|workshop|Steam 上游拉取失败/i.test(s)) {
    return SYNC_ERROR_CODE_COPY.STEAM_SYNC_FAILED[locale];
  }
  if (/download|connection reset|eof|http\s+5\d\d|status\s+5\d\d|上游文件下载失败/i.test(s)) {
    return SYNC_ERROR_CODE_COPY.UPSTREAM_NETWORK[locale];
  }
  if (/同步上游失败/.test(s)) {
    return SYNC_ERROR_CODE_COPY.INTERNAL[locale];
  }
  return s.length > 72 ? `${s.slice(0, 72)}...` : s;
}

export function localizeSaveInspectionMessage(
  reason: string | undefined,
  rawMessage: string | undefined,
  locale: StatusLocale,
): string {
  const key = (reason || "").trim();
  if (key && SAVE_INSPECT_REASON_COPY[key]) {
    return SAVE_INSPECT_REASON_COPY[key][locale];
  }
  const s = (rawMessage || "").trim();
  if (!s) {
    return locale === "en" ? "Unable to inspect this archive online." : "暂无法在线解析该存档内容";
  }
  if (locale === "zh") return s;
  if (s.includes("512 MB")) return SAVE_INSPECT_REASON_COPY.ArchiveTooLarge.en;
  if (s.includes("对象存储未配置")) return SAVE_INSPECT_REASON_COPY.ObjectStorageUnconfigured.en;
  if (s.includes("未找到该存档文件")) return SAVE_INSPECT_REASON_COPY.ArchiveNotFound.en;
  if (s.includes("读取对象存储归档失败")) return SAVE_INSPECT_REASON_COPY.ArchiveReadFailed.en;
  if (s.includes("超出安全上限")) return SAVE_INSPECT_REASON_COPY.UncompressedQuotaExceeded.en;
  if (s.includes("不支持的压缩格式")) return SAVE_INSPECT_REASON_COPY.UnsupportedArchiveFormat.en;
  if (s.includes("在线解析存档失败")) return SAVE_INSPECT_REASON_COPY.ArchiveInspectFailed.en;
  return s;
}

const ASYNC_STATUS_RULES: Array<{ match: RegExp; en: string | ((m: RegExpMatchArray) => string) }> = [
  { match: /^正在从镜像站拉取\s+(.+?)\s*\((\d+)%\)$/, en: (m) => `Pulling ${m[1]} from Registry (${m[2]}%)` },
  { match: /^正在从镜像站拉取\s+(.+)$/, en: (m) => `Pulling ${m[1]} from Registry` },
  { match: /^正在解压\s+(.+)$/, en: (m) => `Extracting ${m[1]}` },
  { match: /^等待下载\s+(.+)$/, en: (m) => `Waiting to download ${m[1]}` },
  { match: /^正在准备服务端资源与运行环境$/, en: "Preparing server artifacts and runtime environment" },
  { match: /^正在应用新配置并重启容器$/, en: "Applying new configuration and restarting container" },
  { match: /^正在预热镜像与制品$/, en: "Prewarming images and artifacts" },
  { match: /^节点\s+(\S+)\s+开始执行预热任务\s+(\S+)$/, en: (m) => `Node ${m[1]} started prewarm job ${m[2]}` },
  { match: /^存档已成功上传至对象存储$/, en: "Backup uploaded to object storage" },
  { match: /^存档打包完成（压缩后\s+(.+?)），准备上传至对象存储/, en: (m) => `Archive created (${m[1]} compressed), uploading to object storage...` },
  { match: /^正在通知饥荒服务端（(.+?)）执行存档并等待落盘确认/, en: (m) => `Signaling DST server (${m[1]}) to save and waiting for flush...` },
  { match: /^等待执行器认领$/, en: "Waiting for worker" },
];

export function localizeAsyncStatusMessage(
  rawMessage: string | undefined,
  locale: StatusLocale,
  errorCode?: string,
): string {
  const code = (errorCode || "").trim().toUpperCase();
  if (code && SYNC_ERROR_CODE_COPY[code]) {
    return SYNC_ERROR_CODE_COPY[code][locale];
  }
  const s = (rawMessage || "").trim();
  if (!s || locale === "zh") return s;
  for (const rule of ASYNC_STATUS_RULES) {
    const m = s.match(rule.match);
    if (m) return typeof rule.en === "function" ? rule.en(m) : rule.en;
  }
  // Fall back to sync error translation if it matches known registry sync summaries.
  if (/同步上游|对象存储|上游未找到|连接上游超时|Steam\s*账号|Steam\s*上游|上游文件下载/.test(s)) {
    return localizeSyncError(undefined, s, locale);
  }
  return s;
}
