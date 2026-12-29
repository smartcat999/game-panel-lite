import { trWeb, trfWeb } from "@/app/lib/i18n";
import { localizeApiError } from "../../../console/lib/session";
import type { AppItem, InstanceItem } from "../../../console/lib/types";
import { addonBindingMeta, allAddonBindings } from "./shared";

/**
 * Bidirectional backend error & authcode notice translator.
 * Returns localized Chinese when locale === "zh" and native English when locale === "en".
 */
export function formatServerError(raw: string, status?: number, fallback?: string): string {
  return localizeApiError(raw, status, fallback);
}

export type InstanceBannerKind =
  | "subscription"
  | "server_artifact"
  | "addon_artifact"
  | "quota"
  | "node"
  | "oom"
  | "unknown"
  | "timeout"
  | "crash"
  | "image"
  | "disk"
  | "runtime";

export interface InstanceAlertBanner {
  kind: InstanceBannerKind;
  isError: boolean;
  title: string;
  desc: string;
  copyableDetail?: string;
  artifactName?: string;
  artifactLabel?: string;
}

const CJK_RE = /[\u4e00-\u9fff]/;

function compactErrorLine(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function extractArtifactFailureReason(rawDesc: string): string {
  const idx = rawDesc.toLowerCase().indexOf("failed in registry:");
  if (idx < 0) return "";
  return compactErrorLine(rawDesc.slice(idx + "failed in registry:".length));
}

function humanizeArtifactSyncError(
  rawDesc: string,
  inst: InstanceItem,
  matchedApp: AppItem | undefined,
  addonTabLabel: string,
): InstanceAlertBanner | null {
  if (!rawDesc.includes("failed in registry")) return null;
  const reason = extractArtifactFailureReason(rawDesc);
  const m = rawDesc.match(/artifact\s+([^.\s]+)\.([^.\s]+)\.([^\s:]+)\s+failed in registry/i);
  if (m) {
    const [, fRepo, fPkg, fVer] = m;
    const coord = `${fRepo}.${fPkg}.${fVer}`;
    const matchedAddon = inst.spec.addons?.find(
      (a) => a.repository === fRepo && a.package === fPkg,
    );
    const matchedBinding = allAddonBindings(matchedApp?.addonBinding).find((b) => b.repository === fRepo);
    if (matchedAddon || matchedBinding) {
      const displayTitle =
        matchedAddon?.title && matchedAddon.title !== fPkg
          ? trfWeb("《{title}》", { title: matchedAddon.title })
          : trfWeb("（{pkg}）", { pkg: fPkg });
      const meta = addonBindingMeta(matchedBinding || matchedApp?.addonBinding);
      return {
        kind: "addon_artifact",
        isError: true,
        title: trfWeb("{noun}{title}下载失败", { noun: trWeb(meta.noun), title: displayTitle }),
        desc:
          reason && CJK_RE.test(reason)
            ? reason
            : trfWeb("连接{market}超时或网络受限，可在「{tab}」页移除或点击重试启动", {
                market: trWeb(meta.marketLabel),
                tab: trWeb(addonTabLabel),
              }),
        copyableDetail: reason && !CJK_RE.test(reason) ? reason : undefined,
        artifactName: coord,
        artifactLabel: `${trWeb(meta.noun)}${displayTitle}`,
      };
    }
    const appTitle = matchedApp?.displayName ? trWeb(matchedApp.displayName) : trWeb("游戏");
    return {
      kind: "server_artifact",
      isError: true,
      title: trfWeb("游戏服务端版本（{ver}）下载失败", { ver: fVer }),
      desc:
        reason && CJK_RE.test(reason)
          ? reason
          : trWeb("服务端文件下载异常，可查看下载日志排查或点击重试启动"),
      copyableDetail: reason && !CJK_RE.test(reason) ? reason : undefined,
      artifactName: coord,
      artifactLabel: trfWeb("{app} 服务端 ({ver})", { app: appTitle, ver: fVer }),
    };
  }
  return {
    kind: "server_artifact",
    isError: true,
    title: trWeb("服务端或附加资源下载失败"),
    desc: reason && CJK_RE.test(reason) ? reason : trWeb("部分启动文件未能完成下载，可查看下载日志或点击重试启动"),
    copyableDetail: reason && !CJK_RE.test(reason) ? reason : undefined,
  };
}

function humanizeFailedDescription(rawDesc: string): InstanceAlertBanner {
  const compact = compactErrorLine(rawDesc);
  if (/context deadline exceeded|i\/o timeout|timeout exceeded|deadline exceeded/i.test(rawDesc)) {
    return {
      kind: "timeout",
      isError: true,
      title: trWeb("服务端文件准备超时"),
      desc: trWeb("首次下载或解压耗时较长，节点已保留缓存，点击「重试启动」即可继续"),
    };
  }
  if (/Container is not running after execution|exitCode=/i.test(rawDesc)) {
    const exitMatch = rawDesc.match(/exitCode=(\d+)/i);
    return {
      kind: "crash",
      isError: true,
      title: exitMatch
        ? trfWeb("游戏服务端进程异常退出（退出码 {code}）", { code: exitMatch[1] })
        : trWeb("游戏服务端进程异常退出"),
      desc: trWeb("通常由启动参数、配置文件或插件冲突引起，请查看控制台输出排查"),
    };
  }
  if (/pull image|manifest unknown|pull access denied|tls handshake|no such host/i.test(rawDesc)) {
    return {
      kind: "image",
      isError: true,
      title: trWeb("运行环境镜像拉取失败"),
      desc: compact && !CJK_RE.test(compact)
        ? trfWeb("拉取镜像异常：{detail}", { detail: compact })
        : trWeb("计算节点拉取运行镜像超时或网络连接受限，请稍后重试启动"),
      copyableDetail: compact && !CJK_RE.test(compact) ? compact : undefined,
    };
  }
  if (/no space left on device|disk quota exceeded/i.test(rawDesc)) {
    return {
      kind: "disk",
      isError: true,
      title: trWeb("实例存储空间不足"),
      desc: trWeb("服务器磁盘空间已满，请清理无用文件或在「设置」中扩容后重试启动"),
    };
  }
  if (/address already in use|port is already allocated/i.test(rawDesc)) {
    return {
      kind: "runtime",
      isError: true,
      title: trWeb("网络端口被占用"),
      desc: trWeb("实例分配的宿主机端口暂时被占用，请稍后点击「重试启动」或联系管理员排查"),
    };
  }
  if (compact && CJK_RE.test(compact)) {
    return {
      kind: "runtime",
      isError: true,
      title: trWeb("服务器运行异常"),
      desc: compact,
    };
  }
  return {
    kind: "runtime",
    isError: true,
    title: trWeb("服务器运行异常"),
    desc: compact || trWeb("容器启动或运行编排遇到异常，请点击「重试启动」或查看控制台排查"),
    copyableDetail: compact || undefined,
  };
}

function humanizeLimitDimension(rawDesc: string): string | null {
  const low = rawDesc.toLowerCase();
  if (low.includes("memory limit exceeded")) return trWeb("内存");
  if (low.includes("cpu limit exceeded")) return "CPU";
  if (low.includes("storage limit exceeded")) return trWeb("存储空间");
  if (low.includes("instances limit exceeded")) return trWeb("服务器数量");
  return null;
}

function humanizeSchedulingOrQuotaError(opts: {
  quotaFailed: boolean;
  schedFailed: boolean;
  resizeFailed: boolean;
  resizeReason?: string;
  rawBannerDesc: string;
}): InstanceAlertBanner {
  const { quotaFailed, schedFailed, resizeFailed, resizeReason, rawBannerDesc } = opts;
  const dim = humanizeLimitDimension(rawBannerDesc);
  if (resizeFailed && resizeReason === "WaitingQuota") {
    return {
      kind: "quota",
      isError: false,
      title: dim ? trfWeb("正在等待工作区{dim}配额释放", { dim }) : trWeb("正在等待工作区算力配额释放"),
      desc: dim
        ? trfWeb("当前运行中的服务器已占满工作区{dim}配额，停止其他服务器或扩容配额后将自动启动", { dim })
        : trWeb("当前运行中的服务器已占满工作区 CPU/内存配额，停止其他服务器或扩容后将自动启动"),
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (resizeFailed && resizeReason === "WaitingNode") {
    return {
      kind: "node",
      isError: false,
      title: dim ? trfWeb("正在等待计算节点{dim}余量释放", { dim }) : trWeb("正在等待计算节点算力余量"),
      desc: dim
        ? trfWeb("所在计算节点当前负载已占满{dim}，释放余量后将自动启动本服", { dim })
        : trWeb("所在计算节点当前负载已满，释放余量后将自动启动本服"),
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (resizeFailed && resizeReason === "NodeDenied") {
    return {
      kind: "node",
      isError: true,
      title: dim ? trfWeb("计算节点剩余可分配{dim}不足", { dim }) : trWeb("计算节点剩余资源不足"),
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? compactErrorLine(rawBannerDesc)
          : dim
            ? trfWeb("当前计算节点剩余{dim}不足以支持本次规格调整，请调小规格或联系管理员扩容", { dim })
            : trWeb("当前计算节点剩余资源不足以支持本次规格调整，请调小规格或联系管理员扩容"),
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (quotaFailed || resizeFailed) {
    return {
      kind: "quota",
      isError: true,
      title: dim ? trfWeb("工作区{dim}配额不足", { dim }) : trWeb("工作区配额不足"),
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? compactErrorLine(rawBannerDesc)
          : dim
            ? trfWeb("当前工作区可用{dim}配额不足，请先停止其他服务器、调小规格或扩容配额", { dim })
            : trWeb("当前工作区可用配额不足，请先停止其他服务器、调小规格或扩容配额"),
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (schedFailed) {
    if (/no ready node matches/i.test(rawBannerDesc)) {
      return {
        kind: "node",
        isError: true,
        title: trWeb("暂无匹配的在线计算节点"),
        desc: trWeb("当前没有满足该运行环境或节点选择器的在线计算节点，请联系管理员检查节点状态"),
        copyableDetail: compactErrorLine(rawBannerDesc),
      };
    }
    return {
      kind: "node",
      isError: true,
      title: dim ? trfWeb("计算节点剩余可分配{dim}不足", { dim }) : trWeb("计算节点剩余资源不足"),
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? compactErrorLine(rawBannerDesc)
          : dim
            ? trfWeb("在线计算节点剩余{dim}不足以调度该规格，请调小规格或停止闲置服务器", { dim })
            : trWeb("在线计算节点剩余资源不足以调度该规格，请调小规格或停止闲置服务器"),
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  return {
    kind: "quota",
    isError: true,
    title: trWeb("节点资源不足或暂无匹配的计算节点"),
    desc:
      rawBannerDesc && CJK_RE.test(rawBannerDesc)
        ? compactErrorLine(rawBannerDesc)
        : trWeb("当前暂无满足该配置的计算节点或配额余额，请在「设置」中适当调小规格后重试"),
    copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
  };
}

export function resolveInstanceAlertBanner(opts: {
  inst: InstanceItem;
  matchedApp?: AppItem;
  addonTabLabel: string;
  phase: string;
  unschedulable: boolean;
  quotaFailed?: boolean;
  schedFailed?: boolean;
  resizeFailed?: boolean;
  resizeReason?: string;
  readyReason?: string;
  rawBannerDesc: string;
  tenantSuspended?: boolean;
}): InstanceAlertBanner | null {
  const {
    inst,
    matchedApp,
    addonTabLabel,
    phase,
    unschedulable,
    quotaFailed = false,
    schedFailed = false,
    resizeFailed = false,
    resizeReason,
    readyReason,
    rawBannerDesc,
    tenantSuspended,
  } = opts;
  if (tenantSuspended && inst.spec.state === "Running") {
    return {
      kind: "subscription",
      isError: false,
      title: trWeb("工作区套餐已到期，服务器处于停服保号状态"),
      desc: trWeb("存档数据与网络端口在宽限期内完整保留；续期或兑换套餐后服务器将自动恢复运行。"),
    };
  }
  const activeIssue =
    unschedulable ||
    phase === "Failed" ||
    phase === "Unknown" ||
    readyReason === "OOMKilled" ||
    readyReason === "OOMRecovered" ||
    readyReason === "ContainerRestarting";
  if (!activeIssue) return null;

  const artifactBanner = humanizeArtifactSyncError(rawBannerDesc, inst, matchedApp, addonTabLabel);
  if (artifactBanner) return artifactBanner;

  if (unschedulable) {
    return humanizeSchedulingOrQuotaError({
      quotaFailed,
      schedFailed,
      resizeFailed,
      resizeReason,
      rawBannerDesc,
    });
  }
  if (readyReason === "ContainerRestarting") {
    return {
      kind: "crash",
      isError: true,
      title: trWeb("游戏服务端进程反复异常退出，正在自动重试"),
      desc: trWeb("通常由启动参数、配置文件或插件冲突引起，请查看控制台输出排查"),
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (readyReason === "OOMKilled") {
    return {
      kind: "oom",
      isError: true,
      title: trWeb("进程因内存不足异常退出"),
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? rawBannerDesc
          : trWeb("服务端进程超出内存上限被系统终止，请在「设置」中调大内存配额后重新启动。"),
    };
  }
  if (readyReason === "OOMRecovered") {
    return {
      kind: "oom",
      isError: false,
      title: trWeb("曾发生内存不足，已自动重启恢复"),
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? rawBannerDesc
          : trWeb("建议在「设置」中适当提高内存配额，避免高峰期再次触发自动重启。"),
    };
  }
  if (phase === "Unknown") {
    return {
      kind: "unknown",
      isError: false,
      title: trWeb("所在计算节点暂时失联，状态未知"),
      desc: trWeb("宿主机心跳暂未恢复，运行中的游戏进程通常不受影响，节点重连后将自动恢复状态显示。"),
    };
  }
  return humanizeFailedDescription(rawBannerDesc);
}
