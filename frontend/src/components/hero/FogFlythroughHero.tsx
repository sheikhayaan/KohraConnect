import { type RefObject, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ChevronLeft, ChevronRight, Lock, Radio, ShieldCheck } from 'lucide-react';
import * as THREE from 'three';

interface FogFlythroughHeroProps {
  onOpenMonitor: () => void;
}

const REEL_DURATION = 9.8;

/** Smooth 0->1 ramp with cubic ease. */
function ramp(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0;
  const x = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

/** Fade-in, hold, fade-out envelope. */
function bandOpacity(t: number, inStart: number, inEnd: number, outStart: number, outEnd: number): number {
  return ramp(t, inStart, inEnd) * (1 - ramp(t, outStart, outEnd));
}

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function createFogTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(130, 172, 204, 0.28)');
    grad.addColorStop(0.45, 'rgba(46, 76, 102, 0.14)');
    grad.addColorStop(1, 'rgba(11, 22, 36, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createHeadlightTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, 'rgba(255, 228, 170, 0.0)');
    grad.addColorStop(0.75, 'rgba(255, 224, 155, 0.28)');
    grad.addColorStop(1, 'rgba(255, 240, 200, 0.72)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function canUseWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl')),
    );
  } catch {
    return false;
  }
}

const PROFILE_CARDS = [
  {
    title: 'Solo / Light',
    key: 'solo_light',
    buffer: '10 min buffer',
    sigma: 'σ = 3.0 min',
    detail: 'Quick footbridge crossing for light carry-on travel.',
    accent: 'border-sky-400/35',
    badge: 'text-sky-300',
    tilt: '-rotate-6 -translate-x-2 translate-y-2',
    hoverLift: 'hover:-translate-y-4 hover:rotate-0 hover:z-30',
  },
  {
    title: 'Luggage / Elderly',
    key: 'luggage_elderly',
    buffer: '18 min buffer',
    sigma: 'σ = 5.0 min',
    detail: 'Assisted platform transfer buffer for winter fog delays.',
    accent: 'border-emerald-400/50',
    badge: 'text-emerald-300',
    tilt: 'rotate-0 z-20 -translate-y-1',
    hoverLift: 'hover:-translate-y-5 hover:z-30',
  },
  {
    title: 'Terminal Change',
    key: 'terminal_change',
    buffer: '32 min buffer',
    sigma: 'σ = 8.0 min',
    detail: 'Cross-terminal transfer margin with wide delay variance.',
    accent: 'border-amber-400/45',
    badge: 'text-amber-300',
    tilt: 'rotate-6 translate-x-2 translate-y-2',
    hoverLift: 'hover:-translate-y-4 hover:rotate-0 hover:z-30',
  },
] as const;

const NETWORK_STATIONS = [
  { code: 'NDLS', x: -16, z: -18, color: 0x38bdf8 },
  { code: 'CNB', x: -7, z: -20, color: 0xf43f5e },
  { code: 'LKO', x: -4, z: -27, color: 0xf59e0b },
  { code: 'PRYJ', x: 1, z: -15, color: 0xf59e0b },
  { code: 'BSB', x: 8, z: -21, color: 0x10b981 },
  { code: 'PNBE', x: 17, z: -22, color: 0x38bdf8 },
] as const;

const NETWORK_LINKS: ReadonlyArray< readonly [number, number] > = [
  [0, 1],
  [0, 2],
  [1, 3],
  [1, 4],
  [1, 2],
  [2, 4],
  [3, 4],
  [4, 5],
];

export function FogFlythroughHero({ onOpenMonitor }: FogFlythroughHeroProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);

  // Beat overlay refs mutated directly in rAF (zero React re-renders per scroll frame)
  const scrollHintRef = useRef<HTMLDivElement | null>(null);
  const heroTitleRef = useRef<HTMLDivElement | null>(null);
  const signARef = useRef<HTMLDivElement | null>(null);
  const signBRef = useRef<HTMLDivElement | null>(null);
  const wallSloganRef = useRef<HTMLDivElement | null>(null);
  const fogCardRef = useRef<HTMLDivElement | null>(null);
  const profileCardsRef = useRef<HTMLDivElement | null>(null);
  const overviewRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const stationLegendRef = useRef<HTMLDivElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [webglFallback, setWebglFallback] = useState(false);
  const [activeSlide, setActiveSlide] = useState<0 | 1>(0);
  const slideManualRef = useRef(false);
  const reelTimeRef = useRef(0);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq) {
      setReducedMotion(mq.matches);
      const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      mq.addEventListener?.('change', handler);
      return () => mq.removeEventListener?.('change', handler);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (reducedMotion) return undefined;
    if (!canUseWebGL()) {
      setWebglFallback(true);
      return undefined;
    }

    const host = canvasHostRef.current;
    if (!host) return undefined;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'default',
      });
    } catch {
      setWebglFallback(true);
      return undefined;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x050b14, 1);
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(0x0b1624, 0.012);
    scene.fog = fog;
    scene.background = new THREE.Color(0x050b14);

    const camera = new THREE.PerspectiveCamera(
      52,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      260,
    );
    camera.position.set(0, 3.0, 20);

    // Lighting — cold winter ambient + directional rim + warm accent
    const hemi = new THREE.HemisphereLight(0x8bb8e8, 0x0b1320, 0.9);
    scene.add(hemi);
    const dirLight = new THREE.DirectionalLight(0xcbe5ff, 0.8);
    dirLight.position.set(12, 18, 16);
    scene.add(dirLight);

    // Track disposable resources
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const textures: THREE.Texture[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Ballast ground plane
    const ground = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(140, 240)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x08101a, roughness: 0.95, metalness: 0.08 })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.08, -50);
    scene.add(ground);

    // Gravel embankment bed
    const bed = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(5.6, 0.14, 170)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x101c2a, roughness: 0.92, metalness: 0.1 })),
    );
    bed.position.set(0, -0.02, -45);
    scene.add(bed);

    // Twin metallic steel rails
    const railMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6f94b0, metalness: 0.82, roughness: 0.3 }),
    );
    const railGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.2, 170));
    const leftRail = new THREE.Mesh(railGeo, railMat);
    leftRail.position.set(-1.35, 0.14, -45);
    const rightRail = new THREE.Mesh(railGeo, railMat);
    rightRail.position.set(1.35, 0.14, -45);
    scene.add(leftRail, rightRail);

    // Repeating timber sleepers via InstancedMesh (1 draw call!)
    const sleeperCount = 120;
    const sleeperGeo = trackGeo(new THREE.BoxGeometry(3.4, 0.08, 0.28));
    const sleeperMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1a2736, roughness: 0.9, metalness: 0.1 }),
    );
    const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < sleeperCount; i += 1) {
      dummy.position.set(0, 0.05, 34 - i * 1.35);
      dummy.updateMatrix();
      sleepers.setMatrixAt(i, dummy.matrix);
    }
    sleepers.instanceMatrix.needsUpdate = true;
    scene.add(sleepers);

    // Overhead steel catenary gantries + beacon lights
    const steelMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e3a4c, metalness: 0.65, roughness: 0.45 }),
    );
    const pillarGeo = trackGeo(new THREE.BoxGeometry(0.24, 7.6, 0.24));
    const crossGeo = trackGeo(new THREE.BoxGeometry(9.4, 0.22, 0.22));
    const beaconGeo = trackGeo(new THREE.SphereGeometry(0.13, 8, 8));
    const cyanBeaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    const amberBeaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xf59e0b }));

    for (let i = 0; i < 8; i += 1) {
      const z = 14 - i * 16;
      const g = new THREE.Group();
      const lp = new THREE.Mesh(pillarGeo, steelMat);
      lp.position.set(-4.5, 3.8, 0);
      const rp = new THREE.Mesh(pillarGeo, steelMat);
      rp.position.set(4.5, 3.8, 0);
      const cross = new THREE.Mesh(crossGeo, steelMat);
      cross.position.set(0, 7.2, 0);
      const beacon = new THREE.Mesh(beaconGeo, i % 2 === 0 ? cyanBeaconMat : amberBeaconMat);
      beacon.position.set(0, 7.45, 0.14);
      g.add(lp, rp, cross, beacon);
      g.position.z = z;
      scene.add(g);
    }

    // Overhead contact wire
    const wire = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.03, 0.03, 170)),
      trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 })),
    );
    wire.position.set(0, 6.45, -45);
    scene.add(wire);

    // Signal gantry light (shifts emerald -> amber -> crimson with T)
    const signalGroup = new THREE.Group();
    const signalPole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 5.2, 0.18)), steelMat);
    signalPole.position.set(3.2, 2.6, -12);
    const signalBox = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.65, 1.3, 0.4)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x0c141d, metalness: 0.4, roughness: 0.6 })),
    );
    signalBox.position.set(3.2, 4.9, -11.9);
    const signalBulbMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x10b981 }));
    const signalBulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.24, 12, 12)), signalBulbMat);
    signalBulb.position.set(3.2, 4.9, -11.65);
    const signalGlow = new THREE.PointLight(0x10b981, 8, 22, 1.6);
    signalGlow.position.set(3.2, 4.9, -11.0);
    signalGroup.add(signalPole, signalBox, signalBulb, signalGlow);
    scene.add(signalGroup);

    // Minimalist passing train silhouette with dual warm headlight cones
    const trainGroup = new THREE.Group();
    const trainBodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x0d1722, metalness: 0.55, roughness: 0.42 }),
    );
    const loco = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.5, 3.1, 14)), trainBodyMat);
    loco.position.set(0, 1.75, 0);
    const stripe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.56, 0.16, 13.8)),
      trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 })),
    );
    stripe.position.set(0, 1.65, 0);
    trainGroup.add(loco, stripe);

    const hlTex = createHeadlightTexture();
    textures.push(hlTex);
    const coneGeo = trackGeo(new THREE.ConeGeometry(2.4, 18, 16, 1, true));
    const coneMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: hlTex,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const leftCone = new THREE.Mesh(coneGeo, coneMat);
    leftCone.rotation.x = Math.PI / 2;
    leftCone.position.set(-0.7, 1.3, 16.0);
    const rightCone = new THREE.Mesh(coneGeo, coneMat);
    rightCone.rotation.x = Math.PI / 2;
    rightCone.position.set(0.7, 1.3, 16.0);
    const bulbMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
    const bulbL = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.16, 8, 8)), bulbMat);
    bulbL.position.set(-0.7, 1.3, 7.05);
    const bulbR = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.16, 8, 8)), bulbMat);
    bulbR.position.set(0.7, 1.3, 7.05);
    trainGroup.add(leftCone, rightCone, bulbL, bulbR);
    trainGroup.position.set(0, 0, -56);
    scene.add(trainGroup);

    // Drifting volumetric fog patches (28 GPU-light sprites sharing 1 canvas texture)
    const fogTex = createFogTexture();
    textures.push(fogTex);
    const fogSprites: Array<{ sprite: THREE.Sprite; baseX: number; speed: number; phase: number; baseOpacity: number }> = [];
    for (let i = 0; i < 28; i += 1) {
      const baseOpacity = 0.22 + (i % 5) * 0.06;
      const mat = trackMat(
        new THREE.SpriteMaterial({
          map: fogTex,
          transparent: true,
          opacity: baseOpacity,
          depthWrite: false,
        }),
      );
      const sprite = new THREE.Sprite(mat);
      const baseX = ((i * 7) % 28) - 14;
      const y = 1.6 + (i % 4) * 1.9;
      const z = 14 - i * 3.1;
      const scale = 11 + (i % 5) * 3.5;
      sprite.position.set(baseX, y, z);
      sprite.scale.set(scale * 1.5, scale * 0.72, 1);
      scene.add(sprite);
      fogSprites.push({ sprite, baseX, speed: 0.25 + (i % 4) * 0.09, phase: i * 0.9, baseOpacity });
    }

    // Overhead rail-network cutaway (6 real Open-Meteo stations + glowing arcs)
    const networkGroup = new THREE.Group();
    networkGroup.position.set(0, 9.5, 0);
    const stationNodeGeo = trackGeo(new THREE.SphereGeometry(0.55, 14, 14));
    const stationRingGeo = trackGeo(new THREE.RingGeometry(0.85, 1.05, 24));
    NETWORK_STATIONS.forEach((st) => {
      const nodeMat = trackMat(
        new THREE.MeshBasicMaterial({ color: st.color, transparent: true, opacity: 0.95 }),
      );
      const ringMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: st.color,
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
        }),
      );
      const node = new THREE.Mesh(stationNodeGeo, nodeMat);
      node.position.set(st.x, 0, st.z);
      const ring = new THREE.Mesh(stationRingGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(st.x, -0.05, st.z);
      networkGroup.add(node, ring);
    });

    NETWORK_LINKS.forEach(([aIdx, bIdx]) => {
      const a = NETWORK_STATIONS[aIdx];
      const b = NETWORK_STATIONS[bIdx];
      if (!a || !b) return;
      const midX = (a.x + b.x) / 2;
      const midZ = (a.z + b.z) / 2;
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(a.x, 0, a.z),
        new THREE.Vector3(midX, 3.2, midZ),
        new THREE.Vector3(b.x, 0, b.z),
      );
      const tubeGeo = trackGeo(new THREE.TubeGeometry(curve, 24, 0.1, 6, false));
      const tubeMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      networkGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
    });
    scene.add(networkGroup);

    // Colors for signal transition
    const cGreen = new THREE.Color(0x10b981);
    const cAmber = new THREE.Color(0xf59e0b);
    const cRed = new THREE.Color(0xef4444);
    const tmpColor = new THREE.Color();

    let targetP = 0;
    let smoothP = 0;
    let lastNow = performance.now();
    let elapsed = 0;
    let rafId = 0;

    const readScrollTarget = () => {
      const track = trackRef.current;
      if (!track) return;
      const scrollable = Math.max(1, track.offsetHeight - window.innerHeight);
      const raw = window.scrollY - track.offsetTop;
      targetP = Math.max(0, Math.min(1, raw / scrollable));
    };

    const onResize = () => {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(w, h);
    };

    const setElBeat = (el: HTMLElement | null, opacity: number, translateY = 0, scale = 1, interactive = false) => {
      if (!el) return;
      const clamped = Math.max(0, Math.min(1, opacity));
      el.style.opacity = clamped.toFixed(3);
      el.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      el.style.pointerEvents = interactive && clamped > 0.2 ? 'auto' : 'none';
      el.style.visibility = clamped > 0.01 ? 'visible' : 'hidden';
    };

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      elapsed += dt;

      smoothP += (targetP - smoothP) * (1 - Math.exp(-dt * 7));
      const T = smoothP * REEL_DURATION;
      reelTimeRef.current = T;

      // Update top subtle progress bar
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${smoothP.toFixed(4)})`;
      }

      // Camera path: low corridor fly-in -> slow pass -> rise into overhead network cutaway
      const diveK = ramp(T, 0, 7.0);
      const liftK = ramp(T, 6.8, 9.5);
      const camZ = lerp(20, -24, diveK) + lerp(0, 14, liftK);
      const camY = lerp(2.8, 2.2, diveK) + lerp(0, 29, liftK);
      const camX = Math.sin(T * 0.45) * lerp(0.4, 1.4, diveK) * (1 - liftK * 0.6);
      camera.position.set(camX, camY, camZ);

      const lookX = lerp(0, 0, liftK);
      const lookY = lerp(2.4, 1.8, diveK) + lerp(0, 7.2, liftK);
      const lookZ = lerp(-24, -40, diveK) + lerp(0, 19, liftK);
      camera.lookAt(lookX, lookY, lookZ);

      // FogExp2 density: 0.012 -> 0.045 near T=5.0s -> 0.016 at T>=7.6s
      if (T < 5.0) {
        fog.density = lerp(0.012, 0.045, ramp(T, 0.4, 4.9));
      } else {
        fog.density = lerp(0.045, 0.016, ramp(T, 5.2, 7.8));
      }

      // Signal light color transition: emerald -> amber -> crimson
      if (T < 2.5) {
        tmpColor.copy(cGreen);
      } else if (T < 4.5) {
        tmpColor.copy(cGreen).lerp(cAmber, ramp(T, 2.5, 4.2));
      } else {
        tmpColor.copy(cAmber).lerp(cRed, ramp(T, 4.5, 5.6));
      }
      signalBulbMat.color.copy(tmpColor);
      signalGlow.color.copy(tmpColor);

      // Train silhouette slides slowly through mist
      trainGroup.position.z = lerp(-62, -2, ramp(T, 0.6, 6.8));

      // Fade overhead network up cleanly after T=6.6s
      const netVis = ramp(T, 6.4, 8.2);
      networkGroup.visible = netVis > 0.02;
      networkGroup.position.y = lerp(6, 10, netVis);

      // Drift volumetric fog sprites laterally
      for (let i = 0; i < fogSprites.length; i += 1) {
        const fs = fogSprites[i];
        if (!fs) continue;
        fs.sprite.position.x = fs.baseX + Math.sin(elapsed * fs.speed + fs.phase) * 3.8;
        const densityBoost = T < 5.5 ? lerp(0.65, 1.25, ramp(T, 1.2, 5.0)) : lerp(1.25, 0.45, ramp(T, 5.8, 8.5));
        (fs.sprite.material as THREE.SpriteMaterial).opacity = Math.min(0.65, fs.baseOpacity * densityBoost);
      }

      // Screen-space UI choreography beats
      setElBeat(scrollHintRef.current, 1 - ramp(T, 0.25, 1.1), lerp(0, 14, ramp(T, 0.25, 1.1)), 1, false);

      const heroOp = 1 - ramp(T, 0.85, 1.85);
      if (heroTitleRef.current) {
        heroTitleRef.current.style.opacity = heroOp.toFixed(3);
        heroTitleRef.current.style.visibility = heroOp > 0.01 ? 'visible' : 'hidden';
        heroTitleRef.current.style.transform = `perspective(1400px) rotateY(14deg) rotateZ(-2deg) translate3d(0, ${(-ramp(T, 0.6, 1.85) * 38).toFixed(1)}px, 0) scale(${(1 + ramp(T, 0.6, 1.85) * 0.08).toFixed(3)})`;
      }

      setElBeat(signARef.current, bandOpacity(T, 0.05, 0.55, 1.35, 1.85), lerp(18, -22, ramp(T, 0, 1.85)));
      setElBeat(signBRef.current, bandOpacity(T, 1.5, 2.05, 2.9, 3.45), lerp(24, -22, ramp(T, 1.5, 3.45)));
      setElBeat(wallSloganRef.current, bandOpacity(T, 3.25, 3.9, 5.85, 6.5), lerp(22, -16, ramp(T, 3.25, 6.5)));
      setElBeat(fogCardRef.current, bandOpacity(T, 3.85, 4.45, 5.65, 6.25), lerp(26, -12, ramp(T, 3.85, 6.25)), 1, true);
      setElBeat(profileCardsRef.current, bandOpacity(T, 6.05, 6.55, 7.35, 7.85), lerp(28, -14, ramp(T, 6.05, 7.85)), 1, true);
      setElBeat(overviewRef.current, ramp(T, 7.65, 8.25), lerp(26, 0, ramp(T, 7.65, 8.25)), 1, true);
      setElBeat(stationLegendRef.current, ramp(T, 7.35, 8.15), lerp(12, 0, ramp(T, 7.35, 8.15)));

      // Auto-select slide 1/2 smoothly by scroll unless user clicked chevrons
      if (T >= 8.6 && !slideManualRef.current) {
        setActiveSlide((prev) => (prev === 1 ? prev : 1));
      } else if (T < 8.4 && !slideManualRef.current) {
        setActiveSlide((prev) => (prev === 0 ? prev : 0));
      }

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    readScrollTarget();
    window.addEventListener('scroll', readScrollTarget, { passive: true });
    window.addEventListener('resize', onResize);
    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', readScrollTarget);
      window.removeEventListener('resize', onResize);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [reducedMotion]);

  // Crisp static fallback for prefers-reduced-motion or missing WebGL
  if (reducedMotion || webglFallback) {
    return (
      <div
        data-testid="fog-flythrough-hero"
        data-fallback-mode={reducedMotion ? 'reduced-motion' : 'no-webgl'}
        className="relative min-h-screen overflow-hidden bg-[#050b14] text-slate-100"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 80% 60% at 25% 20%, rgba(56,189,248,0.18), transparent 65%), radial-gradient(ellipse 70% 55% at 80% 75%, rgba(16,185,129,0.14), transparent 70%), linear-gradient(180deg, #050b14 0%, #0b1624 55%, #050b14 100%)',
          }}
        />
        <HeroNav onOpenMonitor={onOpenMonitor} progressBarRef={null} />
        <main className="relative z-10 mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-8 px-6 pt-24 pb-16">
          <div className="space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-sky-400/35 bg-sky-500/10 px-3 py-1 font-mono text-[11px] tracking-wider text-sky-300 uppercase">
              Fog Mode · Winter Hacks 2026
            </span>
            <h1 className="text-5xl font-black tracking-tight text-white uppercase sm:text-7xl">
              Fog breaks trains.
              <span className="block text-sky-300">Never blind.</span>
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
              Freshness-aware Bayesian risk engine predicting two-leg Indian Railways connection survival across NDLS, CNB, LKO, PRYJ, BSB, and PNBE — with duplicate-proof AWS SNS alerts.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={onOpenMonitor}
              className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 px-6 py-3 text-sm font-bold text-slate-950 shadow-[0_0_28px_rgba(56,189,248,0.4)] transition-transform hover:scale-[1.02]"
            >
              <span>Open Live Monitor</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div
      ref={trackRef}
      data-testid="fog-flythrough-hero"
      className="relative h-[600vh] w-full bg-[#050b14] text-slate-100"
    >
      <HeroNav onOpenMonitor={onOpenMonitor} progressBarRef={progressBarRef} />

      {/* Pinned 100vw x 100vh stage */}
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <div ref={canvasHostRef} className="absolute inset-0" aria-hidden="true" />

        {/* Subtle dark edge vignette so foreground copy always stays razor sharp */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 85% 75% at 50% 50%, transparent 40%, rgba(5,11,20,0.68) 100%)',
          }}
        />

        {/* Hero Title (T=0-1.8s) */}
        <div
          ref={heroTitleRef}
          className="pointer-events-none absolute inset-x-4 top-[18vh] z-20 mx-auto max-w-5xl px-2 sm:inset-x-10"
          style={{ transformOrigin: 'left center' }}
        >
          <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.28em] text-sky-300 uppercase">
            North India Winter Rail Corridor
          </p>
          <h1 className="text-[clamp(2.7rem,8.5vw,6.8rem)] leading-[0.88] font-black tracking-tighter text-white uppercase drop-shadow-[0_14px_34px_rgba(0,0,0,0.75)]">
            FOG
            <br />
            <span className="text-sky-300">BREAKS</span>
            <br />
            TRAINS.
          </h1>
        </div>

        {/* Sign A (T=0-1.8s) */}
        <div
          ref={signARef}
          className="pointer-events-none absolute right-5 bottom-[20vh] z-20 rounded-xl border border-sky-400/35 bg-[#07111e]/75 px-4 py-3 text-right backdrop-blur-md sm:right-12"
          style={{ opacity: 0 }}
        >
          <p className="font-mono text-xs font-bold tracking-[0.22em] text-white uppercase">
            KOHRACONNECT
          </p>
          <p className="mt-0.5 font-mono text-[10px] tracking-[0.2em] text-sky-300 uppercase">
            FOG MODE
          </p>
        </div>

        {/* Sign B (T=1.5-3.4s) */}
        <div
          ref={signBRef}
          className="pointer-events-none absolute inset-x-4 top-[30vh] z-20 mx-auto max-w-md rounded-2xl border border-amber-400/40 bg-[#0b1523]/78 px-6 py-4 text-center backdrop-blur-md"
          style={{ opacity: 0 }}
        >
          <p className="font-mono text-xs font-bold tracking-[0.24em] text-amber-300 uppercase">
            80M VISIBILITY
          </p>
          <p className="mt-1 text-2xl font-black tracking-tight text-white uppercase sm:text-3xl">
            DELAYS COMPOUND.
          </p>
        </div>

        {/* Wall Slogan (T=3.3-6.5s, right side) */}
        <div
          ref={wallSloganRef}
          className="pointer-events-none absolute right-5 top-[22vh] z-20 text-right sm:right-12"
          style={{ opacity: 0 }}
        >
          <p className="text-[clamp(2.4rem,6.8vw,5.4rem)] leading-[0.9] font-black tracking-tighter text-white/95 uppercase drop-shadow-[0_10px_28px_rgba(0,0,0,0.85)]">
            NEVER
            <br />
            <span className="text-emerald-300">BLIND.</span>
          </p>
        </div>

        {/* Glass Fog Card (T=3.9-6.2s, left side) */}
        <div
          ref={fogCardRef}
          className="group absolute left-4 top-[34vh] z-20 w-[min(92vw,370px)] rounded-2xl border border-rose-400/35 bg-[#0c1624]/82 p-5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)] backdrop-blur-md transition-transform duration-300 hover:-translate-y-1 sm:left-10"
          style={{ opacity: 0, pointerEvents: 'none' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold tracking-wider text-white">
              NDLS → CNB → BSB
            </span>
            <span className="rounded-full border border-rose-400/45 bg-rose-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-rose-300">
              RED
            </span>
          </div>
          <p className="mt-2 font-mono text-xs text-amber-200 tabular-nums">
            80m visibility · +52 min delay · RED
          </p>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            Freshness-aware Bayesian risk engine fires once per crisis.
          </p>
          <div className="mt-3 overflow-hidden rounded-lg border border-white/10 bg-slate-950/65 px-3 py-2 font-mono text-[11px] text-emerald-300 transition-all duration-300 group-hover:border-emerald-400/40 group-hover:bg-emerald-950/30">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              DynamoDB Lock · SNS Alert
            </span>
          </div>
        </div>

        {/* 3 Fanned Transfer Profile Cards (T=6.1-7.8s) */}
        <div
          ref={profileCardsRef}
          className="absolute inset-x-4 bottom-[15vh] z-20 mx-auto max-w-3xl"
          style={{ opacity: 0, pointerEvents: 'none' }}
        >
          <p className="mb-4 text-center font-mono text-[11px] font-semibold tracking-[0.22em] text-sky-300 uppercase">
            Calibrated Transfer Profiles
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-2">
            {PROFILE_CARDS.map((card) => (
              <div
                key={card.key}
                className={`rounded-2xl border ${card.accent} bg-[#0b1523]/84 p-4 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)] backdrop-blur-md transition-all duration-300 ${card.tilt} ${card.hoverLift}`}
              >
                <p className={`font-mono text-[10px] font-semibold tracking-wider uppercase ${card.badge}`}>
                  {card.sigma}
                </p>
                <h3 className="mt-1 text-base font-bold text-white">{card.title}</h3>
                <p className="mt-0.5 font-mono text-xs font-semibold text-slate-200 tabular-nums">
                  {card.buffer}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{card.detail}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Overhead 6-station legend (T>=7.35s) */}
        <div
          ref={stationLegendRef}
          className="pointer-events-none absolute top-[11vh] right-4 left-4 z-20 mx-auto flex max-w-3xl flex-wrap justify-center gap-2"
          style={{ opacity: 0 }}
        >
          {NETWORK_STATIONS.map((st) => (
            <span
              key={st.code}
              className="rounded-full border border-sky-400/30 bg-[#07111e]/78 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-200 backdrop-blur-sm"
            >
              {st.code}
            </span>
          ))}
        </div>

        {/* 2 Overview Slides (T=7.7-9.8s) */}
        <div
          ref={overviewRef}
          className="absolute inset-x-4 bottom-[9vh] z-30 mx-auto max-w-2xl"
          style={{ opacity: 0, pointerEvents: 'none' }}
        >
          <div className="rounded-2xl border border-white/15 bg-[#07111e]/82 p-6 text-center shadow-[0_24px_64px_-20px_rgba(0,0,0,0.92)] backdrop-blur-md">
            {activeSlide === 0 ? (
              <div className="space-y-4">
                <p className="font-mono text-[11px] font-semibold tracking-[0.24em] text-sky-300 uppercase">
                  6 Live Stations · 11 Curated Corridors
                </p>
                <h2 className="text-3xl font-black tracking-tight text-white uppercase sm:text-4xl">
                  TRACK BEFORE IT BREAKS.
                </h2>
                <button
                  type="button"
                  onClick={onOpenMonitor}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-sky-300/70 bg-transparent px-6 py-2.5 text-sm font-semibold text-sky-200 transition-colors hover:bg-sky-400/15 hover:text-white"
                >
                  <span>Open Live Monitor</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-[0.2em] text-emerald-300 uppercase">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  Live irctc.dev + Open-Meteo on AWS
                </p>
                <h2 className="text-3xl font-black tracking-tight text-white uppercase sm:text-4xl">
                  EVENT-DRIVEN PRECISION
                </h2>
                <button
                  type="button"
                  onClick={onOpenMonitor}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 px-6 py-2.5 text-sm font-bold text-slate-950 shadow-[0_0_24px_rgba(16,185,129,0.4)] transition-transform hover:scale-[1.03]"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Open Live Monitor</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Prev / Next + 2 Progress Dots */}
            <div className="mt-5 flex items-center justify-center gap-4">
              <button
                type="button"
                aria-label="Previous slide"
                onClick={() => {
                  slideManualRef.current = true;
                  setActiveSlide(0);
                }}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-200 transition-colors hover:border-sky-400/50 hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="flex items-center gap-2">
                {[0, 1].map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`Slide ${idx + 1}`}
                    onClick={() => {
                      slideManualRef.current = true;
                      setActiveSlide(idx as 0 | 1);
                    }}
                    className={`h-2 cursor-pointer rounded-full transition-all ${
                      activeSlide === idx ? 'w-6 bg-sky-300' : 'w-2 bg-slate-500'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                aria-label="Next slide"
                onClick={() => {
                  slideManualRef.current = true;
                  setActiveSlide(1);
                }}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-200 transition-colors hover:border-sky-400/50 hover:text-white"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Initial Scroll Hint */}
        <div
          ref={scrollHintRef}
          className="pointer-events-none absolute inset-x-0 bottom-7 z-20 flex flex-col items-center gap-1.5 text-center"
        >
          <span className="font-mono text-[11px] font-medium tracking-[0.2em] text-slate-300 uppercase">
            Scroll to enter the fog belt
          </span>
          <ArrowDown className="h-4 w-4 animate-bounce text-sky-300" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

function HeroNav({
  onOpenMonitor,
  progressBarRef,
}: {
  onOpenMonitor: () => void;
  progressBarRef: RefObject<HTMLDivElement> | null;
}) {
  return (
    <header className="fixed inset-x-0 top-0 z-40 border-b border-white/10 bg-[#050b14]/70 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="font-mono text-base font-black tracking-tight uppercase">
            <span className="text-white">KOHRA</span>
            <span className="text-sky-400">CONNECT</span>
          </span>
          <span className="hidden rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 font-mono text-[10px] text-slate-300 sm:inline-flex">
            Winter Hacks 2026
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenMonitor}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 px-4 py-1.5 text-xs font-bold text-slate-950 shadow-[0_0_20px_rgba(56,189,248,0.35)] transition-transform hover:scale-[1.03]"
        >
          <span>Open Live Monitor</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {progressBarRef && (
        <div className="h-[2px] w-full bg-white/5">
          <div
            ref={progressBarRef}
            className="h-full w-full origin-left bg-gradient-to-r from-emerald-400 via-amber-400 to-sky-400"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      )}
    </header>
  );
}
