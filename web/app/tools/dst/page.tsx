"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Lock,
  Moon,
  RotateCcw,
  Server,
  Sparkles,
  Sun,
  Sunset,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { deployDstServer } from "./_lib/deploy";
import { DST_SURVIVOR_CATALOG } from "./_lib/cast";
import { DST_EVENT_TIMELINE, DstEventNode } from "./_lib/events";
import { dstAudio } from "./_lib/dstAudio";
import { OrigamiPuppet3D, TimeOfDay } from "./_components/OrigamiPuppet3D";

// Curved brass astrolabe geometry centered below the bottom viewport edge
const W = 900;
const H = 164;
const CX = 450;
const CY = 568;
const R_OUTER = 544;
const R_TRACK = 508;
const R_INNER = 468;

function polar(cx: number, cy: number, r: number, degFromTop: number) {
  const rad = ((degFromTop - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const s = polar(cx, cy, r, startDeg);
  const e = polar(cx, cy, r, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${s.x.toFixed(1)} ${s.y.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
}

const STEP_DEG = 16.5;
const TICK_ANGLES = Array.from({ length: 109 }, (_, i) => -108 + i * 2);

const TIME_MODES: { id: TimeOfDay; label: string; icon: typeof Sun }[] = [
  { id: "day", label: "白昼", icon: Sun },
  { id: "dusk", label: "黄昏", icon: Sunset },
  { id: "night", label: "黑夜", icon: Moon },
  { id: "fullmoon", label: "满月", icon: Sparkles },
];

function relativeOffset(idx: number, activeIdx: number, len: number): number {
  let diff = idx - activeIdx;
  if (diff > len / 2) diff -= len;
  if (diff <= -len / 2) diff += len;
  return diff;
}

/** Map real-world month to the matching DST festival season index in DST_EVENT_TIMELINE */
function getRealSeasonIndex(now: Date): number {
  const month = now.getMonth() + 1; // 1..12
  if (month === 12) return 0; // 冬日寻宝盛宴 (12月)
  if (month >= 9 && month <= 11) return 1; // 万圣之夜庆典 (秋 9-11月)
  if (month >= 5 && month <= 8) return 2; // 仲夏鸦年华 (夏 5-8月)
  return 3; // 农历新年 · 岁末庆典 (春/年初 1-4月)
}

/** Map real-world local clock & synodic lunar phase to Day / Dusk / Night / Full-Moon */
function getRealTimeOfDay(now: Date): TimeOfDay {
  const hour = now.getHours() + now.getMinutes() / 60;
  if (hour >= 6 && hour < 17) return "day";
  if (hour >= 17 && hour < 19.5) return "dusk";

  // Check real astronomical synodic lunar phase (~29.53058867 days from known New Moon 2000-01-06 18:14 UTC)
  const synodicDays = 29.53058867;
  const knownNewMoonMs = Date.UTC(2000, 0, 6, 18, 14, 0);
  const daysSince = (now.getTime() - knownNewMoonMs) / 86400000;
  const lunarAge = ((daysSince % synodicDays) + synodicDays) % synodicDays;
  if (lunarAge >= 13.6 && lunarAge <= 16.0) return "fullmoon";
  return "night";
}

const SEASON_DEFAULT_HEROES: Record<string, string[]> = {
  "finders-feast-2026": ["wilson", "willow"],
  "hallowed-nights-2026": ["maxwell", "wendy"],
  "midsummer-cawnival-2026": ["wx78", "willow"],
  "lunar-new-year-2027": ["wilson", "willow"],
};

export default function DstTimelineHubPage() {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>("day");
  const [muted, setMuted] = useState<boolean>(false);
  const [bgmActive, setBgmActive] = useState<boolean>(false);
  const [danceMode, setDanceMode] = useState<boolean>(false);
  const [castOpen, setCastOpen] = useState<boolean>(false);
  const [extraCastIds, setExtraCastIds] = useState<string[]>([]);
  const [unfoldKey, setUnfoldKey] = useState<number>(1);
  const [loreToast, setLoreToast] = useState<string | null>(null);
  const pointerTapCountRef = useRef<number>(0);
  const pointerTapTimeRef = useRef<number>(0);

  const showLoreToast = useCallback((msg: string) => {
    setLoreToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setLoreToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const handleLocalAudioPick = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      setMuted(false);
      dstAudio.setMuted(false);
      dstAudio.loadLocalAudioFile(file);
      setBgmActive(true);
      showLoreToast(`已载入饥荒原声：${file.name.replace(/\.[^.]+$/, "")}`);
      e.target.value = "";
    },
    [showLoreToast]
  );

  const ensureBgmStarted = useCallback(() => {
    if (!muted) {
      dstAudio.unlockAndStartBgm();
      if (dstAudio.hasRealBgm()) setBgmActive(true);
    }
  }, [muted]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      dstAudio.setMuted(next);
      if (!next) {
        dstAudio.unlockAndStartBgm();
        setBgmActive(dstAudio.hasRealBgm());
      } else {
        setBgmActive(false);
      }
      return next;
    });
  }, []);
  const wheelCooldownRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const manualTimeOverrideRef = useRef<boolean>(false);

  // Sync default Season & Day/Dusk/Night/Full-Moon to real local date & clock on mount (hydration-safe)
  useEffect(() => {
    const syncRealClock = (syncSeason: boolean) => {
      const now = new Date();
      if (syncSeason) setActiveIndex(getRealSeasonIndex(now));
      if (!manualTimeOverrideRef.current) {
        setTimeOfDay(getRealTimeOfDay(now));
      }
    };
    syncRealClock(true);
    const id = window.setInterval(() => syncRealClock(false), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const activeNode: DstEventNode = DST_EVENT_TIMELINE[activeIndex] ?? DST_EVENT_TIMELINE[0];

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      dstAudio.setBgmEnabled(false);
    };
  }, []);

  useEffect(() => {
    dstAudio.setBgmEnabled(true);
  }, []);

  const handleAstrolabePointerTap = useCallback(() => {
    ensureBgmStarted();
    const now = Date.now();
    if (now - pointerTapTimeRef.current > 2400) {
      pointerTapCountRef.current = 0;
    }
    pointerTapTimeRef.current = now;
    pointerTapCountRef.current += 1;
    dstAudio.paperPop();

    if (pointerTapCountRef.current >= 5) {
      pointerTapCountRef.current = 0;
      setDanceMode((prev) => {
        const next = !prev;
        showLoreToast(
          next
            ? "隐藏彩蛋解锁 · 全员 /dance 饥荒拉格泰姆狂欢！"
            : "已退出 /dance 狂欢模式，回归静谧营地"
        );
        return next;
      });
    }
  }, [ensureBgmStarted, showLoreToast]);

  const cycleTimeOfDay = useCallback(() => {
    manualTimeOverrideRef.current = true;
    setTimeOfDay((cur) => {
      const idx = TIME_MODES.findIndex((m) => m.id === cur);
      return TIME_MODES[(idx + 1) % TIME_MODES.length].id;
    });
  }, []);

  const selectIndex = useCallback((idx: number) => {
    const len = DST_EVENT_TIMELINE.length;
    setActiveIndex(((idx % len) + len) % len);
  }, []);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      const now = Date.now();
      if (now - wheelCooldownRef.current < 320) return;
      if (Math.abs(e.deltaY) < 12 && Math.abs(e.deltaX) < 12) return;
      wheelCooldownRef.current = now;
      const dir = e.deltaY + e.deltaX > 0 ? 1 : -1;
      selectIndex(activeIndex + dir);
    },
    [activeIndex, selectIndex]
  );

  const handleDeployDst = useCallback(() => {
    deployDstServer("dont-starve-together");
  }, []);

  const toggleExtraHero = useCallback(
    (id: string) => {
      ensureBgmStarted();
      setExtraCastIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    },
    [ensureBgmStarted]
  );

  const dialRotation = -activeIndex * STEP_DEG;
  const defaultHeroes = SEASON_DEFAULT_HEROES[activeNode.id] ?? [];

  return (
    <div
      onWheel={handleWheel}
      onPointerDown={ensureBgmStarted}
      className="relative flex h-[100dvh] w-full flex-col justify-between overflow-hidden bg-[#100c09] text-[#f5ecd9] select-none"
    >
      {/* Full-Viewport Interactive 3D Klei Shadow-Puppet Theater with Lore Interactions */}
      <OrigamiPuppet3D
        activeEventId={activeNode.id}
        timeOfDay={timeOfDay}
        danceMode={danceMode}
        extraCastIds={extraCastIds}
        camTarget={activeNode.camPreset}
        unfoldKey={unfoldKey}
        onLoreToast={showLoreToast}
        onCycleTimeOfDay={cycleTimeOfDay}
      />

      {/* Whisper-light edge scrim only at top & bottom borders */}
      <div
        className="pointer-events-none fixed inset-0 z-10"
        style={{
          background:
            "linear-gradient(180deg, rgba(12,9,7,0.52) 0%, transparent 16%, transparent 74%, rgba(12,9,7,0.92) 100%)",
        }}
      />

      {/* 1. ULTRA-MINIMAL TOP BAR (Title + 2 Pure Icons | Time Clock | Deploy) */}
      <header className="pointer-events-none relative z-20 mx-auto flex h-14 w-full max-w-[1360px] items-center justify-between gap-2 px-3 sm:px-5 md:px-10">
        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          <h1 className="mr-0.5 font-serif text-sm font-black tracking-wider whitespace-nowrap text-[#f8efdc] sm:mr-1 sm:text-base">
            饥荒<span className="hidden sm:inline">联机版</span>
          </h1>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*"
            onChange={handleLocalAudioPick}
            className="hidden"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!bgmActive && !muted) {
                dstAudio.unlockAndStartBgm();
                setBgmActive(true);
                showLoreToast(`正在播放《${activeNode.title}》官方原声 BGM`);
              } else {
                toggleMute();
              }
            }}
            aria-label={muted ? "开启声音" : bgmActive ? "静音" : "播放原声 BGM"}
            title={muted ? "开启声音" : bgmActive ? "静音" : "播放原声 BGM"}
            className={`relative flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-sm transition ${
              muted
                ? "border-white/15 bg-[#1a120c]/45 text-[#8c7e6a] hover:text-white"
                : bgmActive
                  ? "border-[#e6be78]/60 bg-[#2a1d12]/80 text-[#f8dfb0] shadow-[0_0_12px_rgba(230,190,120,0.28)] hover:bg-[#e6be78] hover:text-[#160f09]"
                  : "border-[#e6be78]/30 bg-[#1a120c]/60 text-[#efd29e] hover:bg-[#e6be78] hover:text-[#160f09]"
            }`}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setCastOpen((v) => !v);
            }}
            aria-label="请饥荒角色上台"
            title="请饥荒角色上台"
            className={`relative flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-sm transition ${
              castOpen || extraCastIds.length > 0
                ? "border-[#e6be78]/60 bg-[#2a1d12]/85 text-[#fff2d6]"
                : "border-[#e6be78]/30 bg-[#1a120c]/60 text-[#efd29e] hover:bg-[#e6be78] hover:text-[#160f09]"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            {extraCastIds.length > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e6a43c] px-1 text-[9px] font-black text-[#140d07]">
                {extraCastIds.length}
              </span>
            )}
          </button>
        </div>

        {/* Sculpted DST Day / Dusk / Night / Full-Moon Switcher */}
        <div
          role="group"
          aria-label="昼夜时辰切换"
          className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-[#e6be78]/25 bg-[#150f0a]/75 p-1 backdrop-blur-md"
        >
          {TIME_MODES.map((m) => {
            const Icon = m.icon;
            const active = timeOfDay === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  manualTimeOverrideRef.current = true;
                  setTimeOfDay(m.id);
                }}
                title={m.label}
                className={`flex items-center gap-1 rounded-full px-2 py-1.5 text-[11px] font-medium transition sm:px-2.5 sm:py-1 ${
                  active
                    ? m.id === "night"
                      ? "bg-[#314578] text-[#eef4ff] shadow"
                      : m.id === "fullmoon"
                        ? "bg-[#7faee8] font-bold text-[#0c1626] shadow"
                        : m.id === "dusk"
                          ? "bg-[#c95b32] text-white shadow"
                          : "bg-[#f3cf88] font-bold text-[#181009] shadow"
                    : "text-[#cbbca4] hover:text-white"
                }`}
              >
                <Icon className="h-3 w-3" />
                <span className="hidden sm:inline">{m.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleDeployDst}
          className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#e6a43c] px-3 py-1.5 text-xs font-bold whitespace-nowrap text-[#140d07] shadow-md transition hover:brightness-110 sm:px-4"
        >
          <Server className="h-3.5 w-3.5 shrink-0" />
          <span className="sm:hidden">开服</span>
          <span className="hidden sm:inline">一键开服</span>
        </button>
      </header>

      {/* Ultra-Clean 18-Survivor Cast Drawer (Zero filler text, icon controls) */}
      <AnimatePresence>
        {castOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ duration: 0.18 }}
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed inset-x-3 top-16 z-30 rounded-3xl border border-[#e6be78]/25 bg-[#16100b]/92 p-3.5 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:left-6 sm:w-[312px] md:left-10"
          >
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="font-serif text-xs font-bold tracking-wider text-[#f3dfb8]">
                角色
              </span>
              <div className="flex items-center gap-1.5">
                {extraCastIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setExtraCastIds([])}
                    className="rounded-full border border-[#e6be78]/25 px-2.5 py-0.5 text-[11px] text-[#e6a43c] transition hover:bg-[#e6a43c] hover:text-[#140d07]"
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUnfoldKey((k) => k + 1);
                    setCastOpen(false);
                  }}
                  title="重播"
                  aria-label="重播"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-[#cbb89b] transition hover:bg-white/10 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setCastOpen(false)}
                  aria-label="关闭角色栏"
                  className="flex h-6 w-6 items-center justify-center rounded-full text-[#a6957c] transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {DST_SURVIVOR_CATALOG.map((s) => {
                const isDefault = defaultHeroes.includes(s.id);
                const isExtra = extraCastIds.includes(s.id);
                const active = isDefault || isExtra;
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={isDefault}
                    onClick={() => toggleExtraHero(s.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs transition ${
                      isDefault
                        ? "cursor-default border-[#e6be78]/35 bg-[#2a1d13]/80 font-bold text-[#f6e3be]"
                        : isExtra
                          ? "border-[#e6a43c] bg-[#e6a43c]/20 font-bold text-[#fff4dc]"
                          : "border-white/10 bg-white/4 text-[#cbbba2] hover:border-[#e6be78]/45 hover:bg-white/8 hover:text-white"
                    }`}
                  >
                    {active && (
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          isDefault ? "bg-[#e6be78]" : "bg-[#e6a43c]"
                        }`}
                      />
                    )}
                    <span className="truncate">{s.name}</span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Whisper-quiet auto-fading DST Lore Subtitle (only appears during interactions) */}
      <div className="pointer-events-none fixed inset-x-0 top-16 z-20 flex justify-center px-4">
        <AnimatePresence mode="wait">
          {loreToast && (
            <motion.div
              key={loreToast}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22 }}
              className="rounded-full border border-[#e6be78]/25 bg-[#140e09]/80 px-4 py-1.5 text-xs tracking-wide text-[#f7ebd4] shadow-lg backdrop-blur-md"
            >
              {loreToast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 2A. DEDICATED MOBILE SEASON DOCK (< md: clean 4-season selector + action bar, zero SVG arc drift) */}
      <footer className="pointer-events-none relative z-20 w-full px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
        <div className="pointer-events-auto mx-auto w-full max-w-[420px] rounded-2xl border border-[#e6be78]/25 bg-[#140e0a]/92 p-3 shadow-[0_14px_36px_rgba(0,0,0,0.65)] backdrop-blur-xl">
          <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/35 p-1">
            {DST_EVENT_TIMELINE.map((ev, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => selectIndex(idx)}
                  className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] whitespace-nowrap transition ${
                    isActive
                      ? "bg-[#2c1e13] font-bold text-[#fff5df] ring-1 ring-[#f3cf88]/70"
                      : "text-[#b6a488] hover:text-white"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: ev.arcColor }}
                  />
                  <span className="font-serif">{ev.seasonTag}</span>
                  <span className="font-mono text-[10px] opacity-75">{ev.shortDate}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-3 px-0.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    activeNode.status === "live"
                      ? "animate-pulse bg-[#c93b2b]"
                      : "bg-[#e6be78]/50"
                  }`}
                />
                <span className="font-mono text-[10.5px] tracking-wide whitespace-nowrap text-[#cbb89b]">
                  {activeNode.dateRange}
                </span>
              </div>
              <div className="mt-0.5 truncate font-serif text-base font-black tracking-wide text-[#fff5e2]">
                {activeNode.title}
              </div>
            </div>

            {activeNode.href ? (
              <Link
                href={activeNode.href}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[#c93b2b] px-4 text-xs font-bold whitespace-nowrap text-white shadow-[0_6px_18px_rgba(201,59,43,0.45)] transition hover:brightness-110"
              >
                <span>进入活动</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              </Link>
            ) : (
              <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#e6be78]/20 bg-[#1a120c]/75 px-3.5 text-xs whitespace-nowrap text-[#a5947c]">
                <Lock className="h-3 w-3 shrink-0" />
                <span>筹备中</span>
              </span>
            )}
          </div>
        </div>
      </footer>

      {/* 2B. CURVED DST SEASONAL BRASS ASTROLABE WHEEL (Desktop >= md) */}
      <footer className="pointer-events-none relative z-20 mx-auto hidden w-full max-w-[940px] flex-col items-center px-3 pb-0 md:flex">
        <div className="relative h-[164px] w-full max-w-[900px]">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden"
            aria-hidden="true"
          >
            <defs>
              <clipPath id="astrolabeArcClip">
                <circle cx={CX} cy={CY} r={R_OUTER - 1} />
              </clipPath>
              <linearGradient id="brassRim" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#8c6835" stopOpacity="0.2" />
                <stop offset="28%" stopColor="#e6be78" stopOpacity="0.88" />
                <stop offset="50%" stopColor="#fff2cf" stopOpacity="1" />
                <stop offset="72%" stopColor="#e6be78" stopOpacity="0.88" />
                <stop offset="100%" stopColor="#8c6835" stopOpacity="0.2" />
              </linearGradient>
              <radialGradient id="dialFill" cx="50%" cy="100%" r="72%">
                <stop offset="0%" stopColor="#1c140d" stopOpacity="0.96" />
                <stop offset="78%" stopColor="#130d09" stopOpacity="0.92" />
                <stop offset="100%" stopColor="#0f0a07" stopOpacity="0.55" />
              </radialGradient>
            </defs>

            <circle cx={CX} cy={CY} r={R_OUTER} fill="url(#dialFill)" />

            <g clipPath="url(#astrolabeArcClip)">
              <motion.g
                animate={{ rotate: dialRotation }}
                transition={{ type: "spring", stiffness: 120, damping: 20 }}
                style={{ transformOrigin: `${CX}px ${CY}px` }}
              >
                {TICK_ANGLES.map((deg) => {
                  const isMajor = deg % 10 === 0;
                  const p1 = polar(CX, CY, R_OUTER - 3, deg);
                  const p2 = polar(CX, CY, R_OUTER - (isMajor ? 14 : 8), deg);
                  return (
                    <line
                      key={deg}
                      x1={p1.x.toFixed(1)}
                      y1={p1.y.toFixed(1)}
                      x2={p2.x.toFixed(1)}
                      y2={p2.y.toFixed(1)}
                      stroke="#e6be78"
                      strokeOpacity={isMajor ? 0.55 : 0.24}
                      strokeWidth={isMajor ? 1.4 : 0.9}
                    />
                  );
                })}
              </motion.g>
            </g>

            {DST_EVENT_TIMELINE.map((ev, idx) => {
              const offset = relativeOffset(idx, activeIndex, DST_EVENT_TIMELINE.length);
              const centerDeg = offset * STEP_DEG;
              const isActive = idx === activeIndex;
              return (
                <path
                  key={ev.id}
                  d={describeArc(CX, CY, R_OUTER - 1, centerDeg - 7.5, centerDeg + 7.5)}
                  fill="none"
                  stroke={ev.arcColor}
                  strokeWidth={isActive ? 5 : 2.5}
                  strokeOpacity={isActive ? 0.96 : 0.38}
                  strokeLinecap="round"
                />
              );
            })}

            <path
              d={describeArc(CX, CY, R_OUTER, -46, 46)}
              fill="none"
              stroke="url(#brassRim)"
              strokeWidth="1.5"
            />
            <path
              d={describeArc(CX, CY, R_INNER, -42, 42)}
              fill="none"
              stroke="#e6be78"
              strokeOpacity="0.22"
              strokeWidth="1"
            />

            <polygon
              points={`${CX},13 ${CX - 7},26 ${CX + 7},26`}
              fill={danceMode ? "#ff6b57" : "#f3cf88"}
              stroke="#1a120c"
              strokeWidth="1.2"
            />
          </svg>

          {/* Secret 5-tap hitbox on the 12 o'clock golden astrolabe pointer (/dance Easter Egg!) */}
          <button
            type="button"
            onClick={handleAstrolabePointerTap}
            aria-label="黄铜指针彩蛋触发点"
            title="连续轻点 5 下解锁彩蛋"
            className="pointer-events-auto absolute top-[6px] left-1/2 z-30 h-7 w-7 -translate-x-1/2 cursor-pointer rounded-full opacity-0"
          />

          {DST_EVENT_TIMELINE.map((ev, idx) => {
            const offset = relativeOffset(idx, activeIndex, DST_EVENT_TIMELINE.length);
            const deg = offset * STEP_DEG;
            const pos = polar(CX, CY, R_TRACK, deg);
            const leftPct = `${((pos.x / W) * 100).toFixed(2)}%`;
            const topPct = `${((pos.y / H) * 100).toFixed(2)}%`;
            const isActive = idx === activeIndex;

            return (
              <motion.button
                key={ev.id}
                type="button"
                onClick={() => selectIndex(idx)}
                animate={{
                  left: leftPct,
                  top: topPct,
                  rotate: deg * 0.42,
                  scale: isActive ? 1.06 : 0.96,
                }}
                transition={{ type: "spring", stiffness: 210, damping: 24 }}
                style={{ x: "-50%", y: "-50%" }}
                className={`pointer-events-auto absolute z-20 items-center gap-1.5 rounded-full px-3 py-1 text-xs whitespace-nowrap transition-colors sm:px-3.5 ${
                  Math.abs(offset) >= 2 ? "hidden sm:flex" : "flex"
                } ${
                  isActive
                    ? "border border-[#f3cf88]/85 bg-[#2c1e13] font-bold text-[#fff5df] shadow-[0_0_22px_rgba(230,164,60,0.38)]"
                    : "border border-[#e6be78]/20 bg-[#150f0a]/90 text-[#bda98c] hover:border-[#e6be78]/55 hover:text-[#fff2d6]"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: ev.arcColor,
                    boxShadow: isActive ? `0 0 8px ${ev.arcColor}` : "none",
                  }}
                />
                <span className="font-serif">{ev.seasonTag}</span>
                <span className="font-mono text-[10px] opacity-75">{ev.shortDate}</span>
              </motion.button>
            );
          })}

          <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-10 flex items-center justify-center px-4">
            <div className="pointer-events-auto flex items-center gap-3 sm:gap-5">
              <button
                type="button"
                onClick={() => selectIndex(activeIndex - 1)}
                aria-label="上一季活动"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#e6be78]/25 bg-[#1b130d]/90 text-[#e6be78] transition hover:border-[#f3cf88] hover:bg-[#e6be78] hover:text-[#160f09]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <motion.div
                key={activeNode.id}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22 }}
                className="flex items-center gap-3 sm:gap-4"
              >
                <div className="min-w-0 text-left">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        activeNode.status === "live"
                          ? "animate-pulse bg-[#c93b2b]"
                          : "bg-[#e6be78]/50"
                      }`}
                    />
                    <span className="font-mono text-[10.5px] tracking-wide whitespace-nowrap text-[#cbb89b] sm:text-[11px]">
                      {activeNode.dateRange}
                    </span>
                  </div>
                  <div className="font-serif text-sm font-black tracking-wide whitespace-nowrap text-[#fff5e2] sm:text-lg">
                    {activeNode.title}
                  </div>
                </div>

                {activeNode.href ? (
                  <Link
                    href={activeNode.href}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[#c93b2b] px-3.5 text-xs font-bold whitespace-nowrap text-white shadow-[0_6px_22px_rgba(201,59,43,0.45)] transition hover:brightness-110 sm:px-4"
                  >
                    <span>进入活动</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                  </Link>
                ) : (
                  <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#e6be78]/20 bg-[#1a120c]/75 px-3 text-xs whitespace-nowrap text-[#a5947c] sm:px-3.5">
                    <Lock className="h-3 w-3 shrink-0" />
                    <span>筹备中</span>
                  </span>
                )}
              </motion.div>

              <button
                type="button"
                onClick={() => selectIndex(activeIndex + 1)}
                aria-label="下一季活动"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#e6be78]/25 bg-[#1b130d]/90 text-[#e6be78] transition hover:border-[#f3cf88] hover:bg-[#e6be78] hover:text-[#160f09]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </footer>

      {/* Quiet non-official Klei fan-creation attribution */}
      <div className="pointer-events-none fixed right-3 bottom-2 z-20 hidden text-[10px] tracking-wide text-[#a89880]/55 lg:block">
        非官方玩家同人剧场 · 美术与音乐版权归 Klei Entertainment 所有
      </div>
    </div>
  );
}
