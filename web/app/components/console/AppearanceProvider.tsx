"use client";

import { createContext, memo, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { trWeb } from "@/app/lib/i18n";

export type WebSkin = "indigo" | "emerald" | "amber" | "rose" | "slate";
export type WebAmbientEffect = "auto" | "snow" | "sakura" | "summer" | "autumn" | "off";
export type WebWallpaper = "none" | "sky" | "forest" | "newyear" | "custom";
export type WebWallpaperIntensity = "vivid" | "balanced" | "subtle";
type ResolvedEffect = "none" | "snow" | "sakura" | "summer" | "autumn";

export const WEB_SKIN_OPTIONS: ReadonlyArray<{ key: WebSkin; label: string; swatch: string }> = [
  { key: "indigo", label: "靛蓝", swatch: "#2B3AE8" },
  { key: "emerald", label: "森绿", swatch: "#15803D" },
  { key: "amber", label: "琥珀", swatch: "#C2410C" },
  { key: "rose", label: "绯红", swatch: "#BE123C" },
  { key: "slate", label: "石墨", swatch: "#334155" },
];

export const WEB_EFFECT_OPTIONS: ReadonlyArray<{ key: WebAmbientEffect; label: string }> = [
  { key: "auto", label: "自动" },
  { key: "snow", label: "飘雪" },
  { key: "sakura", label: "樱花" },
  { key: "summer", label: "萤火" },
  { key: "autumn", label: "落叶" },
  { key: "off", label: "关闭" },
];

export const WEB_WALLPAPER_PRESETS: ReadonlyArray<{
  key: Exclude<WebWallpaper, "custom">;
  label: string;
  url: string;
  veilBase: string;
}> = [
  { key: "none", label: "纯色默认", url: "", veilBase: "245, 247, 253" },
  {
    key: "sky",
    label: "晴空魔导士",
    url: "/wallpapers/sky-adventurer.jpg",
    veilBase: "245, 248, 255",
  },
  {
    key: "forest",
    label: "暖林旅人",
    url: "/wallpapers/forest-explorer.jpg",
    veilBase: "252, 249, 243",
  },
  {
    key: "newyear",
    label: "新年暖灯",
    url: "/wallpapers/newyear-lantern.jpg",
    veilBase: "252, 249, 242",
  },
];

export const WEB_WALLPAPER_INTENSITY_OPTIONS: ReadonlyArray<{
  key: WebWallpaperIntensity;
  label: string;
}> = [
  { key: "vivid", label: "通透" },
  { key: "balanced", label: "均衡" },
  { key: "subtle", label: "柔和" },
];

const SKIN_STORAGE_KEY = "gp.web.skin";
const EFFECT_STORAGE_KEY = "gp.web.ambientEffect";
const WALLPAPER_STORAGE_KEY = "gp.web.wallpaper";
const WALLPAPER_INTENSITY_KEY = "gp.web.wallpaperIntensity";
const WALLPAPER_IDB_NAME = "gp_web_appearance";
const WALLPAPER_IDB_STORE = "wallpapers";
const WALLPAPER_IDB_KEY = "custom";
const CONFETTI_EVENT = "gp:web:confetti";
const CONFETTI_COLORS = ["#2B3AE8", "#16A34A", "#F59E0B", "#EC4899", "#06B6D4", "#8B5CF6"];
const AUTUMN_COLORS = ["#EA580C", "#D97706", "#DC2626", "#CA8A04", "#C2410C"];
const SAKURA_COLORS = ["#F472B6", "#FB7185", "#FDA4AF", "#F9A8D4"];

const TOP_AURA_BG: Record<Exclude<ResolvedEffect, "none">, string> = {
  snow: "linear-gradient(180deg, rgba(56,189,248,0.09) 0%, transparent 100%)",
  sakura: "linear-gradient(180deg, rgba(244,114,182,0.09) 0%, transparent 100%)",
  summer: "linear-gradient(180deg, rgba(234,179,8,0.08) 0%, transparent 100%)",
  autumn: "linear-gradient(180deg, rgba(234,88,12,0.08) 0%, transparent 100%)",
};

export function triggerWebConfetti(count = 56) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CONFETTI_EVENT, { detail: { count } }));
}

function isWebNewYearWindow(now = new Date()): boolean {
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return (month === 12 && day === 31) || (month === 1 && day <= 5);
}

export function resolveWebAmbientEffect(mode: WebAmbientEffect): ResolvedEffect {
  if (mode === "off") return "none";
  if (mode !== "auto") return mode;
  const month = new Date().getMonth() + 1;
  if (month === 12 || month === 1 || month === 2) return "snow";
  if (month === 3 || month === 4) return "sakura";
  if (month >= 6 && month <= 8) return "summer";
  if (month === 10 || month === 11) return "autumn";
  return "none";
}

function openWallpaperDB(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(WALLPAPER_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(WALLPAPER_IDB_STORE)) {
          db.createObjectStore(WALLPAPER_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readCustomWallpaperDataUrl(): Promise<string> {
  const db = await openWallpaperDB();
  if (!db) return "";
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(WALLPAPER_IDB_STORE, "readonly");
      const req = tx.objectStore(WALLPAPER_IDB_STORE).get(WALLPAPER_IDB_KEY);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : "");
      req.onerror = () => resolve("");
    } catch {
      resolve("");
    }
  });
}

async function saveCustomWallpaperDataUrl(dataUrl: string): Promise<void> {
  const db = await openWallpaperDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(WALLPAPER_IDB_STORE, "readwrite");
      const store = tx.objectStore(WALLPAPER_IDB_STORE);
      if (dataUrl) store.put(dataUrl, WALLPAPER_IDB_KEY);
      else store.delete(WALLPAPER_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function compressWallpaperFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(trWeb("图片读取失败，请选择有效的 PNG / JPG / WebP 文件")));
      el.src = objectUrl;
    });
    const maxDim = 1920;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(trWeb("浏览器不支持图片处理"));
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface AppearanceContextValue {
  skin: WebSkin;
  setSkin: (next: WebSkin) => void;
  ambientEffect: WebAmbientEffect;
  setAmbientEffect: (next: WebAmbientEffect) => void;
  wallpaper: WebWallpaper;
  setWallpaper: (next: WebWallpaper) => void;
  wallpaperIntensity: WebWallpaperIntensity;
  setWallpaperIntensity: (next: WebWallpaperIntensity) => void;
  customWallpaperUrl: string;
  uploadCustomWallpaper: (file: File) => Promise<void>;
  clearCustomWallpaper: () => Promise<void>;
  showWinterHat: boolean;
  triggerConfetti: (count?: number) => void;
}

const AppearanceContext = createContext<AppearanceContextValue>({
  skin: "indigo",
  setSkin: () => {},
  ambientEffect: "auto",
  setAmbientEffect: () => {},
  wallpaper: "none",
  setWallpaper: () => {},
  wallpaperIntensity: "balanced",
  setWallpaperIntensity: () => {},
  customWallpaperUrl: "",
  uploadCustomWallpaper: async () => {},
  clearCustomWallpaper: async () => {},
  showWinterHat: false,
  triggerConfetti: triggerWebConfetti,
});

export function useAppearance() {
  return useContext(AppearanceContext);
}

interface WebParticleSeed {
  id: number;
  leftPct: number;
  topPct: number;
  size: number;
  durationSec: number;
  delaySec: number;
  swaySec: number;
  swayPx: number;
  opacity: number;
  color: string;
}

function buildWebParticles(effect: Exclude<ResolvedEffect, "none">): WebParticleSeed[] {
  const count = effect === "summer" ? 14 : 18;
  const out: WebParticleSeed[] = [];
  for (let i = 0; i < count; i++) {
    const u = ((i * 37 + 13) % 97) / 97;
    const v = ((i * 53 + 29) % 89) / 89;
    const w = ((i * 19 + 7) % 43) / 43;
    const depth = 0.55 + w * 0.65;
    const baseSize = effect === "snow" ? 12 : effect === "summer" ? 13 : 14;
    const durationSec =
      effect === "summer"
        ? 5.5 + v * 4.5
        : Number(((14 + (1 - w) * 11) / (effect === "snow" ? 1 : 0.95)).toFixed(2));
    out.push({
      id: i,
      leftPct: Number((2 + u * 96).toFixed(2)),
      topPct: Number((8 + v * 82).toFixed(2)),
      size: Math.round(baseSize * depth),
      durationSec,
      delaySec: Number((-v * durationSec).toFixed(2)),
      swaySec: Number((3.8 + u * 3.2).toFixed(2)),
      swayPx: Math.round((i % 2 === 0 ? 1 : -1) * (14 + w * 20)),
      opacity: Number((0.46 + depth * 0.34).toFixed(2)),
      color:
        effect === "autumn"
          ? AUTUMN_COLORS[i % AUTUMN_COLORS.length]
          : SAKURA_COLORS[i % SAKURA_COLORS.length],
    });
  }
  return out;
}

const WEB_PARTICLE_CACHE: Record<Exclude<ResolvedEffect, "none">, WebParticleSeed[]> = {
  snow: buildWebParticles("snow"),
  sakura: buildWebParticles("sakura"),
  summer: buildWebParticles("summer"),
  autumn: buildWebParticles("autumn"),
};

function WebOnDemandConfetti({ burstId, count, onDone }: { burstId: number; count: number; onDone: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    canvas.width = vw;
    canvas.height = vh;

    const cx = vw * 0.5;
    const cy = vh * 0.24;
    const pieces = Array.from({ length: count }, (_, i) => {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
      const spd = 3.2 + Math.random() * 5.8;
      return {
        x: cx + (Math.random() - 0.5) * 36,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 4.2 + Math.random() * 4.5,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        life: 1,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 0.22,
        ribbon: i % 3 === 0,
      };
    });

    let rafId = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (rafId) cancelAnimationFrame(rafId);
      canvas.width = 0;
      canvas.height = 0;
      onDoneRef.current();
    };
    const safetyTimer = window.setTimeout(finish, 3500);
    const tick = () => {
      if (finished) return;
      ctx.clearRect(0, 0, vw, vh);
      let alive = 0;
      for (const b of pieces) {
        if (b.life <= 0) continue;
        b.x += b.vx;
        b.y += b.vy;
        b.vy += 0.16;
        b.vx *= 0.985;
        b.life -= 0.018;
        b.rot += b.vrot;
        if (b.life <= 0) continue;
        alive++;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.globalAlpha = Math.max(0, b.life);
        ctx.fillStyle = b.color;
        if (b.ribbon) {
          ctx.fillRect(-b.size * 0.8, -b.size * 0.24, b.size * 1.6, b.size * 0.48);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, b.size * 0.4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (alive > 0) {
        rafId = requestAnimationFrame(tick);
      } else {
        window.clearTimeout(safetyTimer);
        finish();
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      finished = true;
      window.clearTimeout(safetyTimer);
      if (rafId) cancelAnimationFrame(rafId);
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [burstId, count]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[65] h-full w-full"
    />
  );
}

const WebAmbientCanvas = memo(function WebAmbientCanvas({ mode }: { mode: WebAmbientEffect }) {
  const activeEffect = resolveWebAmbientEffect(mode);
  const [paused, setPaused] = useState(false);
  const [newYearActive, setNewYearActive] = useState(false);
  const [confetti, setConfetti] = useState<{ id: number; count: number } | null>(null);
  const clearConfetti = useCallback(() => setConfetti(null), []);

  useEffect(() => {
    setNewYearActive(isWebNewYearWindow());
    const syncPause = () => setPaused(document.hidden || !document.hasFocus());
    const onConfetti = (ev: Event) => {
      const detail = (ev as CustomEvent<{ count?: number }>).detail;
      setConfetti({ id: Date.now(), count: detail?.count ?? 56 });
    };
    syncPause();
    document.addEventListener("visibilitychange", syncPause);
    window.addEventListener("blur", syncPause);
    window.addEventListener("focus", syncPause);
    window.addEventListener(CONFETTI_EVENT, onConfetti);
    return () => {
      document.removeEventListener("visibilitychange", syncPause);
      window.removeEventListener("blur", syncPause);
      window.removeEventListener("focus", syncPause);
      window.removeEventListener(CONFETTI_EVENT, onConfetti);
    };
  }, []);

  const particles = activeEffect === "none" ? [] : WEB_PARTICLE_CACHE[activeEffect];
  const showNewYearSparkle = activeEffect === "snow" && newYearActive;

  return (
    <>
      {activeEffect !== "none" && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 top-0 z-[35] h-20 transition-opacity duration-500"
            style={{ background: TOP_AURA_BG[activeEffect] }}
          />
          <div
            aria-hidden="true"
            data-effect={activeEffect}
            data-paused={paused ? "true" : "false"}
            className="gp-ambient-layer"
          >
            {particles.map((p) => (
              <span
                key={p.id}
                className={
                  activeEffect === "summer"
                    ? "gp-ambient-item gp-ambient-firefly"
                    : "gp-ambient-item gp-ambient-fall"
                }
                style={{
                  left: `${p.leftPct}%`,
                  top: activeEffect === "summer" ? `${p.topPct}%` : undefined,
                  opacity: p.opacity,
                  animationDuration: `${p.durationSec}s`,
                  animationDelay: `${p.delaySec}s`,
                }}
              >
                <span
                  className="gp-ambient-sway"
                  style={{
                    animationDuration: `${p.swaySec}s`,
                    animationDelay: `${p.delaySec}s`,
                    ["--gp-sway-x" as string]: `${p.swayPx}px`,
                  }}
                >
                  {activeEffect === "snow" &&
                    (showNewYearSparkle && p.id % 5 === 0 ? (
                      <svg width={p.size} height={p.size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M12 2L14.3 9.7L22 12L14.3 14.3L12 22L9.7 14.3L2 12L9.7 9.7L12 2Z"
                          fill="#F59E0B"
                          opacity="0.82"
                        />
                        <circle cx="12" cy="12" r="2.1" fill="#FEF3C7" opacity="0.95" />
                      </svg>
                    ) : (
                      <svg width={p.size} height={p.size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle cx="12" cy="12" r="9.5" fill="currentColor" opacity="0.18" />
                        <g stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                          <line x1="12" y1="3" x2="12" y2="21" />
                          <line x1="4.2" y1="7.5" x2="19.8" y2="16.5" />
                          <line x1="19.8" y1="7.5" x2="4.2" y2="16.5" />
                        </g>
                        <circle cx="12" cy="12" r="2.2" fill="#FFFFFF" opacity="0.92" />
                      </svg>
                    ))}
                  {activeEffect === "sakura" && (
                    <svg width={p.size} height={p.size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M12 21C6.5 17 5.8 9 9.8 5.2L12 8.2L14.2 5.2C18.2 9 17.5 17 12 21Z" fill={p.color} opacity="0.9" />
                    </svg>
                  )}
                  {activeEffect === "autumn" && (
                    <svg width={p.size} height={p.size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M12 2L14 7.5L19.5 6.5L16 11L19 15L13.5 14.2L12 20.5L10.5 14.2L5 15L8 11L4.5 6.5L10 7.5L12 2Z" fill={p.color} opacity="0.88" />
                    </svg>
                  )}
                  {activeEffect === "summer" && (
                    <svg width={p.size} height={p.size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.24" />
                      <circle cx="12" cy="12" r="4.5" fill="currentColor" opacity="0.85" />
                    </svg>
                  )}
                </span>
              </span>
            ))}
          </div>
        </>
      )}
      {confetti && (
        <WebOnDemandConfetti
          burstId={confetti.id}
          count={confetti.count}
          onDone={clearConfetti}
        />
      )}
    </>
  );
});

function WebWallpaperLayer({
  wallpaper,
  intensity,
  customUrl,
}: {
  wallpaper: WebWallpaper;
  intensity: WebWallpaperIntensity;
  customUrl: string;
}) {
  const preset = WEB_WALLPAPER_PRESETS.find((p) => p.key === wallpaper);
  const src = wallpaper === "custom" ? customUrl : preset?.url || "";
  if (!src) return null;

  const veilBase = preset?.veilBase || "245, 247, 253";
  const leftA = intensity === "vivid" ? 0.42 : intensity === "subtle" ? 0.78 : 0.58;
  const midA = intensity === "vivid" ? 0.12 : intensity === "subtle" ? 0.46 : 0.24;

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#F5F7FD]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        className="h-full w-full object-cover object-right transition-opacity duration-300"
      />
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background: `linear-gradient(92deg, rgba(${veilBase},${leftA}) 0%, rgba(${veilBase},${midA}) 46%, rgba(${veilBase},0) 72%)`,
        }}
      />
    </div>
  );
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [skin, setSkinState] = useState<WebSkin>("indigo");
  const [ambientEffect, setAmbientEffectState] = useState<WebAmbientEffect>("auto");
  const [wallpaper, setWallpaperState] = useState<WebWallpaper>("none");
  const [wallpaperIntensity, setWallpaperIntensityState] = useState<WebWallpaperIntensity>("balanced");
  const [customWallpaperUrl, setCustomWallpaperUrl] = useState("");

  useEffect(() => {
    try {
      const savedSkin = window.localStorage.getItem(SKIN_STORAGE_KEY) as WebSkin | null;
      if (savedSkin && WEB_SKIN_OPTIONS.some((o) => o.key === savedSkin)) {
        setSkinState(savedSkin);
      }
      const savedEff = window.localStorage.getItem(EFFECT_STORAGE_KEY) as WebAmbientEffect | null;
      if (savedEff && WEB_EFFECT_OPTIONS.some((o) => o.key === savedEff)) {
        setAmbientEffectState(savedEff);
      }
      const savedWp = window.localStorage.getItem(WALLPAPER_STORAGE_KEY) as WebWallpaper | null;
      if (
        savedWp === "none" ||
        savedWp === "sky" ||
        savedWp === "forest" ||
        savedWp === "newyear" ||
        savedWp === "custom"
      ) {
        setWallpaperState(savedWp);
      }
      const savedInt = window.localStorage.getItem(WALLPAPER_INTENSITY_KEY) as WebWallpaperIntensity | null;
      if (savedInt === "vivid" || savedInt === "balanced" || savedInt === "subtle") {
        setWallpaperIntensityState(savedInt);
      }
    } catch {
      // ignore storage errors
    }
    void readCustomWallpaperDataUrl().then((url) => {
      if (url) setCustomWallpaperUrl(url);
    });
  }, []);

  useEffect(() => {
    if (skin === "indigo") {
      delete document.documentElement.dataset.skin;
    } else {
      document.documentElement.dataset.skin = skin;
    }
    try {
      window.localStorage.setItem(SKIN_STORAGE_KEY, skin);
    } catch {
      // ignore
    }
  }, [skin]);

  useEffect(() => {
    try {
      window.localStorage.setItem(EFFECT_STORAGE_KEY, ambientEffect);
    } catch {
      // ignore
    }
  }, [ambientEffect]);

  const hasActiveWallpaper =
    wallpaper === "sky" ||
    wallpaper === "forest" ||
    wallpaper === "newyear" ||
    (wallpaper === "custom" && Boolean(customWallpaperUrl));

  useEffect(() => {
    if (hasActiveWallpaper) {
      document.documentElement.dataset.wallpaper = "on";
      document.documentElement.dataset.wallpaperIntensity = wallpaperIntensity;
    } else {
      delete document.documentElement.dataset.wallpaper;
      delete document.documentElement.dataset.wallpaperIntensity;
    }
    try {
      window.localStorage.setItem(WALLPAPER_STORAGE_KEY, wallpaper);
      window.localStorage.setItem(WALLPAPER_INTENSITY_KEY, wallpaperIntensity);
    } catch {
      // ignore
    }
  }, [wallpaper, wallpaperIntensity, hasActiveWallpaper]);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      skin,
      setSkin: setSkinState,
      ambientEffect,
      setAmbientEffect: setAmbientEffectState,
      wallpaper,
      setWallpaper: setWallpaperState,
      wallpaperIntensity,
      setWallpaperIntensity: setWallpaperIntensityState,
      customWallpaperUrl,
      uploadCustomWallpaper: async (file: File) => {
        const dataUrl = await compressWallpaperFile(file);
        await saveCustomWallpaperDataUrl(dataUrl);
        setCustomWallpaperUrl(dataUrl);
        setWallpaperState("custom");
      },
      clearCustomWallpaper: async () => {
        await saveCustomWallpaperDataUrl("");
        setCustomWallpaperUrl("");
        setWallpaperState((prev) => (prev === "custom" ? "none" : prev));
      },
      showWinterHat: resolveWebAmbientEffect(ambientEffect) === "snow",
      triggerConfetti: triggerWebConfetti,
    }),
    [skin, ambientEffect, wallpaper, wallpaperIntensity, customWallpaperUrl],
  );

  return (
    <AppearanceContext.Provider value={value}>
      <WebWallpaperLayer
        wallpaper={wallpaper}
        intensity={wallpaperIntensity}
        customUrl={customWallpaperUrl}
      />
      {children}
      <WebAmbientCanvas mode={ambientEffect} />
    </AppearanceContext.Provider>
  );
}
