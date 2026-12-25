import type { AppItem, InstanceItem } from "../../../console/lib/types";
import { addonBindingMeta, allAddonBindings } from "./shared";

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
        matchedAddon?.title && matchedAddon.title !== fPkg ? `《${matchedAddon.title}》` : `（${fPkg}）`;
      const meta = addonBindingMeta(matchedBinding || matchedApp?.addonBinding);
      return {
        kind: "addon_artifact",
        isError: true,
        title: `${meta.noun}${displayTitle}下载失败`,
        desc:
          reason && CJK_RE.test(reason)
            ? reason
            : `连接${meta.marketLabel}超时或网络受限，可在「${addonTabLabel}」页移除或点击重试启动`,
        copyableDetail: reason && !CJK_RE.test(reason) ? reason : undefined,
        artifactName: coord,
        artifactLabel: `${meta.noun}${displayTitle}`,
      };
    }
    const appTitle = matchedApp?.displayName || "游戏";
    return {
      kind: "server_artifact",
      isError: true,
      title: `游戏服务端版本（${fVer}）下载失败`,
      desc:
        reason && CJK_RE.test(reason)
          ? reason
          : "服务端文件下载异常，可查看下载日志排查或点击重试启动",
      copyableDetail: reason && !CJK_RE.test(reason) ? reason : undefined,
      artifactName: coord,
      artifactLabel: `${appTitle} 服务端 (${fVer})`,
    };
  }
  return {
    kind: "server_artifact",
    isError: true,
    title: "服务端或附加资源下载失败",
    desc: reason && CJK_RE.test(reason) ? reason : "部分启动文件未能完成下载，可查看下载日志或点击重试启动",
    copyableDetail: reason && !CJK_RE.test(reason) ? reason : undefined,
  };
}

function humanizeFailedDescription(rawDesc: string): InstanceAlertBanner {
  const compact = compactErrorLine(rawDesc);
  if (/context deadline exceeded|i\/o timeout|timeout exceeded|deadline exceeded/i.test(rawDesc)) {
    return {
      kind: "timeout",
      isError: true,
      title: "服务端文件准备超时",
      desc: "首次下载或解压耗时较长，节点已保留缓存，点击「重试启动」即可继续",
    };
  }
  if (/Container is not running after execution|exitCode=/i.test(rawDesc)) {
    const exitMatch = rawDesc.match(/exitCode=(\d+)/i);
    return {
      kind: "crash",
      isError: true,
      title: exitMatch
        ? `游戏服务端进程异常退出（退出码 ${exitMatch[1]}）`
        : "游戏服务端进程异常退出",
      desc: "通常由启动参数、配置文件或插件冲突引起，请查看控制台输出排查",
    };
  }
  if (/pull image|manifest unknown|pull access denied|tls handshake|no such host/i.test(rawDesc)) {
    return {
      kind: "image",
      isError: true,
      title: "运行环境镜像拉取失败",
      desc: compact && !CJK_RE.test(compact)
        ? `拉取镜像异常：${compact}`
        : "计算节点拉取运行镜像超时或网络连接受限，请稍后重试启动",
      copyableDetail: compact && !CJK_RE.test(compact) ? compact : undefined,
    };
  }
  if (/no space left on device|disk quota exceeded/i.test(rawDesc)) {
    return {
      kind: "disk",
      isError: true,
      title: "实例存储空间不足",
      desc: "服务器磁盘空间已满，请清理无用文件或在「设置」中扩容后重试启动",
    };
  }
  if (/address already in use|port is already allocated/i.test(rawDesc)) {
    return {
      kind: "runtime",
      isError: true,
      title: "网络端口被占用",
      desc: "实例分配的宿主机端口暂时被占用，请稍后点击「重试启动」或联系管理员排查",
    };
  }
  if (compact && CJK_RE.test(compact)) {
    return {
      kind: "runtime",
      isError: true,
      title: "服务器运行异常",
      desc: compact,
    };
  }
  return {
    kind: "runtime",
    isError: true,
    title: "服务器运行异常",
    desc: compact || "容器启动或运行编排遇到异常，请点击「重试启动」或查看控制台排查",
    copyableDetail: compact || undefined,
  };
}

function humanizeLimitDimension(rawDesc: string): string | null {
  const low = rawDesc.toLowerCase();
  if (low.includes("memory limit exceeded")) return "内存";
  if (low.includes("cpu limit exceeded")) return "CPU";
  if (low.includes("storage limit exceeded")) return "存储空间";
  if (low.includes("instances limit exceeded")) return "服务器数量";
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
      title: dim ? `正在等待工作区${dim}配额释放` : "正在等待工作区算力配额释放",
      desc: dim
        ? `当前运行中的服务器已占满工作区${dim}配额，停止其他服务器或扩容配额后将自动启动`
        : "当前运行中的服务器已占满工作区 CPU/内存配额，停止其他服务器或扩容后将自动启动",
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (resizeFailed && resizeReason === "WaitingNode") {
    return {
      kind: "node",
      isError: false,
      title: dim ? `正在等待计算节点${dim}余量释放` : "正在等待计算节点算力余量",
      desc: dim
        ? `所在计算节点当前负载已占满${dim}，释放余量后将自动启动本服`
        : "所在计算节点当前负载已满，释放余量后将自动启动本服",
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (resizeFailed && resizeReason === "NodeDenied") {
    return {
      kind: "node",
      isError: true,
      title: dim ? `计算节点剩余可分配${dim}不足` : "计算节点剩余资源不足",
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? compactErrorLine(rawBannerDesc)
          : dim
            ? `当前计算节点剩余${dim}不足以支持本次规格调整，请调小规格或联系管理员扩容`
            : "当前计算节点剩余资源不足以支持本次规格调整，请调小规格或联系管理员扩容",
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (quotaFailed || resizeFailed) {
    return {
      kind: "quota",
      isError: true,
      title: dim ? `工作区${dim}配额不足` : "工作区配额不足",
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? compactErrorLine(rawBannerDesc)
          : dim
            ? `当前工作区可用${dim}配额不足，请先停止其他服务器、调小规格或扩容配额`
            : "当前工作区可用配额不足，请先停止其他服务器、调小规格或扩容配额",
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (schedFailed) {
    if (/no ready node matches/i.test(rawBannerDesc)) {
      return {
        kind: "node",
        isError: true,
        title: "暂无匹配的在线计算节点",
        desc: "当前没有满足该运行环境或节点选择器的在线计算节点，请联系管理员检查节点状态",
        copyableDetail: compactErrorLine(rawBannerDesc),
      };
    }
    return {
      kind: "node",
      isError: true,
      title: dim ? `计算节点剩余可分配${dim}不足` : "计算节点剩余资源不足",
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? compactErrorLine(rawBannerDesc)
          : dim
            ? `在线计算节点剩余${dim}不足以调度该规格，请调小规格或停止闲置服务器`
            : "在线计算节点剩余资源不足以调度该规格，请调小规格或停止闲置服务器",
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  return {
    kind: "quota",
    isError: true,
    title: "节点资源不足或暂无匹配的计算节点",
    desc:
      rawBannerDesc && CJK_RE.test(rawBannerDesc)
        ? compactErrorLine(rawBannerDesc)
        : "当前暂无满足该配置的计算节点或配额余额，请在「设置」中适当调小规格后重试",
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
      title: "工作区套餐已到期，服务器处于停服保号状态",
      desc: "存档数据与网络端口在宽限期内完整保留；续期或兑换套餐后服务器将自动恢复运行。",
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
      title: "游戏服务端进程反复异常退出，正在自动重试",
      desc: "通常由启动参数、配置文件或插件冲突引起，请查看控制台输出排查",
      copyableDetail: rawBannerDesc && !CJK_RE.test(rawBannerDesc) ? compactErrorLine(rawBannerDesc) : undefined,
    };
  }
  if (readyReason === "OOMKilled") {
    return {
      kind: "oom",
      isError: true,
      title: "进程因内存不足异常退出",
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? rawBannerDesc
          : "服务端进程超出内存上限被系统终止，请在「设置」中调大内存配额后重新启动。",
    };
  }
  if (readyReason === "OOMRecovered") {
    return {
      kind: "oom",
      isError: false,
      title: "曾发生内存不足，已自动重启恢复",
      desc:
        rawBannerDesc && CJK_RE.test(rawBannerDesc)
          ? rawBannerDesc
          : "建议在「设置」中适当提高内存配额，避免高峰期再次触发自动重启。",
    };
  }
  if (phase === "Unknown") {
    return {
      kind: "unknown",
      isError: false,
      title: "所在计算节点暂时失联，状态未知",
      desc: "宿主机心跳暂未恢复，运行中的游戏进程通常不受影响，节点重连后将自动恢复状态显示。",
    };
  }
  return humanizeFailedDescription(rawBannerDesc);
}
