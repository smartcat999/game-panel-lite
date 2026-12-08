"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

interface FindersFeast3DProps {
  activeDay: number;
  onSelectDay?: (day: number) => void;
}

interface LandmarkSpec {
  day: number;
  src: string;
  height: number;
  x: number;
  z: number;
  camX: number;
  camZ: number;
  extraSrc?: string;
}

const LANDMARK_SPECS: LandmarkSpec[] = [
  {
    day: 1,
    src: "/images/tools/dst/events/finders-feast-2026/items/day1-chest.png",
    height: 1.5,
    x: -4.4,
    z: 0.4,
    camX: -3.2,
    camZ: 6.2,
  },
  {
    day: 2,
    src: "/images/tools/dst/events/finders-feast-2026/items/day2-berry.png",
    height: 1.85,
    x: -2.6,
    z: -0.35,
    camX: -1.4,
    camZ: 5.8,
  },
  {
    day: 3,
    src: "/images/tools/dst/events/finders-feast-2026/items/day3-nest.png",
    height: 1.2,
    x: -0.9,
    z: -0.85,
    camX: 0.3,
    camZ: 5.4,
  },
  {
    day: 4,
    src: "/images/tools/dst/events/finders-feast-2026/items/day4-rabbit.png",
    height: 1.4,
    x: 1.2,
    z: -0.85,
    camX: 2.2,
    camZ: 5.4,
  },
  {
    day: 5,
    src: "/images/tools/dst/events/finders-feast-2026/items/day5-gingerbread.png",
    height: 2.35,
    x: 3.1,
    z: -0.2,
    camX: 3.9,
    camZ: 6.0,
  },
  {
    day: 6,
    src: "/images/tools/dst/events/finders-feast-2026/items/day6-goldvein.png",
    extraSrc: "/images/tools/dst/events/finders-feast-2026/items/day6-pickaxe.png",
    height: 1.55,
    x: -1.75,
    z: 1.45,
    camX: -0.5,
    camZ: 6.4,
  },
  {
    day: 7,
    src: "/images/tools/dst/events/finders-feast-2026/items/day7-spider.png",
    height: 1.25,
    x: 2.15,
    z: 1.45,
    camX: 3.1,
    camZ: 6.3,
  },
];

const FLAME_VERTEX_SHADER = `
  varying vec2 vUv;
  uniform float uTime;
  void main() {
    vUv = uv;
    vec3 pos = position;
    float tip = smoothstep(0.08, 1.0, uv.y);
    pos.x += sin(uTime * 7.2 + uv.y * 5.0 + pos.x * 3.0) * 0.08 * tip;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FLAME_FRAGMENT_SHADER = `
  varying vec2 vUv;
  uniform float uTime;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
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
    float x = (vUv.x - 0.5) * 2.0;
    float y = vUv.y;
    float turb = fbm(vec2(x * 2.4, y * 3.0 - uTime * 3.8)) * 0.65
               + fbm(vec2(x * 5.0 + 2.1, y * 4.8 - uTime * 5.4)) * 0.35;
    float width = mix(0.95, 0.08, pow(y, 0.68));
    float body = smoothstep(width, width * 0.14, abs(x + (turb - 0.5) * 0.6 * smoothstep(0.06, 0.9, y)));
    float vFade = smoothstep(0.0, 0.1, y) * smoothstep(1.0, 0.24 + turb * 0.48, y);
    float flame = clamp(body * vFade * (0.72 + turb * 0.88), 0.0, 1.0);

    vec3 col = mix(vec3(0.79, 0.15, 0.03), vec3(1.0, 0.56, 0.14), smoothstep(0.1, 0.58, flame));
    float core = smoothstep(0.68, 0.96, flame) * (1.0 - smoothstep(0.08, 0.52, y));
    col = mix(col, vec3(1.0, 0.97, 0.85), clamp(core * 1.1, 0.0, 0.86));
    float alpha = smoothstep(0.1, 0.48, flame);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha * 0.72);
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

function createGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.32, "rgba(255,244,215,0.82)");
    g.addColorStop(0.68, "rgba(255,200,140,0.22)");
    g.addColorStop(1, "rgba(255,180,100,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeDieCutTexture(img: HTMLImageElement, addRim = true): THREE.CanvasTexture {
  const outH = 448;
  const pad = 20;
  const drawH = outH - pad * 2;
  const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
  const drawW = Math.round(drawH * aspect);
  const outW = Math.max(220, drawW + pad * 2);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const dx = Math.round((outW - drawW) / 2);
    const dy = outH - drawH - 6;

    if (addRim) {
      const mask = document.createElement("canvas");
      mask.width = outW;
      mask.height = outH;
      const mctx = mask.getContext("2d");
      if (mctx) {
        mctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, dx, dy, drawW, drawH);
        mctx.globalCompositeOperation = "source-in";
        mctx.fillStyle = "#f4e7cd";
        mctx.fillRect(0, 0, outW, outH);
      }
      const rim = 4;
      [
        [-rim, 0],
        [rim, 0],
        [0, -rim],
        [0, rim],
      ].forEach(([ox, oy]) => ctx.drawImage(mask, ox, oy));
    }

    ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, dx, dy, drawW, drawH);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function FindersFeast3D({ activeDay, onSelectDay }: FindersFeast3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const activeDayRef = useRef(activeDay);
  const onSelectDayRef = useRef(onSelectDay);

  useEffect(() => {
    activeDayRef.current = activeDay;
  }, [activeDay]);

  useEffect(() => {
    onSelectDayRef.current = onSelectDay;
  }, [onSelectDay]);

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
    scene.background = new THREE.Color(0x0b1019);
    scene.fog = new THREE.FogExp2(0x0b1019, 0.042);

    const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 70);
    camera.position.set(0, 2.5, 7.2);

    // Lighting
    scene.add(new THREE.AmbientLight(0xd8e5ff, 0.95));

    const keyLight = new THREE.DirectionalLight(0xffe7c2, 1.5);
    keyLight.position.set(-4, 8, 7);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const fireLight = new THREE.PointLight(0xff8c2b, 6.2, 12, 1.35);
    fireLight.position.set(0.3, 1.15, 0.85);
    scene.add(fireLight);

    // Subtle frosted snow stage floor
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(14, 48),
      new THREE.MeshStandardMaterial({
        color: 0x1a2233,
        roughness: 0.92,
        metalness: 0.04,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Curved 3D Official Klei Finder's Feast Panorama Backdrop (ZERO placeholder artwork!)
    const backdropMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      side: THREE.BackSide,
    });
    const backdropGeo = new THREE.CylinderGeometry(11.5, 11.5, 6.8, 40, 1, true, Math.PI * 0.65, Math.PI * 0.7);
    const backdropMesh = new THREE.Mesh(backdropGeo, backdropMat);
    backdropMesh.position.set(0, 3.05, 1.6);
    scene.add(backdropMesh);

    const texLoader = new THREE.TextureLoader();
    texLoader.load("/images/tools/dst/events/finders-feast-2026/hero-scene.jpg", (tex) => {
      if (disposed) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      backdropMat.map = tex;
      backdropMat.needsUpdate = true;
    });

    const glowTex = createGlowTexture();

    // Official Klei Homestyle Hearth + Real GLSL Volumetric Fire + Rising Embers!
    const hearthGroup = new THREE.Group();
    hearthGroup.position.set(0.3, 0, 0.85);
    scene.add(hearthGroup);

    const groundHalo = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 2.8),
      new THREE.MeshBasicMaterial({
        map: glowTex,
        color: 0xff8c2b,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    groundHalo.rotation.x = -Math.PI / 2;
    groundHalo.position.y = 0.02;
    hearthGroup.add(groundHalo);

    const flameUniforms = { uTime: { value: 0 } };
    const flameMat = new THREE.ShaderMaterial({
      vertexShader: FLAME_VERTEX_SHADER,
      fragmentShader: FLAME_FRAGMENT_SHADER,
      uniforms: flameUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const flameGeo = new THREE.PlaneGeometry(1.05, 1.25, 10, 14);
    flameGeo.translate(0, 0.62, 0);
    [0, 0.85, -0.85].forEach((rotY) => {
      const p = new THREE.Mesh(flameGeo, flameMat);
      p.position.y = 0.22;
      p.rotation.y = rotY;
      hearthGroup.add(p);
    });

    // GPU Rising Embers
    const emberN = 85;
    const emberPos = new Float32Array(emberN * 3);
    const emberAge = new Float32Array(emberN);
    const emberLife = new Float32Array(emberN);
    const resetEmber = (i: number, rand = false) => {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 0.25;
      emberPos[i * 3] = 0.3 + Math.cos(ang) * rad;
      emberPos[i * 3 + 1] = 0.25 + Math.random() * 0.15;
      emberPos[i * 3 + 2] = 0.85 + Math.sin(ang) * rad;
      emberLife[i] = 0.8 + Math.random() * 1.3;
      emberAge[i] = rand ? Math.random() * emberLife[i] : 0;
    };
    for (let i = 0; i < emberN; i++) resetEmber(i, true);
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute("position", new THREE.BufferAttribute(emberPos, 3));
    scene.add(
      new THREE.Points(
        emberGeo,
        new THREE.PointsMaterial({
          size: 0.14,
          map: glowTex,
          color: 0xffb347,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );

    // 3D Falling Winter Snowflakes
    const snowN = 220;
    const snowPos = new Float32Array(snowN * 3);
    for (let i = 0; i < snowN; i++) {
      snowPos[i * 3] = (Math.random() - 0.5) * 20;
      snowPos[i * 3 + 1] = Math.random() * 9;
      snowPos[i * 3 + 2] = (Math.random() - 0.5) * 14;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute("position", new THREE.BufferAttribute(snowPos, 3));
    scene.add(
      new THREE.Points(
        snowGeo,
        new THREE.PointsMaterial({
          size: 0.09,
          map: glowTex,
          color: 0xe6f2ff,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );

    interface LandmarkNode {
      day: number;
      group: THREE.Group;
      hitMesh: THREE.Mesh;
      ringMat: THREE.MeshBasicMaterial;
      extraPivot?: THREE.Group;
      baseX: number;
      baseZ: number;
    }

    const landmarks: LandmarkNode[] = [];
    const disposableTextures: THREE.Texture[] = [];

    // Load Official Klei Hearth + Framing Winter Trees + All 6 Real Day Landmarks
    (async () => {
      try {
        const [hearthImg, pineImg, festiveImg] = await Promise.all([
          loadImage("/images/tools/dst/cast/firepit-bowl-homestyle.png"),
          loadImage("/images/tools/dst/cast/evergreen.png"),
          loadImage("/images/tools/dst/cast/festive-tree.png"),
        ]);
        if (disposed) return;

        // Place official Klei Homestyle Hearth bowl right in front of GLSL fire
        const hearthTex = makeDieCutTexture(hearthImg, true);
        disposableTextures.push(hearthTex);
        const hAspect = hearthImg.naturalWidth / Math.max(1, hearthImg.naturalHeight);
        const hearthMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(0.72 * hAspect, 0.72),
          new THREE.MeshStandardMaterial({
            map: hearthTex,
            transparent: true,
            alphaTest: 0.35,
            side: THREE.DoubleSide,
            roughness: 0.88,
          })
        );
        hearthMesh.position.set(0, 0.35, 0.16);
        hearthGroup.add(hearthMesh);

        // Framing Official Klei Winter Pines & Festive Tree
        const pineTex = makeDieCutTexture(pineImg, true);
        const festiveTex = makeDieCutTexture(festiveImg, true);
        disposableTextures.push(pineTex, festiveTex);
        const pineAspect = pineImg.naturalWidth / Math.max(1, pineImg.naturalHeight);
        const festAspect = festiveImg.naturalWidth / Math.max(1, festiveImg.naturalHeight);

        [
          { tex: pineTex, aspect: pineAspect, h: 4.1, x: -6.1, z: -2.2 },
          { tex: festiveTex, aspect: festAspect, h: 3.1, x: -4.4, z: -2.6 },
          { tex: pineTex, aspect: pineAspect, h: 3.9, x: 5.5, z: -2.0 },
        ].forEach((tCfg) => {
          const m = new THREE.Mesh(
            new THREE.PlaneGeometry(tCfg.h * tCfg.aspect, tCfg.h),
            new THREE.MeshStandardMaterial({
              map: tCfg.tex,
              transparent: true,
              alphaTest: 0.35,
              side: THREE.DoubleSide,
              roughness: 0.9,
            })
          );
          m.position.set(tCfg.x, tCfg.h / 2, tCfg.z);
          scene.add(m);
        });

        // All 6 Real Official Klei Landmarks
        await Promise.all(
          LANDMARK_SPECS.map(async (spec) => {
            const img = await loadImage(spec.src);
            if (disposed) return;
            const tex = makeDieCutTexture(img, true);
            disposableTextures.push(tex);
            const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);

            const grp = new THREE.Group();
            grp.position.set(spec.x, 0, spec.z);

            const mat = new THREE.MeshStandardMaterial({
              map: tex,
              transparent: true,
              alphaTest: 0.35,
              side: THREE.DoubleSide,
              roughness: 0.86,
            });
            const mesh = new THREE.Mesh(
              new THREE.PlaneGeometry(spec.height * aspect, spec.height),
              mat
            );
            mesh.position.y = spec.height / 2 + 0.04;
            mesh.userData = { landmarkDay: spec.day };
            grp.add(mesh);

            // Subtle illuminated selection halo ring on snow floor
            const ringMat = new THREE.MeshBasicMaterial({
              color: 0xf0ad42,
              transparent: true,
              opacity: 0.25,
              side: THREE.DoubleSide,
            });
            const ring = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.82, 32), ringMat);
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = 0.03;
            grp.add(ring);

            let extraPivot: THREE.Group | undefined;
            if (spec.extraSrc) {
              const exImg = await loadImage(spec.extraSrc);
              if (!disposed) {
                const exTex = makeDieCutTexture(exImg, true);
                disposableTextures.push(exTex);
                const exAspect = exImg.naturalWidth / Math.max(1, exImg.naturalHeight);
                const exMesh = new THREE.Mesh(
                  new THREE.PlaneGeometry(1.05 * exAspect, 1.05),
                  new THREE.MeshStandardMaterial({
                    map: exTex,
                    transparent: true,
                    alphaTest: 0.35,
                    side: THREE.DoubleSide,
                    roughness: 0.85,
                  })
                );
                extraPivot = new THREE.Group();
                extraPivot.position.set(0.72, 1.45, 0.16);
                extraPivot.add(exMesh);
                grp.add(extraPivot);
              }
            }

            scene.add(grp);
            landmarks.push({
              day: spec.day,
              group: grp,
              hitMesh: mesh,
              ringMat,
              extraPivot,
              baseX: spec.x,
              baseZ: spec.z,
            });
          })
        );
      } catch {
        // ignore aborted loads
      }
    })();

    // Pointer parallax & direct 3D landmark clicking
    const pointer = { nx: 0, ny: 0 };
    const mouseNdc = new THREE.Vector2();
    const raycaster = new THREE.Raycaster();

    const onMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      pointer.ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    };

    const onClick = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      mouseNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      mouseNdc.y = -(((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2);
      raycaster.setFromCamera(mouseNdc, camera);
      const hits = raycaster.intersectObjects(
        landmarks.map((l) => l.hitMesh),
        false
      );
      if (hits.length > 0) {
        const day = hits[0].object.userData.landmarkDay as number | undefined;
        if (day) onSelectDayRef.current?.(day);
      }
    };

    const onResize = () => {
      const nw = container.clientWidth || window.innerWidth;
      const nh = container.clientHeight || window.innerHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };

    renderer.domElement.addEventListener("pointerdown", onClick);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("resize", onResize);

    let rafId = 0;
    const startMs = performance.now();
    let prevMs = startMs;
    const lookTarget = new THREE.Vector3(0, 1.1, 0);

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const nowMs = performance.now();
      const dt = Math.min((nowMs - prevMs) / 1000, 0.05);
      prevMs = nowMs;
      const t = (nowMs - startMs) / 1000;

      const curDay = activeDayRef.current;
      const spec = LANDMARK_SPECS.find((s) => s.day === curDay);

      // Smoothly fly camera: left-center on desktop (clear of right card), upper-center on portrait mobile!
      const isPortrait = camera.aspect < 0.85;
      const targetCamX =
        (spec ? (isPortrait ? spec.x : spec.camX) : isPortrait ? 0 : 0.4) +
        (reducedMotion ? 0 : pointer.nx * (isPortrait ? 0.2 : 0.45));
      const targetCamY = (isPortrait ? 2.85 : 2.45) - (reducedMotion ? 0 : pointer.ny * 0.22);
      const targetCamZ = (spec ? spec.camZ : 7.6) + (isPortrait ? 2.2 : 0);

      camera.position.x = THREE.MathUtils.lerp(camera.position.x, targetCamX, dt * 3.0);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, targetCamY, dt * 3.0);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, targetCamZ, dt * 3.0);

      const lx = spec ? (isPortrait ? spec.x : spec.x + 1.05) : isPortrait ? 0 : 0.3;
      const ly = isPortrait ? 0.15 : 1.05;
      const lz = spec ? spec.z : 0.2;
      lookTarget.x = THREE.MathUtils.lerp(lookTarget.x, lx, dt * 3.4);
      lookTarget.y = THREE.MathUtils.lerp(lookTarget.y, ly, dt * 3.4);
      lookTarget.z = THREE.MathUtils.lerp(lookTarget.z, lz, dt * 3.4);
      camera.lookAt(lookTarget);

      // Animate GLSL fire & embers
      flameUniforms.uTime.value = reducedMotion ? 1.0 : t;
      fireLight.intensity = 5.8 + Math.sin(t * 11) * 1.1;

      if (!reducedMotion) {
        const eArr = emberGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < emberN; i++) {
          emberAge[i] += dt;
          if (emberAge[i] >= emberLife[i]) resetEmber(i, false);
          eArr[i * 3] += Math.sin(t * 4.5 + i) * 0.22 * dt;
          eArr[i * 3 + 1] += dt * (0.85 + (i % 4) * 0.2);
        }
        emberGeo.attributes.position.needsUpdate = true;

        const sArr = snowGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < snowN; i++) {
          sArr[i * 3] += Math.sin(t * 0.7 + i) * dt * 0.16;
          sArr[i * 3 + 1] -= dt * (0.55 + (i % 5) * 0.12);
          if (sArr[i * 3 + 1] < 0) sArr[i * 3 + 1] = 8.8;
        }
        snowGeo.attributes.position.needsUpdate = true;
      }

      // Highlight selected official Klei landmark gently
      landmarks.forEach((l) => {
        const isSel = l.day === curDay;
        const targetScale = isSel ? 1.12 : 0.94;
        const nextScale = THREE.MathUtils.lerp(l.group.scale.x, targetScale, dt * 5.0);
        l.group.scale.setScalar(nextScale);
        l.ringMat.opacity = THREE.MathUtils.lerp(l.ringMat.opacity, isSel ? 0.88 : 0.16, dt * 5.0);
        if (l.extraPivot && !reducedMotion) {
          l.extraPivot.rotation.z = Math.sin(t * 3.2) * 0.24 - 0.15;
          l.extraPivot.position.y = 1.45 + Math.sin(t * 2.4) * 0.12;
        }
      });

      renderer.render(scene, camera);
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener("pointerdown", onClick);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", onResize);
      disposableTextures.forEach((tx) => tx.dispose());
      glowTex.dispose();
      emberGeo.dispose();
      snowGeo.dispose();
      backdropGeo.dispose();
      backdropMat.dispose();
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
      aria-label="冬日寻宝盛宴 3D 官方原画雪原剧场"
    />
  );
}
