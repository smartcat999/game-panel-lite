"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { SURVIVOR_MAP } from "../_lib/cast";
import { dstAudio } from "../_lib/dstAudio";

export type TimeOfDay = "day" | "dusk" | "night" | "fullmoon";

interface OrigamiPuppet3DProps {
  activeEventId: string;
  timeOfDay: TimeOfDay;
  danceMode?: boolean;
  extraCastIds?: string[];
  camTarget: { x: number; y: number; z: number; lookX: number };
  unfoldKey: number;
  onLoreToast?: (text: string) => void;
  onCycleTimeOfDay?: () => void;
}

type SeasonKey =
  | "finders-feast-2026"
  | "hallowed-nights-2026"
  | "midsummer-cawnival-2026"
  | "lunar-new-year-2027";

interface SeasonMood {
  bg: number;
  screenColor: number;
  screenEmissive: number;
  screenEmissiveIntensity: number;
  ambientColor: number;
  spotColor: number;
  fireCore: THREE.Color;
  fireMid: THREE.Color;
  fireOuter: THREE.Color;
  fireLightColor: number;
  firePitSkin: string;
  firePitHeight: number;
  atmoMode: "snow" | "wisp" | "firefly" | "lantern";
  atmoColorA: THREE.Color;
  atmoColorB: THREE.Color;
}

const SEASON_MOODS: Record<SeasonKey, SeasonMood> = {
  "finders-feast-2026": {
    bg: 0x100c09,
    screenColor: 0xedd299,
    screenEmissive: 0x6f4318,
    screenEmissiveIntensity: 0.46,
    ambientColor: 0xf5e2c2,
    spotColor: 0xffe4b5,
    fireCore: new THREE.Color(0xfff9de),
    fireMid: new THREE.Color(0xff8e24),
    fireOuter: new THREE.Color(0xc92508),
    fireLightColor: 0xff8a2b,
    firePitSkin: "/images/tools/dst/cast/firepit-bowl-homestyle.png",
    firePitHeight: 0.68,
    atmoMode: "snow",
    atmoColorA: new THREE.Color(0xe6f4ff),
    atmoColorB: new THREE.Color(0xfff4dc),
  },
  "hallowed-nights-2026": {
    bg: 0x0e0a15,
    screenColor: 0xb99ee0,
    screenEmissive: 0x452275,
    screenEmissiveIntensity: 0.52,
    ambientColor: 0xd8c9f2,
    spotColor: 0xe3d2ff,
    fireCore: new THREE.Color(0xe8fff8),
    fireMid: new THREE.Color(0x52d6a8),
    fireOuter: new THREE.Color(0x6b32c4),
    fireLightColor: 0x69e2b8,
    firePitSkin: "/images/tools/dst/cast/firepit-bowl-gothic.png",
    firePitHeight: 0.96,
    atmoMode: "wisp",
    atmoColorA: new THREE.Color(0x9b6dff),
    atmoColorB: new THREE.Color(0x6af2d8),
  },
  "midsummer-cawnival-2026": {
    bg: 0x140d07,
    screenColor: 0xf2c879,
    screenEmissive: 0x874b12,
    screenEmissiveIntensity: 0.5,
    ambientColor: 0xffebc2,
    spotColor: 0xffe19c,
    fireCore: new THREE.Color(0xfffbe0),
    fireMid: new THREE.Color(0xffae26),
    fireOuter: new THREE.Color(0xd94414),
    fireLightColor: 0xffaa33,
    firePitSkin: "/images/tools/dst/cast/firepit-bowl-bone.png",
    firePitHeight: 0.94,
    atmoMode: "firefly",
    atmoColorA: new THREE.Color(0xffe97a),
    atmoColorB: new THREE.Color(0xffb547),
  },
  "lunar-new-year-2027": {
    bg: 0x160908,
    screenColor: 0xf2ab7e,
    screenEmissive: 0x8c2214,
    screenEmissiveIntensity: 0.52,
    ambientColor: 0xffdec4,
    spotColor: 0xffd2a1,
    fireCore: new THREE.Color(0xfff7cf),
    fireMid: new THREE.Color(0xff6b1c),
    fireOuter: new THREE.Color(0xc41414),
    fireLightColor: 0xff5a26,
    firePitSkin: "/images/tools/dst/cast/firepit-bowl-classic.png",
    firePitHeight: 0.56,
    atmoMode: "lantern",
    atmoColorA: new THREE.Color(0xffd257),
    atmoColorB: new THREE.Color(0xff4d3b),
  },
};

const SKIN_VARIANTS: Record<string, string[]> = {
  wilson: [
    "/images/tools/dst/cast/wilson-merrymaker-in-game.png",
    "/images/tools/dst/cast/wilson-original-in-game.png",
    "/images/tools/dst/cast/wilson-snowfallen-in-game.png",
  ],
  willow: [
    "/images/tools/dst/cast/willow-snowfallen-in-game.png",
    "/images/tools/dst/cast/willow-original-in-game.png",
    "/images/tools/dst/cast/willow-merrymaker-in-game.png",
  ],
  wendy: [
    "/images/tools/dst/cast/wendy-original-in-game.png",
    "/images/tools/dst/cast/wendy-snowfallen-in-game.png",
  ],
};

interface InteractiveActor {
  id: string;
  kind: "hero" | "companion" | "boss" | "tree" | "monument" | "guardian";
  pivot: THREE.Group;
  hitMesh: THREE.Mesh;
  geo: THREE.PlaneGeometry;
  baseGeoPos: Float32Array;
  heightWorld: number;
  mat: THREE.MeshStandardMaterial;
  depthMat: THREE.MeshDepthMaterial;
  frontTex: THREE.Texture;
  sideTex?: THREE.Texture;
  skinIndex: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  targetX: number;
  targetZ: number;
  unfoldDelay: number;
  sway: number;
  motion: "idle" | "hop" | "hover" | "stalk" | "ghost" | "bounce" | "bernie";
  jumpTimer: number;
  spinTimer: number;
  roarTimer: number;
  shakeTimer: number;
  zapTimer: number;
  bendX: number;
  bendVelX: number;
  bendZ: number;
  bendVelZ: number;
  showingSide: boolean;
  isExtra?: boolean;
  spawnTime?: number;
  draggable: boolean;
  stokesFire?: boolean;
  fearlessOfDark?: boolean;
}

interface TurnaroundData {
  front: THREE.CanvasTexture;
  side: THREE.CanvasTexture;
  aspect: number;
}

interface PropData {
  tex: THREE.CanvasTexture;
  aspect: number;
}

interface BurstParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
}

interface GustWave {
  originX: number;
  radius: number;
  speed: number;
  strength: number;
  hitIds: Set<string>;
}

const FLAME_VERTEX_SHADER = `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uIntensity;
  void main() {
    vUv = uv;
    vec3 pos = position;
    float tipFactor = smoothstep(0.08, 1.0, uv.y);
    float sway = sin(uTime * 7.5 + uv.y * 5.0 + pos.x * 3.0) * 0.085 * tipFactor * uIntensity;
    float sway2 = cos(uTime * 11.3 - uv.y * 7.0) * 0.04 * tipFactor;
    pos.x += sway + sway2;
    pos.y *= (0.48 + 0.56 * uIntensity);
    pos.x *= (0.72 + 0.28 * uIntensity);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FLAME_FRAGMENT_SHADER = `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uCoreColor;
  uniform vec3 uMidColor;
  uniform vec3 uOuterColor;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.04 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = vUv;
    float x = (uv.x - 0.5) * 2.0;
    float y = uv.y;

    float n1 = fbm(vec2(x * 2.4, y * 2.9 - uTime * 3.6));
    float n2 = fbm(vec2(x * 5.2 + 2.7, y * 4.8 - uTime * 5.6));
    float turb = (n1 * 0.62 + n2 * 0.38);

    float width = mix(0.96, 0.08, pow(y, 0.68));
    float tongueWave = sin(x * 4.5 + uTime * 4.2 + n1 * 4.0) * 0.14 * smoothstep(0.15, 0.85, y);
    float distortedX = abs(x + (turb - 0.5) * 0.62 * smoothstep(0.06, 0.9, y));
    float body = smoothstep(width, width * 0.12, distortedX);

    float verticalFade = smoothstep(0.0, 0.1, y) * smoothstep(1.0, 0.24 + turb * 0.48 + tongueWave, y);
    float flame = body * verticalFade * (0.68 + turb * 0.9);
    flame = clamp(flame * (0.78 + 0.34 * uIntensity), 0.0, 1.0);

    vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.1, 0.58, flame));
    float coreMask = smoothstep(0.68, 0.97, flame) * (1.0 - smoothstep(0.08, 0.52, y));
    col = mix(col, uCoreColor, clamp(coreMask * 1.15, 0.0, 0.88));

    float alpha = smoothstep(0.1, 0.5, flame);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col * (0.82 + 0.18 * uIntensity), alpha * 0.68);
  }
`;

// GLSL Nightmare Shadow Rift Portal (swirling violet-ink vortex on wooden stage floor)
const RIFT_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RIFT_FRAGMENT_SHADER = `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpen;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    float a = atan(p.y, p.x);

    float swirl = sin(a * 5.0 + r * 9.0 - uTime * 4.5) * 0.5 + 0.5;
    float swirl2 = cos(a * 3.0 - r * 7.0 - uTime * 3.1) * 0.5 + 0.5;
    float ring = smoothstep(0.96, 0.45, r) * smoothstep(0.12, 0.52, r);
    float core = smoothstep(0.54, 0.05, r);

    vec3 abyss = vec3(0.03, 0.01, 0.07);
    vec3 violet = vec3(0.46, 0.18, 0.88);
    vec3 neon = vec3(0.76, 0.46, 1.0);

    vec3 col = mix(abyss, violet, ring * (0.5 + 0.5 * swirl));
    col = mix(col, neon, ring * swirl * swirl2 * 0.72);
    float alpha = (core * 0.92 + ring * (0.45 + 0.45 * swirl)) * uOpen;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
  }
`;

// GLSL Golden Campfire Shockwave Ring (expands across wooden stage deck on stoke!)
const SHOCKWAVE_FRAGMENT_SHADER = `
  varying vec2 vUv;
  uniform float uProgress;
  uniform vec3 uColor;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    p.y *= 1.55;
    float r = length(p);
    float targetR = mix(0.05, 1.15, uProgress);
    float band = exp(-pow((r - targetR) * 16.0, 2.0));
    float innerWake = smoothstep(targetR, targetR - 0.22, r) * smoothstep(targetR - 0.25, targetR, r) * 0.45;
    float fade = (1.0 - uProgress) * smoothstep(0.0, 0.08, uProgress);
    float alpha = (band * 0.95 + innerWake) * fade;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor * 1.45, alpha);
  }
`;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

interface MusicNoteFloat {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

function createMusicNoteTexture(glyph: "♪" | "♫"): THREE.CanvasTexture {
  const size = 96;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.font = "bold 62px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#1a110a";
    ctx.strokeText(glyph, size / 2, size / 2 + 2);
    ctx.fillStyle = "#fff1c7";
    ctx.fillText(glyph, size / 2, size / 2 + 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSoftGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.28, "rgba(255,245,220,0.85)");
    g.addColorStop(0.65, "rgba(255,210,160,0.22)");
    g.addColorStop(1, "rgba(255,180,100,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createParchmentPageTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0, "rgba(182, 146, 98, 0.92)");
    g.addColorStop(0.12, "rgba(235, 211, 165, 0.88)");
    g.addColorStop(0.88, "rgba(229, 200, 148, 0.86)");
    g.addColorStop(1, "rgba(166, 126, 78, 0.94)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Subtle gothic storybook border & paper fiber lines
    ctx.strokeStyle = "rgba(88, 58, 28, 0.35)";
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 14, 480, 228);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(24, 22, 464, 212);

    ctx.strokeStyle = "rgba(110, 78, 42, 0.14)";
    for (let i = 0; i < 16; i++) {
      const y = 32 + i * 13;
      ctx.beginPath();
      ctx.moveTo(36, y);
      ctx.lineTo(476, y);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCelestialDiscTexture(mode: "sun" | "moon"): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const halo = ctx.createRadialGradient(cx, cy, 36, cx, cy, 124);
    if (mode === "sun") {
      halo.addColorStop(0, "rgba(255,242,196,0.95)");
      halo.addColorStop(0.45, "rgba(248,196,98,0.55)");
      halo.addColorStop(1, "rgba(248,170,70,0)");
    } else {
      halo.addColorStop(0, "rgba(235,246,255,0.95)");
      halo.addColorStop(0.48, "rgba(154,204,255,0.45)");
      halo.addColorStop(1, "rgba(110,165,245,0)");
    }
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);

    ctx.beginPath();
    ctx.arc(cx, cy, 58, 0, Math.PI * 2);
    ctx.fillStyle = mode === "sun" ? "#fff1c7" : "#eef6ff";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = mode === "sun" ? "#e5a943" : "#a8cceb";
    ctx.stroke();

    if (mode === "moon") {
      ctx.fillStyle = "rgba(148, 178, 212, 0.35)";
      [
        [-18, -14, 14],
        [18, 12, 17],
        [-12, 22, 9],
        [14, -22, 8],
      ].forEach(([ox, oy, r]) => {
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    } else {
      ctx.strokeStyle = "rgba(230, 168, 66, 0.55)";
      ctx.lineWidth = 3;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 66, cy + Math.sin(a) * 66);
        ctx.lineTo(cx + Math.cos(a) * 82, cy + Math.sin(a) * 82);
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function renderDieCutTexture(
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  addPaperRim = true
): THREE.CanvasTexture {
  const outH = 512;
  const pad = 22;
  const drawH = outH - pad * 2;
  const aspect = sw / Math.max(1, sh);
  const drawW = Math.round(drawH * aspect);
  const outW = Math.max(256, drawW + pad * 2);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const dx = Math.round((outW - drawW) / 2);
    const dy = outH - drawH - 6;

    if (addPaperRim) {
      const mask = document.createElement("canvas");
      mask.width = outW;
      mask.height = outH;
      const mctx = mask.getContext("2d");
      if (mctx) {
        mctx.drawImage(img, sx, sy, sw, sh, dx, dy, drawW, drawH);
        mctx.globalCompositeOperation = "source-in";
        mctx.fillStyle = "#f4e6ca";
        mctx.fillRect(0, 0, outW, outH);
      }
      const rim = 5;
      [
        [-rim, 0],
        [rim, 0],
        [0, -rim],
        [0, rim],
      ].forEach(([ox, oy]) => {
        ctx.drawImage(mask, ox, oy);
      });
    }

    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, drawW, drawH);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

async function loadTurnaroundSheet(src: string): Promise<TurnaroundData> {
  const img = await loadImage(src);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const probe = document.createElement("canvas");
  probe.width = w;
  probe.height = h;
  const pctx = probe.getContext("2d");
  if (!pctx) {
    const fb = renderDieCutTexture(img, 0, 0, Math.floor(w / 3), h);
    return { front: fb, side: fb, aspect: w / 3 / h };
  }

  pctx.drawImage(img, 0, 0);
  const data = pctx.getImageData(0, 0, w, h).data;
  const islands: [number, number][] = [];
  let inIsland = false;
  let startX = 0;
  for (let x = 0; x < w; x++) {
    let opaque = false;
    for (let y = 0; y < h; y += 2) {
      if (data[(y * w + x) * 4 + 3] > 28) {
        opaque = true;
        break;
      }
    }
    if (opaque && !inIsland) {
      inIsland = true;
      startX = x;
    } else if (!opaque && inIsland) {
      if (x - startX > 35) islands.push([startX, x - 1]);
      inIsland = false;
    }
  }
  if (inIsland && w - startX > 35) islands.push([startX, w - 1]);

  const crop = (range: [number, number]) => {
    const [x0, x1] = range;
    let minY = h;
    let maxY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = x0; x <= x1; x += 2) {
        if (data[(y * w + x) * 4 + 3] > 28) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxY <= minY) {
      minY = 0;
      maxY = h - 1;
    }
    const sw = x1 - x0 + 1;
    const sh = maxY - minY + 1;
    return { tex: renderDieCutTexture(img, x0, minY, sw, sh, true), aspect: sw / sh };
  };

  const f = crop(islands[0] ?? [0, Math.floor(w / 3)]);
  const s = crop(islands[1] ?? islands[0] ?? [0, Math.floor(w / 3)]);
  return { front: f.tex, side: s.tex, aspect: f.aspect };
}

async function loadSingleProp(src: string, addPaperRim = true): Promise<PropData> {
  const img = await loadImage(src);
  return {
    tex: renderDieCutTexture(img, 0, 0, img.naturalWidth, img.naturalHeight, addPaperRim),
    aspect: img.naturalWidth / Math.max(1, img.naturalHeight),
  };
}

/** Subdivided flexible cardboard cutout plane (26 vertices for zero-cost real-time bending + shadow bend!) */
function makeCardboardPlane(heightWorld: number, aspect: number, opacity = 1) {
  const mat = new THREE.MeshStandardMaterial({
    transparent: true,
    opacity,
    alphaTest: opacity < 1 ? 0.06 : 0.36,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0.03,
  });
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    alphaTest: 0.36,
  });
  const geo = new THREE.PlaneGeometry(heightWorld * aspect, heightWorld, 1, 12);
  geo.translate(0, heightWorld / 2, 0);
  const baseGeoPos = new Float32Array(geo.attributes.position.array as Float32Array);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = opacity > 0.9;
  mesh.receiveShadow = true;
  mesh.customDepthMaterial = depthMat;

  const pivot = new THREE.Group();
  pivot.add(mesh);
  return { pivot, mesh, geo, baseGeoPos, mat, depthMat };
}

function build3DFirePit(glowTex: THREE.Texture) {
  const group = new THREE.Group();
  group.position.set(0, 0.2, 0.92);

  // Official Klei In-Game Fire Pit / Fire Pit Skin cutout (front bowl framing the real GLSL flame!)
  const pitMat = new THREE.MeshStandardMaterial({
    transparent: true,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.04,
  });
  const pitDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    alphaTest: 0.35,
  });
  const pitMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.68), pitMat);
  pitMesh.position.set(0, 0.34, 0.14);
  pitMesh.castShadow = true;
  pitMesh.receiveShadow = true;
  pitMesh.customDepthMaterial = pitDepthMat;
  group.add(pitMesh);

  // Glowing ember bed inside the official fire pit bowl
  const emberMat = new THREE.MeshBasicMaterial({
    color: 0xff6a1a,
    transparent: true,
    opacity: 0.85,
  });
  const emberBed = new THREE.Mesh(new THREE.CircleGeometry(0.36, 16), emberMat);
  emberBed.rotation.x = -Math.PI / 2;
  emberBed.position.y = 0.04;
  group.add(emberBed);

  const groundHaloMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: 0xff8c2b,
    transparent: true,
    opacity: 0.46,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const groundHalo = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 2.5), groundHaloMat);
  groundHalo.rotation.x = -Math.PI / 2;
  groundHalo.position.y = 0.015;
  group.add(groundHalo);

  // Real 3D GLSL Volumetric Shader Flame rising directly out of the official Klei fire pit bowl!
  const flameUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
    uCoreColor: { value: new THREE.Color(0xfff9de) },
    uMidColor: { value: new THREE.Color(0xff8e24) },
    uOuterColor: { value: new THREE.Color(0xc92508) },
  };
  const flameMat = new THREE.ShaderMaterial({
    vertexShader: FLAME_VERTEX_SHADER,
    fragmentShader: FLAME_FRAGMENT_SHADER,
    uniforms: flameUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const flameGeo = new THREE.PlaneGeometry(1.12, 1.24, 12, 16);
  flameGeo.translate(0, 0.62, 0);

  [
    { rotY: 0, sx: 1.0, sy: 1.0, ox: 0 },
    { rotY: 0.78, sx: 0.86, sy: 0.88, ox: -0.05 },
    { rotY: -0.78, sx: 0.86, sy: 0.84, ox: 0.05 },
  ].forEach((cfg) => {
    const plane = new THREE.Mesh(flameGeo, flameMat);
    plane.position.set(cfg.ox, 0.24, 0);
    plane.rotation.y = cfg.rotY;
    plane.scale.set(cfg.sx, cfg.sy, 1);
    group.add(plane);
  });

  const hitMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.72, 12, 12),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.y = 0.55;
  hitMesh.userData = { fireHit: true };
  group.add(hitMesh);

  return { group, pitMesh, pitMat, pitDepthMat, flameUniforms, emberMat, groundHaloMat, hitMesh };
}

export function OrigamiPuppet3D({
  activeEventId,
  timeOfDay,
  danceMode = false,
  extraCastIds = [],
  camTarget,
  unfoldKey,
  onLoreToast,
  onCycleTimeOfDay,
}: OrigamiPuppet3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const camTargetRef = useRef(camTarget);
  const timeOfDayRef = useRef<TimeOfDay>(timeOfDay);
  const danceModeRef = useRef<boolean>(danceMode);
  const extraCastRef = useRef<string[]>(extraCastIds);
  const extraSyncVersionRef = useRef<number>(0);
  const toastRef = useRef(onLoreToast);
  const cycleTimeRef = useRef(onCycleTimeOfDay);
  const activeEventRef = useRef<SeasonKey>(
    (activeEventId in SEASON_MOODS ? activeEventId : "finders-feast-2026") as SeasonKey
  );
  const sceneReloadRef = useRef(0);

  useEffect(() => {
    camTargetRef.current = camTarget;
  }, [camTarget]);

  useEffect(() => {
    timeOfDayRef.current = timeOfDay;
  }, [timeOfDay]);

  useEffect(() => {
    danceModeRef.current = danceMode;
  }, [danceMode]);

  useEffect(() => {
    extraCastRef.current = extraCastIds;
    extraSyncVersionRef.current += 1;
  }, [extraCastIds]);

  useEffect(() => {
    toastRef.current = onLoreToast;
    cycleTimeRef.current = onCycleTimeOfDay;
  }, [onLoreToast, onCycleTimeOfDay]);

  useEffect(() => {
    const next = (activeEventId in SEASON_MOODS ? activeEventId : "finders-feast-2026") as SeasonKey;
    activeEventRef.current = next;
    sceneReloadRef.current += 1;
  }, [activeEventId, unfoldKey]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let disposed = false;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      return;
    }

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const initialMood = SEASON_MOODS[activeEventRef.current];
    const bgColor = new THREE.Color(initialMood.bg);
    const fog = new THREE.FogExp2(initialMood.bg, 0.026);
    scene.background = bgColor;
    scene.fog = fog;

    const getPortraitFactor = (aspect: number) =>
      THREE.MathUtils.clamp((1.05 - aspect) / 0.6, 0, 1);
    const initPortrait = getPortraitFactor(w / h);
    const camera = new THREE.PerspectiveCamera(36 + initPortrait * 14, w / h, 0.1, 60);
    camera.position.set(0, 2.0, 10.2 + initPortrait * 4.4);

    // Backlit Mulberry-Paper Screen
    const backScreenMat = new THREE.MeshStandardMaterial({
      color: initialMood.screenColor,
      emissive: initialMood.screenEmissive,
      emissiveIntensity: initialMood.screenEmissiveIntensity,
      roughness: 0.94,
    });
    const backScreen = new THREE.Mesh(new THREE.PlaneGeometry(28, 16), backScreenMat);
    backScreen.position.set(0, 8.0, -2.85);
    backScreen.receiveShadow = true;
    scene.add(backScreen);

    // Interactive Paper-Cut Sun & Full Moon in the Sky
    const sunTex = createCelestialDiscTexture("sun");
    const moonTex = createCelestialDiscTexture("moon");
    const celestialMat = new THREE.MeshBasicMaterial({
      map: sunTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const celestialMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 2.05), celestialMat);
    celestialMesh.position.set(-3.4, 4.15, -2.5);
    celestialMesh.userData = { celestialHit: true };
    scene.add(celestialMesh);

    // Wooden Theater Stage Deck (deep skirt so portrait camera never sees under the floor)
    const stageFloor = new THREE.Mesh(
      new THREE.BoxGeometry(24, 6.4, 7.6),
      new THREE.MeshStandardMaterial({ color: 0x1e140d, roughness: 0.92 })
    );
    stageFloor.position.set(0, -3.0, -0.2);
    stageFloor.receiveShadow = true;
    stageFloor.userData = { floorHit: true };
    scene.add(stageFloor);

    // Lighting
    const ambientLight = new THREE.AmbientLight(initialMood.ambientColor, 0.88);
    scene.add(ambientLight);

    const theaterSpot = new THREE.SpotLight(initialMood.spotColor, 46, 32, Math.PI / 3.0, 0.48, 1.05);
    theaterSpot.position.set(0, 4.1, 7.5);
    theaterSpot.castShadow = true;
    theaterSpot.shadow.mapSize.set(1024, 1024);
    theaterSpot.shadow.bias = -0.0005;
    theaterSpot.target.position.set(0, 1.65, -2.85);
    scene.add(theaterSpot, theaterSpot.target);

    const fireLight = new THREE.PointLight(initialMood.fireLightColor, 6.5, 13.5, 1.28);
    fireLight.position.set(0, 0.95, 1.0);
    scene.add(fireLight);

    const glowTex = createSoftGlowTexture();
    const noteTexA = createMusicNoteTexture("♪");
    const noteTexB = createMusicNoteTexture("♫");
    const notePool: MusicNoteFloat[] = [];
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.SpriteMaterial({
        map: i % 2 === 0 ? noteTexA : noteTexB,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.scale.set(0.42, 0.42, 1);
      scene.add(sprite);
      notePool.push({ sprite, mat, vx: 0, vy: 0, life: 99, maxLife: 1 });
    }
    let nextNoteIdx = 0;
    const spawnMusicNote = (x: number, y: number, z: number) => {
      const n = notePool[nextNoteIdx];
      nextNoteIdx = (nextNoteIdx + 1) % notePool.length;
      n.sprite.position.set(x + (Math.random() - 0.5) * 0.4, y, z + 0.25);
      n.sprite.visible = true;
      n.vx = (Math.random() - 0.5) * 0.45;
      n.vy = 0.85 + Math.random() * 0.45;
      n.life = 0;
      n.maxLife = 1.15 + Math.random() * 0.35;
      n.mat.opacity = 1;
    };

    // Official Klei In-Game Lantern ("提灯") as a real placeable & draggable 3D stage prop!
    // Sits cleanly beside the campfire during Dusk/Night; zero conflict with dragging characters!
    const lanternGroup = new THREE.Group();
    lanternGroup.position.set(-0.92, 0.2, 1.08);
    lanternGroup.rotation.x = -Math.PI / 2;
    lanternGroup.visible = false;
    const lanternLight = new THREE.PointLight(0xffe09a, 0, 7.6, 1.4);
    lanternLight.position.set(0, 0.52, 0.15);
    const lanternHaloMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0xffdf8e,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const lanternHalo = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 1.35), lanternHaloMat);
    lanternHalo.position.set(0, 0.42, -0.02);
    const lanternHitMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.85, 0.95),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
    );
    lanternHitMesh.position.set(0, 0.45, 0.04);
    lanternHitMesh.userData = { lanternHit: true };
    lanternGroup.add(lanternLight, lanternHalo, lanternHitMesh);
    scene.add(lanternGroup);

    let lanternSpriteMat: THREE.MeshStandardMaterial | null = null;
    let lanternBaseX = -0.92;
    let lanternBaseY = 0.2;
    const lanternBaseZ = 1.08;
    let draggingLantern = false;
    let lanternDragSwing = 0;

    // Real 3D Fire Pit + GLSL Volumetric Fire
    const firePit = build3DFirePit(glowTex);
    scene.add(firePit.group);

    // GLSL Campfire Golden Shockwave Ring (expands across wooden stage deck on stoke!)
    const shockUniforms = {
      uProgress: { value: 1.0 },
      uColor: { value: new THREE.Color(0xffb44c) },
    };
    const shockMat = new THREE.ShaderMaterial({
      vertexShader: RIFT_VERTEX_SHADER,
      fragmentShader: SHOCKWAVE_FRAGMENT_SHADER,
      uniforms: shockUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const shockMesh = new THREE.Mesh(new THREE.PlaneGeometry(14.5, 8.2), shockMat);
    shockMesh.rotation.x = -Math.PI / 2;
    shockMesh.position.set(0, 0.23, 0.92);
    shockMesh.visible = false;
    scene.add(shockMesh);

    // GLSL Nightmare Shadow Rift Portal (tears open beneath Crawling Horror at Night!)
    const riftUniforms = {
      uTime: { value: 0 },
      uOpen: { value: 0 },
    };
    const riftMat = new THREE.ShaderMaterial({
      vertexShader: RIFT_VERTEX_SHADER,
      fragmentShader: RIFT_FRAGMENT_SHADER,
      uniforms: riftUniforms,
      transparent: true,
      depthWrite: false,
    });
    const riftMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6), riftMat);
    riftMesh.rotation.x = -Math.PI / 2;
    riftMesh.position.set(-3.2, 0.22, 0.78);
    riftMesh.visible = false;
    scene.add(riftMesh);

    // 3D Codex Umbra Pop-Up Storybook Page-Turn Sheet (hinged on left spine, curls smoothly as it flips!)
    const pageW = 13.6;
    const pageH = 7.4;
    const pageGeo = new THREE.PlaneGeometry(pageW, pageH, 22, 4);
    pageGeo.translate(pageW / 2, 0, 0);
    const pageBasePos = new Float32Array(pageGeo.attributes.position.array as Float32Array);
    const pageTex = createParchmentPageTexture();
    const pageMat = new THREE.MeshStandardMaterial({
      map: pageTex,
      transparent: true,
      opacity: 0,
      roughness: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pagePivot = new THREE.Group();
    const pageMesh = new THREE.Mesh(pageGeo, pageMat);
    pagePivot.add(pageMesh);
    pagePivot.position.set(-pageW / 2, 2.8, 2.05);
    pagePivot.visible = false;
    scene.add(pagePivot);

    // Official Klei Crawling Horror emerging from the Shadow Rift
    let horrorPivot: THREE.Group | null = null;
    let horrorHitMesh: THREE.Mesh | null = null;
    let horrorMat: THREE.MeshStandardMaterial | null = null;
    let horrorSide = -1;
    let horrorX = -3.4;
    let horrorOpen = 0;
    let horrorRepelTimer = 0;

    // GPU Fire Sparks & Rising Embers
    const sparkCount = 160;
    const sparkPositions = new Float32Array(sparkCount * 3);
    const sparkColors = new Float32Array(sparkCount * 3);
    const sparkAge = new Float32Array(sparkCount);
    const sparkLife = new Float32Array(sparkCount);
    const sparkSeed = new Float32Array(sparkCount);
    const sparkSpeed = new Float32Array(sparkCount);

    const respawnSpark = (i: number, randomAge = false) => {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 0.24;
      sparkPositions[i * 3] = Math.cos(ang) * rad;
      sparkPositions[i * 3 + 1] = 0.28 + Math.random() * 0.14;
      sparkPositions[i * 3 + 2] = 0.92 + Math.sin(ang) * rad * 0.7;
      sparkLife[i] = 0.75 + Math.random() * 1.35;
      sparkAge[i] = randomAge ? Math.random() * sparkLife[i] : 0;
      sparkSeed[i] = Math.random() * Math.PI * 2;
      sparkSpeed[i] = 0.75 + Math.random() * 1.15;
    };
    for (let i = 0; i < sparkCount; i++) respawnSpark(i, true);

    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPositions, 3));
    sparkGeo.setAttribute("color", new THREE.BufferAttribute(sparkColors, 3));
    scene.add(
      new THREE.Points(
        sparkGeo,
        new THREE.PointsMaterial({
          size: 0.17,
          map: glowTex,
          vertexColors: true,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );

    // Interactive Click/Lore Burst Particle Pool
    const burstMax = 120;
    const burstPool: BurstParticle[] = [];
    const burstPos = new Float32Array(burstMax * 3);
    const burstCol = new Float32Array(burstMax * 3);
    const burstGeo = new THREE.BufferGeometry();
    burstGeo.setAttribute("position", new THREE.BufferAttribute(burstPos, 3));
    burstGeo.setAttribute("color", new THREE.BufferAttribute(burstCol, 3));
    scene.add(
      new THREE.Points(
        burstGeo,
        new THREE.PointsMaterial({
          size: 0.21,
          map: glowTex,
          vertexColors: true,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );

    const emitBurst = (
      x: number,
      y: number,
      z: number,
      color: THREE.Color,
      count = 26,
      upBias = 2.2
    ) => {
      for (let i = 0; i < count; i++) {
        if (burstPool.length >= burstMax) burstPool.shift();
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.8 + Math.random() * 2.2;
        burstPool.push({
          x: x + (Math.random() - 0.5) * 0.25,
          y: y + Math.random() * 0.3,
          z: z + (Math.random() - 0.5) * 0.2,
          vx: Math.cos(angle) * speed,
          vy: upBias * 0.6 + Math.random() * upBias,
          vz: Math.sin(angle) * speed * 0.35,
          life: 0,
          maxLife: 0.55 + Math.random() * 0.6,
          r: color.r,
          g: color.g,
          b: color.b,
        });
      }
    };

    // Seasonal Atmospheric Particles
    const atmoN = 120;
    const atmoPos = new Float32Array(atmoN * 3);
    const atmoCol = new Float32Array(atmoN * 3);
    const atmoSeed = new Float32Array(atmoN);
    for (let i = 0; i < atmoN; i++) {
      atmoPos[i * 3] = (Math.random() - 0.5) * 16;
      atmoPos[i * 3 + 1] = 0.35 + Math.random() * 5.6;
      atmoPos[i * 3 + 2] = -2.2 + Math.random() * 4.8;
      atmoSeed[i] = Math.random() * Math.PI * 2;
    }
    const atmoGeo = new THREE.BufferGeometry();
    atmoGeo.setAttribute("position", new THREE.BufferAttribute(atmoPos, 3));
    atmoGeo.setAttribute("color", new THREE.BufferAttribute(atmoCol, 3));
    scene.add(
      new THREE.Points(
        atmoGeo,
        new THREE.PointsMaterial({
          size: 0.12,
          map: glowTex,
          vertexColors: true,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );

    // Texture Caches
    const sheetCache = new Map<string, Promise<TurnaroundData>>();
    const propCache = new Map<string, Promise<PropData>>();
    const getSheet = (src: string) => {
      let p = sheetCache.get(src);
      if (!p) {
        p = loadTurnaroundSheet(src);
        sheetCache.set(src, p);
      }
      return p;
    };
    const getProp = (src: string, rim = true) => {
      const key = `${src}|${rim}`;
      let p = propCache.get(key);
      if (!p) {
        p = loadSingleProp(src, rim);
        propCache.set(key, p);
      }
      return p;
    };

    // Load Official Klei Lantern sprite onto the placeable/draggable lantern prop
    void getProp("/images/tools/dst/cast/lantern.png", true).then((prop) => {
      if (disposed) return;
      const { mesh, mat, depthMat } = makeCardboardPlane(0.86, prop.aspect);
      mat.map = prop.tex;
      mat.emissive.setHex(0xffd27a);
      mat.emissiveIntensity = 0.25;
      mat.needsUpdate = true;
      depthMat.map = prop.tex;
      depthMat.needsUpdate = true;
      mesh.userData = { lanternHit: true };
      lanternGroup.add(mesh);
      lanternSpriteMat = mat;
    });

    // Load Official Crawling Horror
    void getProp("/images/tools/dst/cast/shadow-creature.png", false).then((prop) => {
      if (disposed) return;
      const { pivot, mesh, mat, depthMat } = makeCardboardPlane(1.45, prop.aspect, 0.9);
      mat.map = prop.tex;
      mat.emissive.setHex(0x220c3d);
      mat.emissiveIntensity = 0.22;
      mat.needsUpdate = true;
      depthMat.map = prop.tex;
      depthMat.needsUpdate = true;
      mesh.userData = { horrorHit: true };
      pivot.position.set(-3.4, 0.22, 0.78);
      pivot.visible = false;
      scene.add(pivot);
      horrorPivot = pivot;
      horrorHitMesh = mesh;
      horrorMat = mat;
    });

    const castGroup = new THREE.Group();
    scene.add(castGroup);
    let actors: InteractiveActor[] = [];
    let unfoldStart = 0;
    let loadGeneration = 0;
    let fireFuel = 0.85;
    let fireBoost = 0.55;
    let camShake = 0;
    let shockwaveActive = false;
    let shockwaveProgress = 1.0;
    let lastLoreNoticeAt = 0;
    let beatPulse = 0;
    let wxOverclockTimer = 0;
    let lunarSurgeTimer = 0;
    let wasCharlieDanger = false;
    let duetNotified = false;
    let holdTimerId: number | null = null;
    let holdConsumed = false;
    const gustWaves: GustWave[] = [];

    const cancelHold = () => {
      if (holdTimerId !== null) {
        window.clearTimeout(holdTimerId);
        holdTimerId = null;
      }
    };

    const unsubBeat = dstAudio.onBeat((step, activeStems, beatEnergy) => {
      if (disposed || reducedMotion) return;
      if (beatEnergy > 0.25) {
        beatPulse = Math.max(beatPulse, beatEnergy);
      } else if (step % 4 === 0 && danceModeRef.current) {
        beatPulse = 0.85;
      }
      activeStems.forEach((id) => {
        const a = actors.find((item) => item.id === id);
        if (!a || !a.pivot.visible) return;
        if (Math.random() < 0.65) {
          spawnMusicNote(a.baseX, a.baseY + a.heightWorld * 0.88, a.baseZ);
        }
      });
      if (danceModeRef.current && step % 2 === 0) {
        const colors = [0xffd857, 0xff6b57, 0x70e4ff, 0xc38bff];
        emitBurst(
          (Math.random() - 0.5) * 6.5,
          2.2 + Math.random() * 1.4,
          0.4,
          new THREE.Color(colors[step % colors.length]),
          8,
          1.4
        );
      }
    });

    // 3D Pop-Up Storybook Page-Turn state
    const pageTurn = {
      active: false,
      elapsed: 0,
      duration: 0.78,
      foldingOld: false,
    };

    const spawnShockwave = () => {
      shockwaveActive = true;
      shockwaveProgress = 0;
      shockMesh.visible = true;
      gustWaves.push({
        originX: 0,
        radius: 0.2,
        speed: 10.5,
        strength: 0.42,
        hitIds: new Set(),
      });
    };

    const spawnGust = (originX: number, strength = 0.65) => {
      gustWaves.push({
        originX,
        radius: 0.1,
        speed: 11.5,
        strength,
        hitIds: new Set(),
      });
    };

    const notifyLore = (msg: string, minGapMs = 1200) => {
      const now = performance.now();
      if (now - lastLoreNoticeAt < minGapMs) return;
      lastLoreNoticeAt = now;
      toastRef.current?.(msg);
    };

    const clearCast = () => {
      actors.forEach((a) => {
        a.geo.dispose();
        a.mat.dispose();
        a.depthMat.dispose();
        castGroup.remove(a.pivot);
      });
      actors = [];
    };

    const applyFirePitSkin = (seasonId: SeasonKey) => {
      const m = SEASON_MOODS[seasonId];
      void getProp(m.firePitSkin, true).then((prop) => {
        if (disposed) return;
        firePit.pitMat.map = prop.tex;
        firePit.pitMat.needsUpdate = true;
        firePit.pitDepthMat.map = prop.tex;
        firePit.pitDepthMat.needsUpdate = true;
        const h = m.firePitHeight;
        const w = h * prop.aspect;
        firePit.pitMesh.geometry.dispose();
        firePit.pitMesh.geometry = new THREE.PlaneGeometry(w, h);
        firePit.pitMesh.position.set(0, h / 2 - 0.02, 0.14);
      });
    };

    const loadSeasonStage = async (seasonId: SeasonKey, currentTime: number, animateBookFlip: boolean) => {
      const gen = ++loadGeneration;
      const nextActors: InteractiveActor[] = [];
      applyFirePitSkin(seasonId);

      if (animateBookFlip && !reducedMotion && actors.length > 0) {
        pageTurn.active = true;
        pageTurn.elapsed = 0;
        pageTurn.foldingOld = true;
        pagePivot.visible = true;
        dstAudio.pageTurn();
      }

      const addTurnaroundHero = async (opts: {
        id: string;
        src: string;
        h: number;
        x: number;
        z: number;
        delay: number;
        stokesFire?: boolean;
        fearlessOfDark?: boolean;
      }) => {
        const sheet = await getSheet(opts.src);
        if (disposed || gen !== loadGeneration) return;
        const { pivot, mesh, geo, baseGeoPos, mat, depthMat } = makeCardboardPlane(opts.h, sheet.aspect);
        mat.map = sheet.front;
        mat.needsUpdate = true;
        depthMat.map = sheet.front;
        depthMat.needsUpdate = true;
        pivot.position.set(opts.x, 0.2, opts.z);
        mesh.userData = { actorId: opts.id };
        nextActors.push({
          id: opts.id,
          kind: "hero",
          pivot,
          hitMesh: mesh,
          geo,
          baseGeoPos,
          heightWorld: opts.h,
          mat,
          depthMat,
          frontTex: sheet.front,
          sideTex: sheet.side,
          skinIndex: 0,
          baseX: opts.x,
          baseY: 0.2,
          baseZ: opts.z,
          targetX: opts.x,
          targetZ: opts.z,
          unfoldDelay: opts.delay,
          sway: 0.02,
          motion: "idle",
          jumpTimer: 0,
          spinTimer: 0,
          roarTimer: 0,
          shakeTimer: 0,
          zapTimer: 0,
          bendX: 0,
          bendVelX: 0,
          bendZ: 0,
          bendVelZ: 0,
          showingSide: false,
          draggable: true,
          stokesFire: opts.stokesFire,
          fearlessOfDark: opts.fearlessOfDark,
        });
      };

      const addSingleActor = async (opts: {
        id: string;
        kind: InteractiveActor["kind"];
        src: string;
        rim: boolean;
        h: number;
        x: number;
        y?: number;
        z: number;
        delay: number;
        sway?: number;
        motion?: InteractiveActor["motion"];
        tint?: number;
        opacity?: number;
        draggable?: boolean;
      }) => {
        const prop = await getProp(opts.src, opts.rim);
        if (disposed || gen !== loadGeneration) return;
        const { pivot, mesh, geo, baseGeoPos, mat, depthMat } = makeCardboardPlane(
          opts.h,
          prop.aspect,
          opts.opacity ?? 1
        );
        mat.map = prop.tex;
        if (opts.tint !== undefined) mat.color.setHex(opts.tint);
        mat.needsUpdate = true;
        depthMat.map = prop.tex;
        depthMat.needsUpdate = true;
        const baseY = opts.y ?? 0.2;
        pivot.position.set(opts.x, baseY, opts.z);
        mesh.userData = { actorId: opts.id };
        nextActors.push({
          id: opts.id,
          kind: opts.kind,
          pivot,
          hitMesh: mesh,
          geo,
          baseGeoPos,
          heightWorld: opts.h,
          mat,
          depthMat,
          frontTex: prop.tex,
          skinIndex: 0,
          baseX: opts.x,
          baseY,
          baseZ: opts.z,
          targetX: opts.x,
          targetZ: opts.z,
          unfoldDelay: opts.delay,
          sway: opts.sway ?? 0,
          motion: opts.motion ?? "idle",
          jumpTimer: 0,
          spinTimer: 0,
          roarTimer: 0,
          shakeTimer: 0,
          zapTimer: 0,
          bendX: 0,
          bendVelX: 0,
          bendZ: 0,
          bendVelZ: 0,
          showingSide: false,
          draggable: opts.draggable ?? false,
        });
      };

      try {
        const assetPromise =
          seasonId === "finders-feast-2026"
            ? Promise.all([
                addSingleActor({
                  id: "deerclops",
                  kind: "boss",
                  src: "/images/tools/dst/cast/deerclops.png",
                  rim: false,
                  h: 4.1,
                  x: 2.35,
                  z: -1.9,
                  delay: 0.02,
                  sway: 0.012,
                  motion: "stalk",
                  tint: 0x261a12,
                }),
                addSingleActor({
                  id: "festive-tree",
                  kind: "monument",
                  src: "/images/tools/dst/cast/festive-tree.png",
                  rim: true,
                  h: 2.75,
                  x: -2.95,
                  z: -1.35,
                  delay: 0.06,
                  sway: 0.014,
                }),
                addSingleActor({
                  id: "pine-left",
                  kind: "tree",
                  src: "/images/tools/dst/cast/evergreen.png",
                  rim: true,
                  h: 3.7,
                  x: -4.9,
                  z: -1.15,
                  delay: 0.04,
                  sway: 0.016,
                }),
                addSingleActor({
                  id: "pine-right",
                  kind: "tree",
                  src: "/images/tools/dst/cast/evergreen.png",
                  rim: true,
                  h: 3.6,
                  x: 4.85,
                  z: -1.15,
                  delay: 0.08,
                  sway: 0.016,
                }),
                addTurnaroundHero({
                  id: "wilson",
                  src: SKIN_VARIANTS.wilson[0],
                  h: 2.65,
                  x: -1.65,
                  z: 0.55,
                  delay: 0.18,
                }),
                addTurnaroundHero({
                  id: "willow",
                  src: SKIN_VARIANTS.willow[0],
                  h: 2.48,
                  x: 1.9,
                  z: 0.48,
                  delay: 0.24,
                  stokesFire: true,
                }),
                addSingleActor({
                  id: "bernie",
                  kind: "guardian",
                  src: "/images/tools/dst/cast/bernie-active.png",
                  rim: true,
                  h: 1.55,
                  x: 2.85,
                  z: 0.72,
                  delay: 0.28,
                  motion: "bernie",
                  draggable: true,
                }),
                addSingleActor({
                  id: "chester",
                  kind: "companion",
                  src: "/images/tools/dst/cast/snow-chester.png",
                  rim: true,
                  h: 1.05,
                  x: 0.98,
                  z: 1.08,
                  delay: 0.32,
                  motion: "hop",
                  draggable: true,
                }),
              ])
            : seasonId === "hallowed-nights-2026"
              ? Promise.all([
                  addSingleActor({
                    id: "lumpy-left",
                    kind: "tree",
                    src: "/images/tools/dst/cast/lumpy-evergreen.png",
                    rim: true,
                    h: 3.65,
                    x: -4.65,
                    z: -1.15,
                    delay: 0.03,
                    sway: 0.02,
                  }),
                  addSingleActor({
                    id: "lumpy-right",
                    kind: "tree",
                    src: "/images/tools/dst/cast/lumpy-evergreen.png",
                    rim: true,
                    h: 3.55,
                    x: 4.65,
                    z: -1.15,
                    delay: 0.07,
                    sway: 0.02,
                  }),
                  addTurnaroundHero({
                    id: "maxwell",
                    src: "/images/tools/dst/cast/maxwell-original-in-game.png",
                    h: 2.7,
                    x: -1.75,
                    z: 0.5,
                    delay: 0.17,
                    fearlessOfDark: true,
                  }),
                  addTurnaroundHero({
                    id: "wendy",
                    src: SKIN_VARIANTS.wendy[0],
                    h: 2.45,
                    x: 1.45,
                    z: 0.52,
                    delay: 0.23,
                    fearlessOfDark: true,
                  }),
                  addSingleActor({
                    id: "abigail",
                    kind: "companion",
                    src: "/images/tools/dst/cast/abigail.png",
                    rim: false,
                    h: 2.1,
                    x: 2.65,
                    y: 0.85,
                    z: 0.35,
                    delay: 0.31,
                    motion: "ghost",
                    opacity: 0.86,
                    draggable: true,
                  }),
                ])
              : seasonId === "midsummer-cawnival-2026"
                ? Promise.all([
                    addSingleActor({
                      id: "pine-left",
                      kind: "tree",
                      src: "/images/tools/dst/cast/evergreen.png",
                      rim: true,
                      h: 3.6,
                      x: -4.8,
                      z: -1.15,
                      delay: 0.04,
                      sway: 0.016,
                    }),
                    addSingleActor({
                      id: "pine-right",
                      kind: "tree",
                      src: "/images/tools/dst/cast/evergreen.png",
                      rim: true,
                      h: 3.55,
                      x: 4.8,
                      z: -1.15,
                      delay: 0.08,
                      sway: 0.016,
                    }),
                    addTurnaroundHero({
                      id: "wx78",
                      src: "/images/tools/dst/cast/wx-78-original-in-game.png",
                      h: 2.55,
                      x: -1.85,
                      z: 0.55,
                      delay: 0.18,
                    }),
                    addTurnaroundHero({
                      id: "willow",
                      src: SKIN_VARIANTS.willow[1],
                      h: 2.48,
                      x: 1.9,
                      z: 0.5,
                      delay: 0.24,
                      stokesFire: true,
                    }),
                    addSingleActor({
                      id: "bernie",
                      kind: "guardian",
                      src: "/images/tools/dst/cast/bernie-active.png",
                      rim: true,
                      h: 1.5,
                      x: 2.85,
                      z: 0.72,
                      delay: 0.28,
                      motion: "bernie",
                      draggable: true,
                    }),
                    addSingleActor({
                      id: "glommer",
                      kind: "companion",
                      src: "/images/tools/dst/cast/glommer.png",
                      rim: true,
                      h: 1.32,
                      x: -0.75,
                      y: 1.55,
                      z: 0.85,
                      delay: 0.32,
                      motion: "hover",
                      draggable: true,
                    }),
                  ])
                : Promise.all([
                    addSingleActor({
                      id: "pigking",
                      kind: "boss",
                      src: "/images/tools/dst/cast/pig-king.png",
                      rim: true,
                      h: 3.05,
                      x: 0.0,
                      z: -1.55,
                      delay: 0.03,
                      motion: "bounce",
                    }),
                    addSingleActor({
                      id: "pine-left",
                      kind: "tree",
                      src: "/images/tools/dst/cast/evergreen.png",
                      rim: true,
                      h: 3.65,
                      x: -4.85,
                      z: -1.15,
                      delay: 0.05,
                      sway: 0.016,
                    }),
                    addSingleActor({
                      id: "pine-right",
                      kind: "tree",
                      src: "/images/tools/dst/cast/evergreen.png",
                      rim: true,
                      h: 3.55,
                      x: 4.85,
                      z: -1.15,
                      delay: 0.09,
                      sway: 0.016,
                    }),
                    addTurnaroundHero({
                      id: "wilson",
                      src: SKIN_VARIANTS.wilson[1],
                      h: 2.6,
                      x: -2.05,
                      z: 0.55,
                      delay: 0.18,
                    }),
                    addTurnaroundHero({
                      id: "willow",
                      src: SKIN_VARIANTS.willow[2],
                      h: 2.5,
                      x: 2.05,
                      z: 0.52,
                      delay: 0.24,
                      stokesFire: true,
                    }),
                    addSingleActor({
                      id: "bernie",
                      kind: "guardian",
                      src: "/images/tools/dst/cast/bernie-active.png",
                      rim: true,
                      h: 1.5,
                      x: 3.0,
                      z: 0.72,
                      delay: 0.28,
                      motion: "bernie",
                      draggable: true,
                    }),
                  ]);

        // Wait for both asset readiness AND the 3D book page to sweep past center (~300ms)
        if (animateBookFlip && !reducedMotion && actors.length > 0) {
          await Promise.all([
            assetPromise,
            new Promise((r) => window.setTimeout(r, 290)),
          ]);
        } else {
          await assetPromise;
        }

        if (disposed || gen !== loadGeneration) return;
        pageTurn.foldingOld = false;
        clearCast();
        nextActors.forEach((a) => {
          a.pivot.rotation.x = -Math.PI / 2;
          castGroup.add(a.pivot);
        });
        actors = nextActors;
        unfoldStart = (performance.now() - startMs) / 1000;
        fireFuel = Math.max(fireFuel, 0.85);
        fireBoost = 0.95;
        emitBurst(0, 0.85, 0.92, SEASON_MOODS[seasonId].fireMid, 24);
        // Re-sync any user-summoned extra cast members onto the newly loaded stage
        extraSyncVersionRef.current += 1;
      } catch {
        // ignore cancelled loads
      }
    };

    const syncExtraCast = async (desiredIds: string[], currentTime: number) => {
      // Remove extra cast members no longer selected
      const desiredSet = new Set(desiredIds);
      for (let i = actors.length - 1; i >= 0; i--) {
        const a = actors[i];
        if (a.isExtra && !desiredSet.has(a.id)) {
          a.geo.dispose();
          a.mat.dispose();
          a.depthMat.dispose();
          castGroup.remove(a.pivot);
          actors.splice(i, 1);
        }
      }

      // Add newly selected survivors not already on stage
      const existingIds = new Set(actors.map((a) => a.id));
      const slots = [-3.25, 3.35, -0.85, 0.85, -3.9, 3.95, -2.5, 2.55];
      for (let idx = 0; idx < desiredIds.length; idx++) {
        const id = desiredIds[idx];
        if (existingIds.has(id)) continue;
        const def = SURVIVOR_MAP[id];
        if (!def) continue;
        try {
          const sheet = await getSheet(def.sprite);
          if (disposed || actors.some((a) => a.id === id)) continue;
          const x = slots[idx % slots.length];
          const z = 0.32 + (idx % 3) * 0.24;
          const { pivot, mesh, geo, baseGeoPos, mat, depthMat } = makeCardboardPlane(
            def.height,
            sheet.aspect
          );
          mat.map = sheet.front;
          mat.needsUpdate = true;
          depthMat.map = sheet.front;
          depthMat.needsUpdate = true;
          pivot.position.set(x, 0.2, z);
          pivot.rotation.x = -Math.PI / 2;
          mesh.userData = { actorId: def.id };
          castGroup.add(pivot);
          actors.push({
            id: def.id,
            kind: "hero",
            pivot,
            hitMesh: mesh,
            geo,
            baseGeoPos,
            heightWorld: def.height,
            mat,
            depthMat,
            frontTex: sheet.front,
            sideTex: sheet.side,
            skinIndex: 0,
            baseX: x,
            baseY: 0.2,
            baseZ: z,
            targetX: x,
            targetZ: z,
            unfoldDelay: 0,
            sway: 0.018,
            motion: "idle",
            jumpTimer: 0,
            spinTimer: 0,
            roarTimer: 0,
            shakeTimer: 0,
            zapTimer: 0,
            bendX: 0,
            bendVelX: 0,
            bendZ: 0,
            bendVelZ: 0,
            showingSide: false,
            isExtra: true,
            spawnTime: currentTime,
            draggable: true,
            stokesFire: def.stokesFire,
            fearlessOfDark: def.fearlessOfDark,
          });
          emitBurst(x, 0.9, z + 0.2, new THREE.Color(0xffe6a3), 24, 2.0);
          dstAudio.playCharacter(def.id, timeOfDayRef.current === "night");
        } catch {
          // ignore load failure
        }
      }
    };

    // Raycasting & 1:1 Vertical-Plane Puppet Dragging (zero grazing-angle drift, zero lag!)
    const pointer = { nx: 0, ny: 0 };
    const mouseNdc = new THREE.Vector2();
    const raycaster = new THREE.Raycaster();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.5);
    const dragPoint = new THREE.Vector3();

    let draggedActor: InteractiveActor | null = null;
    let dragOffsetX = 0;
    let dragOffsetY = 0;
    let draggedLiftY = 0;
    let activePointerId: number | null = null;
    let lastHoverCheckMs = 0;
    let downX = 0;
    let downY = 0;
    let draggedDistance = 0;
    let lastClickActorId = "";
    let lastClickAt = 0;

    const getInteractiveMeshes = () => {
      const list: THREE.Object3D[] = [firePit.hitMesh, celestialMesh];
      if (lanternGroup.visible) list.push(lanternHitMesh);
      if (horrorHitMesh && horrorPivot?.visible) list.push(horrorHitMesh);
      for (const a of actors) list.push(a.hitMesh);
      return list;
    };

    const setNdc = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      pointer.ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
      mouseNdc.x = pointer.nx;
      mouseNdc.y = -pointer.ny;
    };

    const triggerActorTap = (actor: InteractiveActor) => {
      const mood = SEASON_MOODS[activeEventRef.current];
      const tod = timeOfDayRef.current;
      dstAudio.playCharacter(actor.id, tod === "night");

      const now = performance.now();
      const variants = SKIN_VARIANTS[actor.id];
      if (variants && lastClickActorId === actor.id && now - lastClickAt < 420) {
        lastClickActorId = "";
        actor.skinIndex = (actor.skinIndex + 1) % variants.length;
        actor.spinTimer = 0.65;
        actor.jumpTimer = 0.55;
        actor.bendVelZ -= 1.8;
        void getSheet(variants[actor.skinIndex]).then((sheet) => {
          if (disposed) return;
          actor.frontTex = sheet.front;
          actor.sideTex = sheet.side;
          actor.mat.map = sheet.front;
          actor.mat.needsUpdate = true;
          actor.depthMat.map = sheet.front;
          actor.depthMat.needsUpdate = true;
        });
        emitBurst(actor.baseX, actor.baseY + 1.4, actor.baseZ + 0.2, new THREE.Color(0xffe699), 30);
        notifyLore(`${actor.id === "wilson" ? "威尔逊" : actor.id === "willow" ? "薇洛" : "温蒂"}折纸翻面切换官方皮肤`, 400);
        return;
      }
      lastClickActorId = actor.id;
      lastClickAt = now;

      if (actor.kind === "tree" || actor.kind === "monument") {
        actor.shakeTimer = 0.72;
        actor.bendVelX += (Math.random() > 0.5 ? 1 : -1) * 4.5;
        dstAudio.treeShake();
        const burstColor =
          actor.id === "festive-tree"
            ? new THREE.Color(0xffd966)
            : mood.atmoMode === "wisp"
              ? new THREE.Color(0xa67dff)
              : new THREE.Color(0xe6f4ff);
        emitBurst(actor.baseX, 2.2, actor.baseZ + 0.3, burstColor, 34, 1.3);
        const wx = actors.find((a) => a.id === "wx78");
        if (wx && Math.abs(wx.baseX - actor.baseX) < 3.6) {
          wx.zapTimer = 0.85;
          wxOverclockTimer = 6.5;
          dstAudio.playCharacter("wx78");
          emitBurst(wx.baseX, 1.4, wx.baseZ + 0.2, new THREE.Color(0x63ecff), 28);
          notifyLore("树梢露水滴落 · WX-78 短路超频，电音声部 2 倍速！");
        } else {
          notifyLore(
            actor.id === "festive-tree"
              ? "摇晃节日圣诞树 · 彩灯金星簌簌落下"
              : "摇晃常青树 · 簌簌抖落一阵林间微屑"
          );
        }
        return;
      }

      if (actor.id === "deerclops") {
        actor.roarTimer = 0.82;
        camShake = 0.3;
        spawnGust(actor.baseX, 0.78);
        emitBurst(actor.baseX, 2.2, actor.baseZ + 0.5, new THREE.Color(0x9ce2ff), 42, 2.6);
        notifyLore("独眼巨鹿寒冬咆哮 · 凛冽气浪吹弯整座折纸营地！");
        return;
      }

      if (actor.id === "pigking") {
        if (tod === "night") {
          actor.shakeTimer = 0.45;
          emitBurst(actor.baseX, 1.6, actor.baseZ + 0.3, new THREE.Color(0xa9c8ff), 14, 1.1);
          notifyLore("猪王入夜呼呼大睡，等天亮再来换金块吧");
        } else {
          actor.jumpTimer = 0.75;
          actor.bendVelZ -= 2.4;
          emitBurst(actor.baseX, 2.1, actor.baseZ + 0.4, new THREE.Color(0xffd84d), 46, 3.0);
          notifyLore("猪王大笑弹起 · 叮叮当当抛出一阵金块雨！");
        }
        return;
      }

      if (actor.id === "bernie") {
        actor.jumpTimer = 0.7;
        horrorRepelTimer = 2.0;
        spawnShockwave();
        emitBurst(actor.baseX, 1.1, actor.baseZ + 0.2, new THREE.Color(0xffb45c), 32);
        notifyLore("守护伯尼勇敢挺身 · 替薇洛吸引并击退暗影！");
        return;
      }

      if (actor.id === "wx78") {
        actor.zapTimer = 0.85;
        actor.jumpTimer = 0.55;
        wxOverclockTimer = 6.5;
        emitBurst(actor.baseX, 1.45, actor.baseZ + 0.2, new THREE.Color(0x5ef2ff), 36, 2.4);
        notifyLore("WX-78 系统过载超频 · 电音声部进入 2 倍速！");
        return;
      }

      if (actor.id === "maxwell") {
        actor.spinTimer = 0.65;
        actor.jumpTimer = 0.5;
        emitBurst(actor.baseX, 1.4, actor.baseZ + 0.2, new THREE.Color(0x9c62ff), 36, 2.2);
        notifyLore("麦斯威尔翻开暗影法典 · 紫黑暗影符文涌动");
        return;
      }

      if (actor.id === "abigail") {
        actor.jumpTimer = 0.75;
        horrorRepelTimer = 1.8;
        emitBurst(actor.baseX, actor.baseY + 1.0, actor.baseZ + 0.2, new THREE.Color(0xd1f4ff), 34);
        notifyLore("阿比盖尔展开幽灵护盾 · 守护温蒂并驱散暗影");
        return;
      }

      if (actor.id === "chester") {
        actor.jumpTimer = 0.75;
        emitBurst(actor.baseX, 0.9, actor.baseZ + 0.2, new THREE.Color(0x9be4ff), 30);
        notifyLore(
          tod === "fullmoon"
            ? "满月蓝宝石共鸣 · 雪切斯特寒气四溢！"
            : "雪切斯特开心蹦跳 · 点空地可唤它跑过去"
        );
        return;
      }

      if (actor.id === "glommer") {
        actor.jumpTimer = 0.75;
        emitBurst(actor.baseX, actor.baseY + 0.8, actor.baseZ + 0.2, new THREE.Color(0xffdf78), 32);
        notifyLore("格罗姆发出治愈嗡鸣 · 周围角色恢复理智");
        return;
      }

      actor.jumpTimer = 0.65;
      actor.spinTimer = 0.65;
      actor.bendVelZ -= 1.6;
      emitBurst(actor.baseX, actor.baseY + 1.35, actor.baseZ + 0.2, mood.fireCore, 24);
      if (actor.stokesFire) {
        fireFuel = Math.min(1.35, fireFuel + 0.45);
        fireBoost = Math.min(2.2, fireBoost + 1.15);
        horrorRepelTimer = 1.6;
        spawnShockwave();
        emitBurst(0, 0.75, 0.95, mood.fireMid, 32);
        notifyLore("纵火狂薇洛靠近火光 · 篝火旺燃，热浪震散暗影！");
      } else if (actor.id === "woodie" && tod === "fullmoon") {
        notifyLore("满月降临 · 伍迪体内的月岛诅咒蠢蠢欲动！");
      } else if (SURVIVOR_MAP[actor.id]) {
        notifyLore(SURVIVOR_MAP[actor.id].loreTap);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      dstAudio.unlockAndStartBgm();
      setNdc(e);
      downX = e.clientX;
      downY = e.clientY;
      draggedDistance = 0;
      holdConsumed = false;
      cancelHold();

      raycaster.setFromCamera(mouseNdc, camera);
      const hits = raycaster.intersectObjects(getInteractiveMeshes(), false);
      if (hits.length > 0) {
        const obj = hits[0].object;
        if (obj.userData.celestialHit) {
          if (timeOfDayRef.current === "fullmoon") {
            holdTimerId = window.setTimeout(() => {
              holdConsumed = true;
              lunarSurgeTimer = 3.2;
              dstAudio.lunarSurgeChime();
              emitBurst(0, 3.4, -1.6, new THREE.Color(0xbce8ff), 48, 2.0);
              notifyLore("长按满月成功 · 月岛启迪降临，银月光辉笼罩舞台！", 300);
            }, 820);
          } else {
            cycleTimeRef.current?.();
          }
          return;
        }
        if (obj.userData.lanternHit) {
          draggingLantern = true;
          activePointerId = e.pointerId;
          try {
            renderer.domElement.setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic events
          }
          dragPlane.set(new THREE.Vector3(0, 0, 1), -lanternBaseZ);
          if (raycaster.ray.intersectPlane(dragPlane, dragPoint)) {
            dragOffsetX = lanternBaseX - dragPoint.x;
            dragOffsetY = lanternBaseY - dragPoint.y;
          } else {
            dragOffsetX = 0;
            dragOffsetY = 0;
          }
          dstAudio.paperPop();
          renderer.domElement.style.cursor = "grabbing";
          return;
        }
        if (obj.userData.horrorHit) {
          horrorRepelTimer = 2.8;
          dstAudio.banishShadow();
          emitBurst(horrorX, 0.9, 0.8, new THREE.Color(0xa66eff), 40);
          notifyLore(
            wasCharlieDanger ? "从查理手中逃出生天 · 暗影已被驱散！" : "成功拍退暗影裂隙中的爬行恐惧！",
            300
          );
          wasCharlieDanger = false;
          return;
        }
        if (obj.userData.fireHit) {
          fireFuel = Math.min(1.4, fireFuel + 0.55);
          fireBoost = Math.min(2.2, fireBoost + 1.3);
          horrorRepelTimer = 2.4;
          dstAudio.stokeFire();
          spawnShockwave();
          emitBurst(0, 0.78, 0.95, SEASON_MOODS[activeEventRef.current].fireMid, 46, 2.8);
          notifyLore(
            wasCharlieDanger
              ? "从查理手中逃出生天 · 金色热浪震碎黑夜暗影！"
              : "往篝火添入干柴 · 金色热浪冲击波震碎暗影裂隙！",
            400
          );
          wasCharlieDanger = false;

          // Hold campfire 0.85s -> Festive Multi-Color Fireworks Easter Egg!
          holdTimerId = window.setTimeout(() => {
            holdConsumed = true;
            fireBoost = 2.2;
            dstAudio.fireworksFanfare();
            spawnShockwave();
            [0xffd84d, 0xff5a4a, 0x6ef0ff, 0xc38bff].forEach((hex, idx) => {
              emitBurst((idx - 1.5) * 1.6, 2.6 + (idx % 2) * 0.6, 0.5, new THREE.Color(hex), 24, 2.6);
            });
            actors.forEach((a) => {
              if (a.kind === "hero" || a.kind === "companion" || a.kind === "guardian") {
                a.jumpTimer = 0.72;
              }
            });
            notifyLore("长按篝火蓄力成功 · 烟花绽放，全员欢呼！", 300);
          }, 820);
          return;
        }
        const actorId = obj.userData.actorId as string | undefined;
        const actor = actors.find((a) => a.id === actorId);
        if (actor) {
          if (actor.draggable) {
            draggedActor = actor;
            activePointerId = e.pointerId;
            try {
              renderer.domElement.setPointerCapture(e.pointerId);
            } catch {
              // ignore synthetic events
            }
            dragPlane.set(new THREE.Vector3(0, 0, 1), -actor.baseZ);
            if (raycaster.ray.intersectPlane(dragPlane, dragPoint)) {
              dragOffsetX = actor.baseX - dragPoint.x;
              dragOffsetY = actor.baseY - dragPoint.y;
            } else {
              dragOffsetX = 0;
              dragOffsetY = 0;
            }
            draggedLiftY = 0.12;
            dstAudio.paperPop();
            renderer.domElement.style.cursor = "grabbing";
          } else {
            triggerActorTap(actor);
          }
          return;
        }
      }

      const floorHits = raycaster.intersectObject(stageFloor, false);
      if (floorHits.length > 0) {
        const pt = floorHits[0].point;
        const clampedX = THREE.MathUtils.clamp(pt.x, -4.1, 4.1);
        const clampedZ = THREE.MathUtils.clamp(pt.z, -0.45, 1.35);
        const comp = actors.find((a) => a.kind === "companion");
        if (comp) {
          comp.targetX = clampedX;
          comp.targetZ = clampedZ;
          comp.jumpTimer = 0.5;
          dstAudio.playCharacter(comp.id, timeOfDayRef.current === "night");
          emitBurst(clampedX, 0.35, clampedZ, SEASON_MOODS[activeEventRef.current].atmoColorA, 14, 1.1);
        }
      }
    };

    const onMove = (e: PointerEvent) => {
      setNdc(e);

      if (draggingLantern) {
        draggedDistance = Math.hypot(e.clientX - downX, e.clientY - downY);
        raycaster.setFromCamera(mouseNdc, camera);
        if (raycaster.ray.intersectPlane(dragPlane, dragPoint)) {
          const nx = THREE.MathUtils.clamp(dragPoint.x + dragOffsetX, -4.5, 4.5);
          const ny = THREE.MathUtils.clamp(dragPoint.y + dragOffsetY, 0.2, 2.2);
          lanternDragSwing = THREE.MathUtils.clamp((nx - lanternBaseX) * 2.0, -0.28, 0.28);
          lanternBaseX = nx;
          lanternBaseY = ny;
          lanternGroup.position.set(lanternBaseX, lanternBaseY, lanternBaseZ);
        }
        return;
      }

      if (draggedActor) {
        draggedDistance = Math.hypot(e.clientX - downX, e.clientY - downY);
        raycaster.setFromCamera(mouseNdc, camera);
        if (raycaster.ray.intersectPlane(dragPlane, dragPoint)) {
          const nx = THREE.MathUtils.clamp(dragPoint.x + dragOffsetX, -4.4, 4.4);
          const ny = THREE.MathUtils.clamp(dragPoint.y + dragOffsetY, draggedActor.baseY, draggedActor.baseY + 1.5);
          const vx = nx - draggedActor.baseX;
          draggedActor.bendVelX = THREE.MathUtils.clamp(draggedActor.bendVelX - vx * 6.5, -5.5, 5.5);
          draggedActor.baseX = nx;
          draggedActor.targetX = nx;
          draggedLiftY = ny - draggedActor.baseY;
          draggedActor.pivot.position.set(nx, ny, draggedActor.baseZ);
        }
        return;
      }

      // Throttle hover cursor raycasting (~32ms) so high-rate Mac trackpads stay 60fps smooth
      const now = performance.now();
      if (now - lastHoverCheckMs < 32) return;
      lastHoverCheckMs = now;

      raycaster.setFromCamera(mouseNdc, camera);
      const hits = raycaster.intersectObjects(getInteractiveMeshes(), false);
      if (hits.length > 0) {
        const hitObj = hits[0].object;
        if (hitObj.userData.lanternHit) {
          renderer.domElement.style.cursor = "grab";
          return;
        }
        const actorId = hitObj.userData.actorId as string | undefined;
        const actor = actors.find((a) => a.id === actorId);
        renderer.domElement.style.cursor = actor?.draggable ? "grab" : "pointer";
      } else {
        renderer.domElement.style.cursor = "default";
      }
    };

    const onPointerUp = () => {
      const hadHold = holdTimerId !== null;
      cancelHold();
      if (activePointerId !== null) {
        try {
          renderer.domElement.releasePointerCapture(activePointerId);
        } catch {
          // ignore
        }
        activePointerId = null;
      }
      if (draggingLantern) {
        draggingLantern = false;
        lanternBaseY = 0.2;
        renderer.domElement.style.cursor = "grab";
        dstAudio.paperPop();
        emitBurst(lanternBaseX, 0.55, lanternBaseZ, new THREE.Color(0xffe89e), 16, 1.2);
        if (draggedDistance < 7) {
          notifyLore("荧光果提灯 · 按住可拖到任意角落照亮黑夜或驱散暗影");
        }
        return;
      }
      if (hadHold && !holdConsumed && !draggedActor && timeOfDayRef.current === "fullmoon") {
        // Short tap on Full Moon cycles time of day normally
        raycaster.setFromCamera(mouseNdc, camera);
        if (raycaster.intersectObject(celestialMesh, false).length > 0) {
          cycleTimeRef.current?.();
          return;
        }
      }
      if (!draggedActor) return;
      const actor = draggedActor;
      draggedActor = null;
      renderer.domElement.style.cursor = "grab";

      if (draggedDistance < 7) {
        triggerActorTap(actor);
        return;
      }

      actor.jumpTimer = 0.36;
      actor.bendVelZ -= 1.8;
      dstAudio.paperPop();
      emitBurst(actor.baseX, actor.baseY + 0.2, actor.baseZ, new THREE.Color(0xf4e6ca), 14, 1.1);

      const mood = SEASON_MOODS[activeEventRef.current];

      // Easter Egg: Snow Chester dragged directly onto the campfire -> hops away in frosty steam!
      if (actor.id === "chester" && Math.abs(actor.baseX) < 0.72) {
        const escapeX = actor.baseX >= 0 ? 1.75 : -1.75;
        actor.targetX = escapeX;
        actor.jumpTimer = 0.75;
        dstAudio.playCharacter("chester");
        emitBurst(actor.baseX, 0.85, actor.baseZ, new THREE.Color(0xdaf4ff), 34, 2.3);
        notifyLore("冰切斯特怕热！被篝火烫得噗一声弹开了", 400);
        return;
      }

      // Easter Egg: Maxwell & Wendy dragged too close -> Abigail darts between them to protect Wendy!
      if (actor.id === "maxwell" || actor.id === "wendy") {
        const maxwell = actors.find((a) => a.id === "maxwell");
        const wendy = actors.find((a) => a.id === "wendy");
        const abigail = actors.find((a) => a.id === "abigail");
        if (maxwell && wendy && abigail && Math.abs(maxwell.baseX - wendy.baseX) < 1.55) {
          abigail.targetX = (maxwell.baseX + wendy.baseX) / 2;
          abigail.targetZ = Math.max(maxwell.baseZ, wendy.baseZ) + 0.15;
          abigail.jumpTimer = 0.65;
          dstAudio.playCharacter("abigail");
          emitBurst(abigail.targetX, 1.4, 0.5, new THREE.Color(0xcff6ff), 30, 1.8);
          notifyLore("阿比盖尔警觉地飞挡在了温蒂与麦斯威尔之间！", 400);
          return;
        }
      }

      if (actor.id === "willow" && Math.abs(actor.baseX) < 1.55) {
        fireFuel = Math.min(1.4, fireFuel + 0.5);
        fireBoost = Math.min(2.2, fireBoost + 1.25);
        dstAudio.stokeFire();
        spawnShockwave();
        emitBurst(0, 0.8, 0.95, mood.fireMid, 36, 2.7);
        notifyLore("薇洛凑近篝火 · 纵火狂光环让火焰轰然蹿高！", 500);
      } else if (actor.id === "wendy") {
        const abigail = actors.find((a) => a.id === "abigail");
        if (abigail) {
          abigail.targetX = THREE.MathUtils.clamp(actor.baseX + (actor.baseX > 0 ? -1.15 : 1.15), -4.1, 4.1);
          abigail.targetZ = Math.max(-0.5, actor.baseZ - 0.15);
          dstAudio.playCharacter("abigail");
          notifyLore("阿比盖尔循着双胞胎羁绊飘回温蒂身旁护卫", 500);
        }
      } else if (
        actor.id === "wilson" &&
        timeOfDayRef.current === "night" &&
        Math.abs(actor.baseX) > 2.2
      ) {
        dstAudio.playCharacter("wilson", true);
        notifyLore("威尔逊离火光太远，黑夜暗影让他瑟瑟发抖…", 500);
      } else if (actor.id === "wx78") {
        const glommer = actors.find((a) => a.id === "glommer");
        if (glommer && Math.abs(glommer.baseX - actor.baseX) < 1.35) {
          dstAudio.playCharacter("wx78");
          notifyLore("WX-78 嫌弃地盯着身旁的有机毛球格罗姆", 500);
        }
      }
    };

    const onResize = () => {
      const nw = container.clientWidth || window.innerWidth;
      const nh = container.clientHeight || window.innerHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("resize", onResize);

    let rafId = 0;
    const startMs = performance.now();
    let prevMs = startMs;
    const lookVec = new THREE.Vector3(0, 1.2, -0.3);
    let lastReload = -1;
    let lastExtraSync = -1;
    let prevTimeOfDay: TimeOfDay = timeOfDayRef.current;
    const tmpColor = new THREE.Color();
    const targetBg = new THREE.Color();
    const targetScreen = new THREE.Color();
    const targetEmissive = new THREE.Color();
    const targetAmbient = new THREE.Color();
    const targetSpot = new THREE.Color();

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const nowMs = performance.now();
      const dt = Math.min((nowMs - prevMs) / 1000, 0.05);
      prevMs = nowMs;
      const t = (nowMs - startMs) / 1000;

      if (lastReload !== sceneReloadRef.current) {
        const isInitialSync = lastReload === -1 || t < 0.35;
        lastReload = sceneReloadRef.current;
        void loadSeasonStage(activeEventRef.current, t, !isInitialSync);
      }

      if (lastExtraSync !== extraSyncVersionRef.current && actors.length > 0) {
        lastExtraSync = extraSyncVersionRef.current;
        void syncExtraCast(extraCastRef.current, t);
      }

      const tod = timeOfDayRef.current;
      if (tod !== prevTimeOfDay) {
        prevTimeOfDay = tod;
        if (tod === "night") {
          horrorSide = Math.random() > 0.5 ? 1 : -1;
          horrorX = horrorSide * 3.55;
          horrorRepelTimer = 0;
        } else if (tod === "fullmoon") {
          horrorRepelTimer = 2.0;
        }
        if (t > 0.35) {
          dstAudio.clockChime(tod);
          if (tod === "night") {
            notifyLore("黑夜降临 · 拖动地面提灯驱散暗影，或点篝火添柴！", 300);
          } else if (tod === "fullmoon") {
            notifyLore("满月升空 · 雪切斯特、阿比盖尔与格罗姆共鸣月辉！", 300);
          } else if (tod === "dusk") {
            notifyLore("黄昏暮色降临 · 长影拉斜，萤火初亮", 300);
          } else {
            notifyLore("晨光破晓 · 永恒领域迎来新的一天", 300);
          }
        }
      }

      const mood = SEASON_MOODS[activeEventRef.current];
      const lerpSpeed = dt * 3.2;

      // 3D Codex Umbra Storybook Page-Turn Animation
      if (pageTurn.active) {
        pageTurn.elapsed += dt;
        const p = Math.min(1, pageTurn.elapsed / pageTurn.duration);
        const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        pagePivot.rotation.y = -eased * Math.PI;
        pageMat.opacity = Math.sin(p * Math.PI) * 0.86;

        // Live sinusoidal mid-page vellum curl
        const curlStrength = Math.sin(p * Math.PI) * 1.55;
        const pArr = pageGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < pArr.length; i += 3) {
          const u = pageBasePos[i] / pageW;
          pArr[i + 2] = pageBasePos[i + 2] + Math.sin(u * Math.PI) * curlStrength;
        }
        pageGeo.attributes.position.needsUpdate = true;

        if (p >= 1) {
          pageTurn.active = false;
          pagePivot.visible = false;
          pageMat.opacity = 0;
        }
      }

      // Blend seasonal palette with Day / Dusk / Night / Full-Moon lighting
      targetBg.setHex(mood.bg);
      targetScreen.setHex(mood.screenColor);
      targetEmissive.setHex(mood.screenEmissive);
      targetAmbient.setHex(mood.ambientColor);
      targetSpot.setHex(mood.spotColor);
      let targetAmbientIntensity = 0.88;
      let targetSpotIntensity = 46;
      let targetEmissiveIntensity = mood.screenEmissiveIntensity;
      let targetCelestialX = -3.6;
      let targetCelestialY = 4.1;
      let targetCelestialOpacity = 0.65;
      let desiredTex: THREE.CanvasTexture = sunTex;

      if (tod === "dusk") {
        targetScreen.lerp(tmpColor.setHex(0xe38b59), 0.52);
        targetEmissive.lerp(tmpColor.setHex(0x8a2c16), 0.55);
        targetAmbient.lerp(tmpColor.setHex(0xffb580), 0.45);
        targetAmbientIntensity = 0.66;
        targetSpotIntensity = 38;
        targetCelestialX = 3.8;
        targetCelestialY = 2.55;
        targetCelestialOpacity = 0.82;
        desiredTex = sunTex;
      } else if (tod === "night") {
        targetBg.setHex(0x060712);
        targetScreen.setHex(0x1f2b4a);
        targetEmissive.setHex(0x0c1328);
        targetEmissiveIntensity = 0.35;
        targetAmbient.setHex(0x3a4d7a);
        targetAmbientIntensity = 0.28;
        targetSpotIntensity = 14;
        targetCelestialX = 0;
        targetCelestialY = -1.5;
        targetCelestialOpacity = 0.0;
        desiredTex = moonTex;
      } else if (tod === "fullmoon") {
        targetBg.setHex(0x091122);
        targetScreen.setHex(0x6d8fbf);
        targetEmissive.setHex(0x28436e);
        targetEmissiveIntensity = 0.58;
        targetAmbient.setHex(0xbad6ff);
        targetSpot.setHex(0xd4e8ff);
        targetAmbientIntensity = 0.72;
        targetSpotIntensity = 36;
        targetCelestialX = 0.0;
        targetCelestialY = 3.55;
        targetCelestialOpacity = 0.96;
        desiredTex = moonTex;
      }

      if (celestialMat.map !== desiredTex) {
        celestialMat.map = desiredTex;
        celestialMat.needsUpdate = true;
      }
      celestialMesh.position.x = THREE.MathUtils.lerp(celestialMesh.position.x, targetCelestialX, lerpSpeed);
      celestialMesh.position.y = THREE.MathUtils.lerp(celestialMesh.position.y, targetCelestialY, lerpSpeed);
      celestialMat.opacity = THREE.MathUtils.lerp(celestialMat.opacity, targetCelestialOpacity, lerpSpeed);

      bgColor.lerp(targetBg, lerpSpeed);
      fog.color.copy(bgColor);
      backScreenMat.color.lerp(targetScreen, lerpSpeed);
      backScreenMat.emissive.lerp(targetEmissive, lerpSpeed);
      backScreenMat.emissiveIntensity = THREE.MathUtils.lerp(
        backScreenMat.emissiveIntensity,
        targetEmissiveIntensity,
        lerpSpeed
      );
      ambientLight.color.lerp(targetAmbient, lerpSpeed);
      ambientLight.intensity = THREE.MathUtils.lerp(ambientLight.intensity, targetAmbientIntensity, lerpSpeed);
      theaterSpot.color.lerp(targetSpot, lerpSpeed);
      theaterSpot.intensity = THREE.MathUtils.lerp(theaterSpot.intensity, targetSpotIntensity, lerpSpeed);
      fireLight.color.lerp(tmpColor.setHex(mood.fireLightColor), lerpSpeed);

      firePit.flameUniforms.uCoreColor.value.lerp(mood.fireCore, lerpSpeed);
      firePit.flameUniforms.uMidColor.value.lerp(mood.fireMid, lerpSpeed);
      firePit.flameUniforms.uOuterColor.value.lerp(mood.fireOuter, lerpSpeed);
      firePit.emberMat.color.lerp(mood.fireMid, lerpSpeed);
      firePit.groundHaloMat.color.lerp(mood.fireMid, lerpSpeed);

      // Official Klei In-Game Lantern ("荧光果提灯") - placeable & draggable during Dusk/Night!
      const wantLantern = tod === "night" ? 1.0 : tod === "dusk" ? 0.55 : 0.0;
      const targetLanternRotX = wantLantern > 0 ? 0 : -Math.PI / 2;
      lanternGroup.rotation.x = THREE.MathUtils.lerp(lanternGroup.rotation.x, targetLanternRotX, dt * 7);
      lanternGroup.visible = lanternGroup.rotation.x > -Math.PI / 2 + 0.04;
      lanternDragSwing = THREE.MathUtils.lerp(lanternDragSwing, 0, dt * 8);
      lanternGroup.rotation.z = lanternDragSwing;
      lanternGroup.position.set(
        lanternBaseX,
        draggingLantern ? lanternBaseY : THREE.MathUtils.lerp(lanternGroup.position.y, 0.2, dt * 14),
        lanternBaseZ
      );
      const lanternFlicker = 1 + Math.sin(t * 11) * 0.06;
      lanternLight.intensity = THREE.MathUtils.lerp(
        lanternLight.intensity,
        wantLantern * 5.8 * lanternFlicker,
        dt * 5
      );
      lanternHaloMat.opacity = THREE.MathUtils.lerp(lanternHaloMat.opacity, wantLantern * 0.72, dt * 5);
      lanternHalo.scale.setScalar(0.95 + Math.sin(t * 7) * 0.06);
      if (lanternSpriteMat) {
        lanternSpriteMat.emissiveIntensity = wantLantern * 0.35;
      }

      // Willow pyromaniac passive boost + gentle night fuel decay
      const willow = actors.find((a) => a.id === "willow");
      const willowNearFire = willow && Math.abs(willow.baseX) < 1.55 ? 0.35 : 0;
      const fuelDecay = tod === "night" ? 0.03 : 0.008;
      fireFuel = Math.max(0.32, fireFuel - dt * fuelDecay + willowNearFire * dt * 0.08);
      fireBoost = THREE.MathUtils.lerp(fireBoost, 0, dt * 1.8);
      camShake = Math.max(0, camShake - dt * 0.9);
      const shakeX = camShake > 0 ? Math.sin(t * 58) * camShake * 0.45 : 0;
      const shakeY = camShake > 0 ? Math.cos(t * 49) * camShake * 0.35 : 0;

      // Camera smooth framing (steady while actively dragging; responsive pull-back in portrait mobile!)
      const ct = camTargetRef.current;
      const portrait = getPortraitFactor(camera.aspect);
      const isDraggingAny = Boolean(draggedActor || draggingLantern);
      if (!isDraggingAny) {
        const targetFov = 36 + portrait * 14;
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, dt * 5.0);
          camera.updateProjectionMatrix();
        }
        camera.position.x =
          THREE.MathUtils.lerp(
            camera.position.x,
            ct.x * (1 - portrait * 0.7) + (reducedMotion ? 0 : pointer.nx * (0.7 - portrait * 0.45)),
            dt * 3.0
          ) + shakeX;
        camera.position.y =
          THREE.MathUtils.lerp(
            camera.position.y,
            ct.y + 0.42 + portrait * 0.25 - (reducedMotion ? 0 : pointer.ny * 0.24),
            dt * 3.0
          ) + shakeY;
        camera.position.z = THREE.MathUtils.lerp(
          camera.position.z,
          ct.z + 1.5 + portrait * 4.4,
          dt * 3.0
        );
        lookVec.x = THREE.MathUtils.lerp(lookVec.x, ct.lookX * (1 - portrait * 0.8), dt * 3.2);
        lookVec.y = THREE.MathUtils.lerp(lookVec.y, 1.25 - portrait * 0.35, dt * 3.2);
        camera.lookAt(lookVec);
      }

      // Spotlight follows subtle parallax & lantern placement in Night
      const skySpotBias = tod === "day" ? -1.4 : tod === "dusk" ? 2.2 : 0;
      const spotTargetX = tod === "night" ? lanternBaseX * 0.6 + pointer.nx * 2.4 : skySpotBias + pointer.nx * 3.6;
      const spotTargetZ = tod === "night" ? 5.6 : 7.5;
      theaterSpot.position.x = THREE.MathUtils.lerp(theaterSpot.position.x, spotTargetX, dt * 4.5);
      theaterSpot.position.y = THREE.MathUtils.lerp(
        theaterSpot.position.y,
        (tod === "night" ? 2.6 : tod === "dusk" ? 3.2 : 4.1) - pointer.ny * 0.95,
        dt * 4.5
      );
      theaterSpot.position.z = THREE.MathUtils.lerp(theaterSpot.position.z, spotTargetZ, dt * 4.0);

      // Sync Spatial Band Mixer Stems with real-time character proximity to campfire!
      beatPulse = Math.max(0, beatPulse - dt * 4.2);
      if (wxOverclockTimer > 0) wxOverclockTimer = Math.max(0, wxOverclockTimer - dt);
      if (lunarSurgeTimer > 0) lunarSurgeTimer = Math.max(0, lunarSurgeTimer - dt);

      const stems: Record<string, number> = {};
      actors.forEach((a) => {
        if (a.kind === "hero" || a.kind === "companion" || a.id === "pigking") {
          const proximity = THREE.MathUtils.clamp(1 - Math.abs(a.baseX) / 4.2, 0.08, 1);
          stems[a.id] = proximity;
        }
      });
      const wilsonA = actors.find((a) => a.id === "wilson");
      const willowA = actors.find((a) => a.id === "willow");
      const duetBoost = Boolean(
        wilsonA && willowA && Math.abs(wilsonA.baseX) < 1.9 && Math.abs(willowA.baseX) < 1.9
      );
      if (duetBoost && !duetNotified && dstAudio.isBgmPlaying()) {
        duetNotified = true;
        notifyLore("威尔逊 × 薇洛凑近火堆 · 解锁拉格泰姆小号长笛二重奏！");
      } else if (!duetBoost) {
        duetNotified = false;
      }

      const lowFireHeartbeat = tod === "night" && fireFuel < 0.44;
      if (lowFireHeartbeat) wasCharlieDanger = true;

      dstAudio.updateBandState({
        seasonId: activeEventRef.current,
        timeOfDay: tod,
        stems,
        duetBoost,
        wxOverclock: wxOverclockTimer > 0,
        lowFireHeartbeat,
        danceMode: danceModeRef.current,
      });

      // Celestial lunar surge scale
      const moonScale = lunarSurgeTimer > 0 ? 1 + Math.sin((lunarSurgeTimer / 3.2) * Math.PI) * 0.48 : 1;
      celestialMesh.scale.setScalar(THREE.MathUtils.lerp(celestialMesh.scale.x, moonScale, dt * 5));

      // Floating Ink Musical Note sprites
      notePool.forEach((n) => {
        if (n.life >= n.maxLife) return;
        n.life += dt;
        const frac = n.life / n.maxLife;
        if (frac >= 1) {
          n.sprite.visible = false;
          n.mat.opacity = 0;
          return;
        }
        n.sprite.position.x += (n.vx + Math.sin(t * 5 + n.life * 6) * 0.25) * dt;
        n.sprite.position.y += n.vy * dt;
        n.mat.opacity = Math.sin(frac * Math.PI);
        const sc = 0.34 + Math.sin(frac * Math.PI) * 0.16;
        n.sprite.scale.set(sc, sc, 1);
      });

      // GLSL Volumetric Fire (pulses subtly with BGM bass beat!)
      const flicker = Math.sin(t * 10.5) * 0.12 + Math.cos(t * 17.3) * 0.07;
      const intensity = Math.max(
        0.35,
        fireFuel + willowNearFire + fireBoost + beatPulse * 0.16 + (reducedMotion ? 0 : flicker)
      );
      firePit.flameUniforms.uTime.value = reducedMotion ? 1.2 : t;
      firePit.flameUniforms.uIntensity.value = intensity;
      fireLight.intensity = (tod === "night" ? 9.5 : 5.8) * Math.min(1.5, intensity);
      firePit.groundHaloMat.opacity = Math.min(0.85, 0.28 + intensity * 0.24 + beatPulse * 0.12);

      // Campfire Golden Shockwave Ring animation
      if (shockwaveActive) {
        shockwaveProgress += dt * 1.25;
        shockUniforms.uProgress.value = shockwaveProgress;
        shockUniforms.uColor.value.copy(mood.fireMid);
        if (shockwaveProgress >= 1) {
          shockwaveActive = false;
          shockMesh.visible = false;
        }
      }

      // Domino Gust Waves (Deerclops roar & Fire shockwave bend cardboard actors!)
      for (let gIdx = gustWaves.length - 1; gIdx >= 0; gIdx--) {
        const gw = gustWaves[gIdx];
        gw.radius += gw.speed * dt;
        actors.forEach((a) => {
          if (gw.hitIds.has(a.id)) return;
          const dist = Math.abs(a.baseX - gw.originX);
          if (dist <= gw.radius) {
            gw.hitIds.add(a.id);
            const dir = a.baseX >= gw.originX ? 1 : -1;
            a.bendVelX += dir * gw.strength * 7.5;
            a.bendVelZ -= gw.strength * 3.8;
          }
        });
        if (gw.radius > 12) gustWaves.splice(gIdx, 1);
      }

      // GLSL Nightmare Shadow Rift Portal + Crawling Horror (also repelled by Cursor Hand-Lantern!)
      if (horrorPivot && horrorMat) {
        if (horrorRepelTimer > 0) horrorRepelTimer = Math.max(0, horrorRepelTimer - dt);

        // Carrying or placing the official Klei Lantern near Crawling Horror wards it off!
        if (tod === "night" && horrorOpen > 0.35 && horrorRepelTimer <= 0) {
          const lanternDist = Math.abs(lanternBaseX - horrorX);
          if (lanternDist < 1.35) {
            horrorRepelTimer = 2.4;
            dstAudio.banishShadow();
            emitBurst(horrorX, 0.85, 0.78, new THREE.Color(0xb682ff), 28);
            notifyLore("荧光果提灯光芒逼退了暗影裂隙中的爬行恐惧！");
          }
        }

        const shouldOpen = tod === "night" && horrorRepelTimer <= 0;
        horrorOpen = THREE.MathUtils.lerp(horrorOpen, shouldOpen ? 1 : 0, dt * (shouldOpen ? 1.8 : 4.2));

        riftUniforms.uTime.value = t;
        riftUniforms.uOpen.value = horrorOpen;
        riftMesh.visible = horrorOpen > 0.02;
        riftMesh.position.set(horrorX, 0.225, 0.78);
        riftMesh.scale.setScalar(0.35 + horrorOpen * 0.75);

        horrorPivot.visible = horrorOpen > 0.04;
        if (shouldOpen) {
          const targetHx = horrorSide * (2.15 + fireFuel * 1.15);
          horrorX = THREE.MathUtils.lerp(horrorX, targetHx, dt * 0.45);
        }
        horrorMat.opacity = horrorOpen * 0.94;
        const emergeY = 0.22 - (1 - horrorOpen) * 0.95 + Math.sin(t * 4.2) * 0.05;
        horrorPivot.position.set(horrorX, emergeY, 0.78);
        horrorPivot.scale.set(
          (horrorSide > 0 ? -1 : 1) * (0.4 + horrorOpen * 0.6),
          (0.3 + horrorOpen * 0.7) * (1 + Math.sin(t * 6.0) * 0.05),
          1
        );
      }

      // GPU Fire Sparks
      const sPos = sparkGeo.attributes.position.array as Float32Array;
      const sCol = sparkGeo.attributes.color.array as Float32Array;
      for (let i = 0; i < sparkCount; i++) {
        if (!reducedMotion) {
          sparkAge[i] += dt * (0.85 + intensity * 0.5);
          if (sparkAge[i] >= sparkLife[i]) respawnSpark(i, false);
          const frac = sparkAge[i] / sparkLife[i];
          sPos[i * 3] += Math.sin(t * 4.5 + sparkSeed[i] + frac * 6.0) * 0.28 * dt;
          sPos[i * 3 + 1] += dt * sparkSpeed[i] * (0.65 + intensity * 0.55);
          sPos[i * 3 + 2] += Math.cos(t * 3.8 + sparkSeed[i]) * 0.12 * dt;

          const fade = Math.sin(Math.min(1, frac) * Math.PI);
          if (frac < 0.35) {
            tmpColor.copy(mood.fireCore).lerp(mood.fireMid, frac / 0.35);
          } else {
            tmpColor.copy(mood.fireMid).lerp(mood.fireOuter, (frac - 0.35) / 0.65);
          }
          sCol[i * 3] = tmpColor.r * fade;
          sCol[i * 3 + 1] = tmpColor.g * fade;
          sCol[i * 3 + 2] = tmpColor.b * fade;
        }
      }
      sparkGeo.attributes.position.needsUpdate = true;
      sparkGeo.attributes.color.needsUpdate = true;

      // Burst Particles
      for (let i = burstPool.length - 1; i >= 0; i--) {
        const bp = burstPool[i];
        bp.life += dt;
        if (bp.life >= bp.maxLife) {
          burstPool.splice(i, 1);
          continue;
        }
        bp.x += bp.vx * dt;
        bp.y += bp.vy * dt;
        bp.z += bp.vz * dt;
        bp.vy -= 4.2 * dt;
      }
      const bPos = burstGeo.attributes.position.array as Float32Array;
      const bCol = burstGeo.attributes.color.array as Float32Array;
      for (let i = 0; i < burstMax; i++) {
        if (i < burstPool.length) {
          const bp = burstPool[i];
          const fade = 1 - bp.life / bp.maxLife;
          bPos[i * 3] = bp.x;
          bPos[i * 3 + 1] = bp.y;
          bPos[i * 3 + 2] = bp.z;
          bCol[i * 3] = bp.r * fade;
          bCol[i * 3 + 1] = bp.g * fade;
          bCol[i * 3 + 2] = bp.b * fade;
        } else {
          bPos[i * 3 + 1] = -999;
          bCol[i * 3] = 0;
          bCol[i * 3 + 1] = 0;
          bCol[i * 3 + 2] = 0;
        }
      }
      burstGeo.attributes.position.needsUpdate = true;
      burstGeo.attributes.color.needsUpdate = true;

      // Atmospheric Particles
      const aPos = atmoGeo.attributes.position.array as Float32Array;
      const aCol = atmoGeo.attributes.color.array as Float32Array;
      for (let i = 0; i < atmoN; i++) {
        const seed = atmoSeed[i];
        if (!reducedMotion) {
          if (mood.atmoMode === "snow") {
            aPos[i * 3] += Math.sin(t * 0.9 + seed) * dt * 0.25 - dt * 0.14;
            aPos[i * 3 + 1] -= dt * (0.42 + (i % 5) * 0.08);
            if (aPos[i * 3 + 1] < 0.25) {
              aPos[i * 3 + 1] = 5.8;
              aPos[i * 3] = (Math.random() - 0.5) * 16;
            }
          } else if (mood.atmoMode === "wisp") {
            aPos[i * 3] += Math.sin(t * 1.4 + seed) * dt * 0.45;
            aPos[i * 3 + 1] += dt * (0.28 + (i % 4) * 0.06);
            if (aPos[i * 3 + 1] > 5.8) aPos[i * 3 + 1] = 0.3;
          } else if (mood.atmoMode === "firefly") {
            aPos[i * 3] += Math.sin(t * 1.1 + seed) * dt * 0.35;
            aPos[i * 3 + 1] += Math.cos(t * 1.5 + seed * 1.3) * dt * 0.25;
            if (aPos[i * 3 + 1] < 0.4) aPos[i * 3 + 1] = 0.4;
            if (aPos[i * 3 + 1] > 5.0) aPos[i * 3 + 1] = 5.0;
          } else {
            aPos[i * 3] += Math.sin(t * 1.8 + seed) * dt * 0.22;
            aPos[i * 3 + 1] += dt * (0.45 + (i % 5) * 0.1);
            if (aPos[i * 3 + 1] > 5.8) aPos[i * 3 + 1] = 0.3;
          }
        }
        const mixT = 0.5 + 0.5 * Math.sin(t * 2.2 + seed);
        const pulse = mood.atmoMode === "firefly" || tod === "dusk" ? 0.35 + 0.65 * mixT : 0.72 + 0.28 * mixT;
        tmpColor.copy(tod === "fullmoon" ? tmpColor.setHex(0xcce6ff) : mood.atmoColorA).lerp(mood.atmoColorB, mixT);
        aCol[i * 3] = tmpColor.r * pulse;
        aCol[i * 3 + 1] = tmpColor.g * pulse;
        aCol[i * 3 + 2] = tmpColor.b * pulse;
      }
      atmoGeo.attributes.position.needsUpdate = true;
      atmoGeo.attributes.color.needsUpdate = true;

      // Animate All Actors + Flexible Cardboard Spring Physics (zero high-frequency jitter!)
      const elapsed = t - unfoldStart;

      actors.forEach((a, idx) => {
        if (pageTurn.foldingOld) {
          a.pivot.rotation.x = THREE.MathUtils.lerp(a.pivot.rotation.x, -Math.PI / 2, dt * 14);
        } else {
          const baseStart = a.isExtra && a.spawnTime !== undefined ? a.spawnTime : unfoldStart;
          const lt = Math.max(0, t - baseStart - a.unfoldDelay);
          const pop = reducedMotion ? 1 : Math.min(1, 1 - Math.exp(-lt * 5.6) * Math.cos(lt * 9.8));
          if (a.motion === "bernie") {
            const wantUp = tod === "night" ? 1 : 0;
            const targetRotX = -(1 - wantUp * pop) * (Math.PI / 2);
            a.pivot.rotation.x = THREE.MathUtils.lerp(a.pivot.rotation.x, targetRotX, dt * 6.5);
            a.pivot.visible = a.pivot.rotation.x > -Math.PI / 2 + 0.04;
          } else {
            a.pivot.rotation.x = -(1 - pop) * (Math.PI / 2);
          }
        }
        void elapsed;

        if (a.jumpTimer > 0) a.jumpTimer = Math.max(0, a.jumpTimer - dt);
        if (a.spinTimer > 0) a.spinTimer = Math.max(0, a.spinTimer - dt);
        if (a.roarTimer > 0) a.roarTimer = Math.max(0, a.roarTimer - dt);
        if (a.shakeTimer > 0) a.shakeTimer = Math.max(0, a.shakeTimer - dt);
        if (a.zapTimer > 0) a.zapTimer = Math.max(0, a.zapTimer - dt);

        // Elastic Cardboard Spring Integration (bendX & bendZ deform the 26-vertex mesh & its cast shadow!)
        const stiffness = 62;
        const damping = 7.5;
        a.bendVelX += (-stiffness * a.bendX - damping * a.bendVelX) * dt;
        a.bendX = THREE.MathUtils.clamp(a.bendX + a.bendVelX * dt, -0.75, 0.75);
        a.bendVelZ += (-stiffness * a.bendZ - damping * a.bendVelZ) * dt;
        a.bendZ = THREE.MathUtils.clamp(a.bendZ + a.bendVelZ * dt, -0.65, 0.65);

        if (!reducedMotion && (Math.abs(a.bendX) > 0.002 || Math.abs(a.bendZ) > 0.002)) {
          const posAttr = a.geo.attributes.position;
          const arr = posAttr.array as Float32Array;
          const invH = 1 / Math.max(0.1, a.heightWorld);
          for (let i = 0; i < arr.length; i += 3) {
            const yNorm = Math.max(0, a.baseGeoPos[i + 1] * invH);
            const curve = yNorm * yNorm;
            arr[i] = a.baseGeoPos[i] + a.bendX * curve;
            arr[i + 2] = a.baseGeoPos[i + 2] + a.bendZ * curve;
          }
          posAttr.needsUpdate = true;
        } else if (Math.abs(a.bendX) <= 0.002 && Math.abs(a.bendZ) <= 0.002 && (a.bendX !== 0 || a.bendZ !== 0)) {
          a.bendX = 0;
          a.bendZ = 0;
          a.bendVelX = 0;
          a.bendVelZ = 0;
          const posAttr = a.geo.attributes.position;
          (posAttr.array as Float32Array).set(a.baseGeoPos);
          posAttr.needsUpdate = true;
        }

        const isDragged = draggedActor === a;
        if (!isDragged && a.kind === "companion") {
          const dist = Math.hypot(a.targetX - a.baseX, a.targetZ - a.baseZ);
          if (dist > 0.04) {
            const prevX = a.baseX;
            a.baseX = THREE.MathUtils.lerp(a.baseX, a.targetX, dt * 3.4);
            a.baseZ = THREE.MathUtils.lerp(a.baseZ, a.targetZ, dt * 3.4);
            a.bendVelX -= (a.baseX - prevX) * 4.0;
          }
        }

        const jumpArc = a.jumpTimer > 0 ? Math.sin((a.jumpTimer / 0.65) * Math.PI) * 0.55 : 0;
        const spinY = a.spinTimer > 0 ? (1 - a.spinTimer / 0.65) * Math.PI * 2 : 0;
        const roarPulse = a.roarTimer > 0 ? Math.sin((a.roarTimer / 0.82) * Math.PI * 3) * 0.14 : 0;
        const treeShake = a.shakeTimer > 0 ? Math.sin(t * 42) * 0.14 * (a.shakeTimer / 0.72) : 0;

        let posX = a.baseX;
        let posY = isDragged ? a.baseY + draggedLiftY : a.baseY + jumpArc;
        let posZ = a.baseZ;
        let scaleX = 1;
        let scaleY = 1;
        let rotZ = treeShake;

        if (a.zapTimer > 0 && !reducedMotion) {
          posX += Math.sin(t * 28) * 0.03;
          a.mat.emissive.setHex(0x28c8ff);
          a.mat.emissiveIntensity = 0.55 * (a.zapTimer / 0.85);
        } else if (a.id === "chester" && tod === "fullmoon") {
          a.mat.emissive.setHex(0x4cb8ff);
          a.mat.emissiveIntensity = 0.28 + Math.sin(t * 3.5) * 0.1;
        } else if (a.id === "abigail") {
          const abiPower = tod === "fullmoon" ? 0.52 : tod === "night" ? 0.36 : tod === "dusk" ? 0.22 : 0.08;
          a.mat.emissive.setHex(0x9be2ff);
          a.mat.emissiveIntensity = abiPower;
          a.mat.opacity = tod === "day" ? 0.62 : 0.92;
        } else if (a.id === "glommer" && tod === "fullmoon") {
          a.mat.emissive.setHex(0xd8eaff);
          a.mat.emissiveIntensity = 0.26;
        } else {
          a.mat.emissive.setHex(0x000000);
          a.mat.emissiveIntensity = 0;
        }

        if (!reducedMotion && !isDragged) {
          if (a.motion === "hop") {
            const hopAmp = tod === "fullmoon" ? 0.32 : 0.2;
            const hop = Math.max(0, Math.sin(t * 3.5));
            posY += hop * hopAmp;
            scaleX = 1 - hop * 0.07;
            scaleY = 1 + hop * 0.09;
          } else if (a.motion === "hover") {
            posY += Math.sin(t * 2.8) * 0.18;
            posX += Math.cos(t * 1.1) * 0.26;
            rotZ += Math.sin(t * 2.8) * 0.06;
          } else if (a.motion === "ghost") {
            const boost = tod === "fullmoon" || tod === "night" ? 1.12 : 0.95;
            posY += Math.sin(t * 2.1) * 0.24;
            posX += Math.sin(t * 0.9) * 0.28;
            scaleX = boost;
            scaleY = boost;
            rotZ += Math.sin(t * 1.7) * 0.045;
          } else if (a.motion === "stalk") {
            posX += Math.sin(t * 0.55) * 0.42;
            posZ = tod === "night" ? -1.45 : tod === "day" ? -2.25 : -1.9;
            a.mat.opacity = tod === "day" ? 0.42 : 0.96;
            rotZ += Math.sin(t * 1.1) * 0.015;
            scaleX = 1 + roarPulse;
            scaleY = 1 + roarPulse * 1.3;
          } else if (a.motion === "bounce") {
            if (tod === "night") {
              const snore = Math.sin(t * 1.6) * 0.045;
              scaleX = 1.04 + snore;
              scaleY = 0.84 - snore;
            } else {
              const b = Math.sin(t * 2.3) * 0.032;
              scaleX = 1 - b;
              scaleY = 1 + b;
            }
          } else if (a.motion === "bernie") {
            rotZ += Math.sin(t * 4.0) * 0.06;
          } else if (a.kind === "hero") {
            const breath = Math.sin(t * 2.4 + idx * 1.5);
            const turnBias = pointer.nx + (camera.position.x - a.baseX) * 0.14;
            // Hysteresis prevents rapid Front/Side texture flicker when hovering near threshold
            if (a.sideTex) {
              if (!a.showingSide && Math.abs(turnBias) > 0.74) a.showingSide = true;
              else if (a.showingSide && Math.abs(turnBias) < 0.48) a.showingSide = false;
            }
            const tex = a.showingSide && a.sideTex ? a.sideTex : a.frontTex;
            if (a.mat.map !== tex) {
              a.mat.map = tex;
              a.mat.needsUpdate = true;
              a.depthMat.map = tex;
              a.depthMat.needsUpdate = true;
            }
            const dir = a.showingSide && turnBias < 0 ? -1 : 1;
            scaleX = dir * (1 - breath * 0.018);
            scaleY = 1 + breath * 0.024;
            rotZ += Math.sin(t * 1.2 + idx) * a.sway;
          } else if (a.sway > 0) {
            rotZ += Math.sin(t * 1.3 + idx) * a.sway;
          }
        }

        // Classic DST /dance Carnival sway + rhythmic beat bob!
        if (!reducedMotion && !isDragged && danceModeRef.current && a.kind !== "tree") {
          const groove = Math.sin(t * 8.4 + idx * 0.7);
          rotZ += groove * 0.14;
          posY += Math.abs(groove) * 0.18;
          scaleY *= 1 + Math.abs(groove) * 0.06;
        } else if (!reducedMotion && !isDragged && beatPulse > 0.05 && a.kind === "hero") {
          posY += beatPulse * 0.045;
        }

        a.pivot.position.set(posX, posY, posZ);
        a.pivot.scale.set(scaleX, scaleY, 1);
        a.pivot.rotation.y = spinY;
        a.pivot.rotation.z = rotZ;
      });

      renderer.render(scene, camera);
    };

    tick();

    return () => {
      disposed = true;
      cancelHold();
      unsubBeat();
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("resize", onResize);
      clearCast();
      noteTexA.dispose();
      noteTexB.dispose();
      notePool.forEach((n) => n.mat.dispose());
      pageGeo.dispose();
      pageTex.dispose();
      pageMat.dispose();
      riftMat.dispose();
      shockMat.dispose();
      sunTex.dispose();
      moonTex.dispose();
      glowTex.dispose();
      sparkGeo.dispose();
      burstGeo.dispose();
      atmoGeo.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      className="fixed inset-0 z-0 h-full w-full"
      aria-label="饥荒官方原画角色 3D 立体纸偶皮影剧场"
    />
  );
}
