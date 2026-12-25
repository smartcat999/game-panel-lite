"use client";

import { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";

export type WebSkin = "indigo" | "emerald" | "amber" | "rose" | "slate";
export type WebAmbientEffect = "auto" | "snow" | "sakura" | "summer" | "autumn" | "off";
export type WebWallpaper = "none" | "sky" | "forest" | "custom";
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
      el.onerror = () => reject(new Error("图片读取失败，请选择有效的 PNG / JPG / WebP 文件"));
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
    if (!ctx) throw new Error("浏览器不支持图片处理");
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

interface Particle {
  x: number;
  y: number;
  depth: number;
  size: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  phase: number;
  tumble: number;
  vtumble: number;
  color: string;
  alpha: number;
}

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  rot: number;
  vrot: number;
  ribbon: boolean;
}

function drawSnowflake(ctx: CanvasRenderingContext2D, p: Particle) {
  const r = p.size;
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.45);
  grad.addColorStop(0, "rgba(186,230,253,0.62)");
  grad.addColorStop(1, "rgba(56,189,248,0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#38BDF8";
  ctx.lineWidth = Math.max(1, r * 0.17);
  ctx.lineCap = "round";
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((Math.PI / 3) * i);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    if (r > 4.6) {
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(-r * 0.28, -r * 0.8);
      ctx.moveTo(0, -r * 0.58);
      ctx.lineTo(r * 0.28, -r * 0.8);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1, r * 0.22), 0, Math.PI * 2);
  ctx.fill();
}

function drawSakuraPetal(ctx: CanvasRenderingContext2D, p: Particle) {
  const s = p.size;
  const flip = 0.35 + Math.abs(Math.cos(p.tumble)) * 0.65;
  ctx.scale(1, flip);
  const grad = ctx.createLinearGradient(0, -s, 0, s);
  grad.addColorStop(0, "#FFF1F2");
  grad.addColorStop(0.45, p.color);
  grad.addColorStop(1, "#E11D48");
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.moveTo(0, s * 0.85);
  ctx.bezierCurveTo(-s * 0.95, s * 0.35, -s * 0.85, -s * 0.75, -s * 0.22, -s * 0.9);
  ctx.lineTo(0, -s * 0.55);
  ctx.lineTo(s * 0.22, -s * 0.9);
  ctx.bezierCurveTo(s * 0.85, -s * 0.75, s * 0.95, s * 0.35, 0, s * 0.85);
  ctx.closePath();
  ctx.fill();
}

function drawMapleLeaf(ctx: CanvasRenderingContext2D, p: Particle) {
  const s = p.size * 1.12;
  const flip = 0.4 + Math.abs(Math.cos(p.tumble)) * 0.6;
  ctx.scale(1, flip);
  ctx.fillStyle = p.color;
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.22, -s * 0.42);
  ctx.lineTo(s * 0.85, -s * 0.52);
  ctx.lineTo(s * 0.46, -s * 0.05);
  ctx.lineTo(s * 0.78, s * 0.36);
  ctx.lineTo(s * 0.18, s * 0.28);
  ctx.lineTo(0, s * 0.85);
  ctx.lineTo(-s * 0.18, s * 0.28);
  ctx.lineTo(-s * 0.78, s * 0.36);
  ctx.lineTo(-s * 0.46, -s * 0.05);
  ctx.lineTo(-s * 0.85, -s * 0.52);
  ctx.lineTo(-s * 0.22, -s * 0.42);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.75);
  ctx.lineTo(0, -s * 0.72);
  ctx.stroke();
}

function drawFirefly(ctx: CanvasRenderingContext2D, p: Particle, t: number) {
  const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.0034 + p.phase));
  const r = p.size * (1.75 + pulse * 1.35);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  grad.addColorStop(0, `rgba(245, 158, 11, ${0.82 * pulse})`);
  grad.addColorStop(0.42, `rgba(250, 204, 21, ${0.38 * pulse})`);
  grad.addColorStop(1, "rgba(250, 204, 21, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
}

function WebAmbientCanvas({ mode }: { mode: WebAmbientEffect }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeEffect = resolveWebAmbientEffect(mode);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = reduceQuery.matches;
    const onReduceChange = (e: MediaQueryListEvent) => {
      reduced = e.matches;
      seed();
      startLoop();
    };
    reduceQuery.addEventListener("change", onReduceChange);

    let rafId = 0;
    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let particles: Particle[] = [];
    const bursts: ConfettiPiece[] = [];
    const mouse = { x: -9999, y: -9999, vx: 0, lastX: -9999 };

    const resize = () => {
      vw = Math.max(1, window.innerWidth);
      vh = Math.max(1, window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(vw * dpr);
      canvas.height = Math.floor(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const seed = () => {
      particles = [];
      if (reduced || activeEffect === "none") return;
      const count = Math.max(16, Math.min(24, Math.round(vw / 68)));
      for (let i = 0; i < count; i++) {
        const depth = 0.45 + Math.random() * 0.8;
        const baseSize = activeEffect === "snow" ? 5.2 : activeEffect === "summer" ? 4.4 : 7.0;
        particles.push({
          x: Math.random() * vw,
          y: Math.random() * vh,
          depth,
          size: baseSize * depth,
          vx: (Math.random() - 0.35) * 0.55 * depth,
          vy: activeEffect === "summer" ? (Math.random() - 0.5) * 0.4 : (0.45 + Math.random() * 0.72) * depth,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.032,
          phase: Math.random() * Math.PI * 2,
          tumble: Math.random() * Math.PI * 2,
          vtumble: 0.018 + Math.random() * 0.026,
          color:
            activeEffect === "autumn"
              ? AUTUMN_COLORS[i % AUTUMN_COLORS.length]
              : SAKURA_COLORS[i % SAKURA_COLORS.length],
          alpha: (0.42 + Math.random() * 0.32) * Math.min(1, depth + 0.15),
        });
      }
    };

    const spawnBurst = (count: number) => {
      if (reduced) return;
      const cx = vw * 0.5;
      const cy = vh * 0.24;
      for (let i = 0; i < count; i++) {
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
        const spd = 3.2 + Math.random() * 5.8;
        bursts.push({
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
        });
      }
      if (!rafId) startLoop();
    };

    const onConfetti = (ev: Event) => {
      const detail = (ev as CustomEvent<{ count?: number }>).detail;
      spawnBurst(detail?.count ?? 56);
    };

    const onPointerMove = (ev: PointerEvent) => {
      mouse.vx = mouse.lastX > -999 ? (ev.clientX - mouse.lastX) * 0.4 : 0;
      mouse.lastX = ev.clientX;
      mouse.x = ev.clientX;
      mouse.y = ev.clientY;
    };

    const onPointerLeave = () => {
      mouse.x = -9999;
      mouse.y = -9999;
      mouse.lastX = -9999;
    };

    const tick = (t: number) => {
      if (document.hidden || (particles.length === 0 && bursts.length === 0)) {
        ctx.clearRect(0, 0, vw, vh);
        rafId = 0;
        return;
      }
      ctx.clearRect(0, 0, vw, vh);
      mouse.vx *= 0.9;

      for (const p of particles) {
        const dx = p.x - mouse.x;
        const dy = p.y - mouse.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 105 && dist > 1) {
          const force = (1 - dist / 105) * 0.85;
          p.x += (dx / dist) * force + mouse.vx * 0.06;
          p.y += (dy / dist) * force * 0.45;
        }

        if (activeEffect === "summer") {
          p.x += Math.cos(t * 0.001 + p.phase) * 0.42 + p.vx;
          p.y += Math.sin(t * 0.0013 + p.phase) * 0.34 + p.vy;
          if (p.y < -12) p.y = vh + 12;
          if (p.y > vh + 12) p.y = -12;
        } else {
          p.x += p.vx + Math.sin(t * 0.0013 + p.phase) * 0.48 * p.depth;
          p.y += p.vy;
          p.rot += p.vrot;
          p.tumble += p.vtumble;
          if (p.y > vh + 20) {
            p.y = -18;
            p.x = Math.random() * vw;
          }
        }
        if (p.x > vw + 20) p.x = -16;
        if (p.x < -20) p.x = vw + 16;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = p.alpha;
        if (activeEffect === "snow") drawSnowflake(ctx, p);
        else if (activeEffect === "sakura") drawSakuraPetal(ctx, p);
        else if (activeEffect === "autumn") drawMapleLeaf(ctx, p);
        else if (activeEffect === "summer") drawFirefly(ctx, p, t);
        ctx.restore();
      }

      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i];
        b.x += b.vx;
        b.y += b.vy;
        b.vy += 0.16;
        b.vx *= 0.985;
        b.life -= 0.015;
        b.rot += b.vrot;
        if (b.life <= 0) {
          bursts.splice(i, 1);
          continue;
        }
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

      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId || document.hidden) return;
      if (particles.length === 0 && bursts.length === 0) return;
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (!document.hidden) startLoop();
    };

    resize();
    seed();
    startLoop();

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener(CONFETTI_EVENT, onConfetti);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener(CONFETTI_EVENT, onConfetti);
      document.removeEventListener("visibilitychange", onVisibility);
      reduceQuery.removeEventListener("change", onReduceChange);
    };
  }, [activeEffect]);

  return (
    <>
      {activeEffect !== "none" && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-[35] h-20 transition-opacity duration-500"
          style={{ background: TOP_AURA_BG[activeEffect] }}
        />
      )}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[60] h-full w-full"
      />
    </>
  );
}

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
      if (savedWp === "none" || savedWp === "sky" || savedWp === "forest" || savedWp === "custom") {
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
