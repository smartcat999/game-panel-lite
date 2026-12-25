"use client";

import type { EdgeNodeItem } from "../../../console/lib/types";

export function isEdgeOnline(edge: EdgeNodeItem): boolean {
  if (edge.status?.connected) return true;
  if (edge.status?.phase !== "Online") return false;
  if (!edge.status?.lastHeartbeatTime) return true;
  const ageMs = Date.now() - new Date(edge.status.lastHeartbeatTime).getTime();
  return ageMs < 90_000;
}

export function edgeCapabilities(edge: EdgeNodeItem) {
  const cap = edge.status?.capabilities;
  return {
    allowLobby: cap ? cap.allowLobby : Boolean(edge.spec.allowLobby),
    allowRelay: cap ? cap.allowRelay : Boolean(edge.spec.allowRelay),
    allowRemote: cap ? cap.allowRemoteControl : Boolean(edge.spec.allowRemoteControl),
  };
}

export function platformLabel(platform?: string): string {
  return platform === "lite" ? "GamePanel Lite" : "GamePanel Desktop";
}

export function platformShortLabel(platform?: string): string {
  return platform === "lite" ? "Lite" : "Desktop";
}

export function CapabilityDot({
  label,
  enabled,
  title,
}: {
  label: string;
  enabled: boolean;
  title?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs" title={title}>
      <span
        aria-hidden="true"
        className={enabled ? "h-1.5 w-1.5 rounded-full bg-[#1F9D55]" : "h-1.5 w-1.5 rounded-full bg-[#CBD0E0]"}
      />
      <span className={enabled ? "font-medium text-[#14161F]" : "text-[#8A90A6]"}>{label}</span>
    </span>
  );
}
