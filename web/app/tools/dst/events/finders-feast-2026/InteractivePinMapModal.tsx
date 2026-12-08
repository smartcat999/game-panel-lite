"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  ExternalLink,
  Minus,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import type { DayQuest, MapTarget } from "./data";
import { EVENT_CONFIG } from "./data";

interface InteractivePinMapModalProps {
  unlockedDays: DayQuest[];
  selectedDay: number;
  onSelectDay: (day: number) => void;
  onClose: () => void;
}

function getBiomeLabel(x: number, y: number): string {
  if (y < 21) return "上方沙滩";
  if (x < 40 && y < 48) return "左上雪原";
  if (x >= 40 && x < 64 && y < 48) return "中上沼泽";
  if (x >= 64 && y < 40) return "右上林地";
  if (x >= 62 && y >= 40 && y < 74) return "右侧秋林";
  if (x < 54 && y >= 48) return "左下雪地";
  if (x >= 54 && y >= 74) return "右下边缘";
  return "中部交界";
}

function getTargetTitle(target: MapTarget, targetIndex: number): string {
  if (target.kind === "tool") return target.label ?? "先拿工具";
  if (target.label) return `#${targetIndex} ${target.label}`;
  return `#${targetIndex} ${getBiomeLabel(target.x, target.y)}`;
}

export function InteractivePinMapModal({
  unlockedDays,
  selectedDay,
  onSelectDay,
  onClose,
}: InteractivePinMapModalProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [vpSize, setVpSize] = useState({ width: 760, height: 620 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
  });

  const quest = useMemo(
    () => unlockedDays.find((d) => d.day === selectedDay) ?? unlockedDays[unlockedDays.length - 1],
    [unlockedDays, selectedDay]
  );

  const targets = quest.targets;
  const baseSize = useMemo(
    () => Math.max(190, Math.min(vpSize.width, vpSize.height) * 0.94),
    [vpSize.width, vpSize.height]
  );

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      setVpSize({ width: el.clientWidth || 760, height: el.clientHeight || 620 });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const clampPan = useCallback(
    (nx: number, ny: number, z: number) => {
      const limitX = Math.max(40, (baseSize * z - vpSize.width) / 2 + 120);
      const limitY = Math.max(40, (baseSize * z - vpSize.height) / 2 + 120);
      return {
        x: Math.max(-limitX, Math.min(limitX, nx)),
        y: Math.max(-limitY, Math.min(limitY, ny)),
      };
    },
    [baseSize, vpSize.width, vpSize.height]
  );

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setActiveIndex(null);
  }, []);

  const focusTarget = useCallback(
    (index: number, nextZoom = 2.6) => {
      const t = targets[index];
      if (!t) return;
      const z = Math.max(1.8, Math.min(4.2, nextZoom));
      const dx = ((t.x - 50) / 100) * baseSize;
      const dy = ((t.y - 50) / 100) * baseSize;
      setActiveIndex(index);
      setZoom(z);
      setPan(clampPan(-dx * z, -dy * z, z));
    },
    [targets, baseSize, clampPan]
  );

  const handleDaySwitch = useCallback(
    (day: number) => {
      onSelectDay(day);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setActiveIndex(null);
    },
    [onSelectDay]
  );

  const stepTarget = useCallback(
    (delta: number) => {
      if (!targets.length) return;
      const next =
        activeIndex === null
          ? delta > 0
            ? 0
            : targets.length - 1
          : (activeIndex + delta + targets.length) % targets.length;
      focusTarget(next, Math.max(zoom, 2.5));
    },
    [targets.length, activeIndex, focusTarget, zoom]
  );

  const applyZoom = useCallback(
    (targetZoom: number) => {
      const clamped = Math.max(1, Math.min(4.5, Number(targetZoom.toFixed(2))));
      setZoom((prevZoom) => {
        const ratio = clamped / prevZoom;
        setPan((prevPan) =>
          clamped <= 1.02 ? { x: 0, y: 0 } : clampPan(prevPan.x * ratio, prevPan.y * ratio, clamped)
        );
        return clamped;
      });
    },
    [clampPan]
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      applyZoom(zoom * factor);
    },
    [zoom, applyZoom]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest("button")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
      };
      setIsDragging(true);
    },
    [pan.x, pan.y]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      setPan(clampPan(dragRef.current.origPanX + dx, dragRef.current.origPanY + dy, zoom));
    },
    [clampPan, zoom]
  );

  const endDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    if (e.currentTarget.hasPointerCapture(dragRef.current.pointerId)) {
      e.currentTarget.releasePointerCapture(dragRef.current.pointerId);
    }
    dragRef.current.active = false;
    setIsDragging(false);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") stepTarget(1);
      if (e.key === "ArrowLeft") stepTarget(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, stepTarget]);

  const pinScale = 1 / Math.pow(zoom, 0.72);
  let targetCounter = 0;
  const numberedTargets = targets.map((t, idx) => {
    const displayNum = t.kind === "tool" ? 0 : ++targetCounter;
    return { target: t, idx, displayNum };
  });

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/84 p-2.5 backdrop-blur-md md:p-5"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 6 }}
        transition={{ duration: 0.18 }}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[90vh] w-full max-w-[1260px] flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0c121d] text-[#f3f0e8] shadow-2xl"
      >
        {/* Top Control Bar */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#0e1522] px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
            {unlockedDays.map((d) => {
              const active = d.day === quest.day;
              return (
                <button
                  key={d.day}
                  type="button"
                  onClick={() => handleDaySwitch(d.day)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold whitespace-nowrap transition sm:px-3 ${
                    active
                      ? "bg-[#f0ad42] text-[#110d08] shadow"
                      : "border border-white/12 bg-white/[0.04] text-[#cfd9e8] hover:border-[#f0ad42] hover:text-white"
                  }`}
                >
                  {d.rewardImage && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={d.rewardImage} alt={d.reward} className="h-4 w-4 object-contain" />
                  )}
                  <span>D{d.day}</span>
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <div className="hidden items-center gap-1 rounded-full border border-white/12 bg-black/30 p-0.5 sm:flex">
              {[
                { label: "全览", value: 1 },
                { label: "2×", value: 2 },
                { label: "3.2×", value: 3.2 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => (preset.value === 1 ? resetView() : applyZoom(preset.value))}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    Math.abs(zoom - preset.value) < 0.25
                      ? "bg-white/18 text-white"
                      : "text-[#9fb0c7] hover:text-white"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => applyZoom(zoom / 1.35)}
              aria-label="缩小地图"
              className="rounded-full border border-white/15 bg-white/[0.04] p-1.5 text-[#cbd5e1] hover:border-white/35 hover:text-white"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyZoom(zoom * 1.35)}
              aria-label="放大地图"
              className="rounded-full border border-white/15 bg-white/[0.04] p-1.5 text-[#cbd5e1] hover:border-white/35 hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={resetView}
              aria-label="重置视角"
              className="rounded-full border border-white/15 bg-white/[0.04] p-1.5 text-[#cbd5e1] hover:border-white/35 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭点位图"
              className="ml-1 rounded-full border border-white/15 bg-white/[0.06] p-1.5 text-[#cbd5e1] hover:border-white/40 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Split Body */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Interactive Zoomable & Pannable Real 4000x4000 Map Canvas */}
          <div
            ref={viewportRef}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className="relative flex flex-1 touch-none items-center justify-center overflow-hidden bg-[#070b12] select-none cursor-grab active:cursor-grabbing"
          >
            <div
              style={{
                width: baseSize,
                height: baseSize,
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: "center center",
                transition: isDragging ? "none" : "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className="relative shrink-0 overflow-hidden rounded-2xl border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.7)]"
            >
              {/* Genuine Stitched 4000x4000 -> 2000x2000 Official Klei Island Map */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={EVENT_CONFIG.fullMapImage}
                alt="饥荒联机版冬日寻宝盛宴完整实景地图"
                draggable={false}
                className="pointer-events-none h-full w-full object-cover"
              />

              {/* Subtle Spawn/Table Reference Anchor at (50%, 50%) */}
              <div
                style={{
                  left: "50%",
                  top: "50%",
                  transform: `translate(-50%, -50%) scale(${pinScale})`,
                }}
                className="pointer-events-none absolute z-10 flex items-center gap-1 rounded-full border border-white/35 bg-black/72 px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-[#e2e8f0] backdrop-blur-sm"
              >
                <Compass className="h-3 w-3 text-[#f0ad42]" />
                <span>起点桌子</span>
              </div>

              {/* Exact Verified Per-Day Numbered Pins */}
              {numberedTargets.map(({ target, idx, displayNum }) => {
                const isSelected = activeIndex === idx;
                const isTool = target.kind === "tool";
                return (
                  <button
                    key={`${quest.day}-${idx}`}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      focusTarget(idx, Math.max(zoom, 2.6));
                    }}
                    style={{
                      left: `${target.x}%`,
                      top: `${target.y}%`,
                      transform: `translate(-50%, -50%) scale(${pinScale})`,
                    }}
                    className={`group absolute flex items-center justify-center transition-colors ${
                      isSelected ? "z-30" : isTool ? "z-25" : "z-20"
                    }`}
                  >
                    {(isSelected || isTool) && (
                      <span
                        className={`pointer-events-none absolute -inset-2.5 animate-ping rounded-full ${
                          isSelected ? "bg-[#38bdf8]/45" : "bg-[#ef4444]/40"
                        }`}
                      />
                    )}

                    {isTool ? (
                      <span
                        className={`relative flex items-center gap-1 rounded-full border-2 px-2.5 py-0.5 text-[11px] font-black whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.8)] ${
                          isSelected
                            ? "border-white bg-[#38bdf8] text-[#082f49]"
                            : "border-[#fef08a] bg-[#dc2626] text-white"
                        }`}
                      >
                        <span>⛏</span>
                        <span>{target.label ?? "矿镐"}</span>
                      </span>
                    ) : (
                      <span
                        className={`relative flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-black shadow-[0_4px_14px_rgba(0,0,0,0.85)] transition ${
                          isSelected
                            ? "scale-115 border-white bg-[#38bdf8] text-[#082f49]"
                            : "border-[#fffbeb] bg-[#f59e0b] text-[#111827] group-hover:scale-110 group-hover:bg-[#fbbf24]"
                        }`}
                      >
                        {displayNum}
                      </span>
                    )}

                    {isSelected && (
                      <span className="pointer-events-none absolute top-full mt-1.5 rounded-full border border-white/25 bg-[#08101c]/92 px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap text-[#e0f2fe] shadow-lg">
                        {getTargetTitle(target, displayNum)} · {target.x.toFixed(0)}%, {target.y.toFixed(0)}%
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Quiet Corner Zoom/Pan Hint (Desktop only so mobile pins stay unobstructed) */}
            <div className="pointer-events-none absolute bottom-3 left-3 hidden rounded-full border border-white/12 bg-black/70 px-3 py-1 text-[11px] text-[#cbd5e1] backdrop-blur-md sm:block">
              滚轮缩放 ({Math.round(zoom * 100)}%) · 拖拽平移 · 点击编号自动放大居中
            </div>
          </div>

          {/* Right Coordinate Navigator Sidebar */}
          <aside className="flex max-h-[34vh] w-full shrink-0 flex-col border-t border-white/10 bg-[#0e1522] md:max-h-none md:w-[300px] md:border-t-0 md:border-l">
            <div className="border-b border-white/10 p-4">
              <div className="flex items-center gap-3">
                {quest.rewardImage && (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#f0ad42]/35 bg-[#171c28] p-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={quest.rewardImage}
                      alt={quest.reward}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-[#f7cb75]">
                    {quest.dateLabel} · 第 {quest.day} 日
                  </div>
                  <div className="truncate font-serif text-lg font-black text-white">
                    {quest.reward}
                  </div>
                </div>
              </div>
              <p className="mt-2.5 text-xs leading-5 text-[#9eb0c7]">{quest.note}</p>

              {/* Stepper controls */}
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => stepTarget(-1)}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full border border-white/12 bg-white/[0.04] text-xs font-semibold text-[#e2e8f0] hover:border-[#f0ad42]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>上一个</span>
                </button>
                <span className="min-w-[54px] text-center text-xs font-bold text-[#f7cb75]">
                  {activeIndex === null ? `共 ${targets.length} 处` : `${activeIndex + 1} / ${targets.length}`}
                </span>
                <button
                  type="button"
                  onClick={() => stepTarget(1)}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full bg-[#f0ad42] text-xs font-bold text-[#110d08] hover:brightness-110"
                >
                  <span>下一个</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Clickable Numbered Coordinate List */}
            <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
              {numberedTargets.map(({ target, idx, displayNum }) => {
                const isSelected = activeIndex === idx;
                const isTool = target.kind === "tool";
                return (
                  <button
                    key={`${quest.day}-list-${idx}`}
                    type="button"
                    onClick={() => focusTarget(idx, Math.max(zoom, 2.6))}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition ${
                      isSelected
                        ? "border-[#38bdf8] bg-[#38bdf8]/16 text-white"
                        : isTool
                          ? "border-[#ef4444]/45 bg-[#ef4444]/12 text-[#fecaca] hover:border-[#ef4444]"
                          : "border-white/8 bg-white/[0.03] text-[#d5deeb] hover:border-[#f0ad42]/60 hover:bg-white/[0.06]"
                    }`}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <span
                        className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-black ${
                          isSelected
                            ? "bg-[#38bdf8] text-[#082f49]"
                            : isTool
                              ? "bg-[#dc2626] text-white"
                              : "bg-[#f59e0b] text-[#111827]"
                        }`}
                      >
                        {isTool ? "⛏" : displayNum}
                      </span>
                      <span>
                        {isTool ? target.label ?? "先拿矿镐" : target.label ?? getBiomeLabel(target.x, target.y)}
                      </span>
                    </span>

                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#8fa2bc]">
                      <span>
                        {target.x.toFixed(0)}%, {target.y.toFixed(0)}%
                      </span>
                      <Crosshair className="h-3 w-3 opacity-70" />
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 border-t border-white/10 p-3">
              <a
                href={EVENT_CONFIG.officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#c93b2b] px-3 text-xs font-bold whitespace-nowrap text-white transition hover:brightness-110"
              >
                <span>前往官方页</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <a
                href={EVENT_CONFIG.transactionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="打开科雷官方领奖记录核对皮肤"
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-full border border-white/15 bg-white/[0.05] px-3.5 text-xs font-semibold whitespace-nowrap text-[#e2e8f0] transition hover:border-[#f0ad42] hover:text-white"
              >
                <span>领奖记录</span>
                <ExternalLink className="h-3 w-3 opacity-75" />
              </a>
            </div>
          </aside>
        </div>
      </motion.div>
    </motion.div>
  );
}
