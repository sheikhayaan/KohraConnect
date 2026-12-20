import { type RefObject, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Lock,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import * as THREE from 'three';
import {
  INDIA_CORRIDOR_LINKS,
  INDIA_OUTLINE_LATLON,
  INDIA_STATIONS,
  projectLatLon,
  projectLatLonToShape,
} from './indiaOutline';

interface FogFlythroughHeroProps {
  onOpenMonitor: () => void;
}

const REEL_DURATION = 9.8;
const RAIL_GAUGE_HALF = 0.88; // Broad-gauge scaled spacing relative to 2.9u coach width
const RAIL_TOP_Y = 0.36; // Ground=0, bed=0.08, sleeper top=0.16, rail top=0.36
const WHEEL_RADIUS = 0.42;
const WHEEL_CENTER_Y = RAIL_TOP_Y + WHEEL_RADIUS; // 0.78 -> exact contact on rail head
const CONTACT_WIRE_Y = 5.45; // Pantograph collector touches this exact height

/** Smooth 0->1 ramp with cubic ease. */
function ramp(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0;
  const x = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

/** Fade-in, hold, fade-out envelope. */
function bandOpacity(
  t: number,
  inStart: number,
  inEnd: number,
  outStart: number,
  outEnd: number,
): number {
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
    const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(176, 212, 240, 0.44)');
    grad.addColorStop(0.42, 'rgba(72, 118, 156, 0.24)');
    grad.addColorStop(0.75, 'rgba(20, 42, 66, 0.08)');
    grad.addColorStop(1, 'rgba(12, 29, 48, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createGlowSpriteTexture(innerRgba: string, midRgba: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, innerRgba);
    grad.addColorStop(0.35, midRgba);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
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
    grad.addColorStop(0, 'rgba(255, 224, 150, 0.0)');
    grad.addColorStop(0.58, 'rgba(255, 228, 165, 0.34)');
    grad.addColorStop(1, 'rgba(255, 248, 222, 0.96)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Procedural gravel ballast texture (deterministic pseudo-random speckles). */
function createBallastTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#182433';
    ctx.fillRect(0, 0, size, size);
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 2400; i += 1) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1 + rand() * 2.4;
      const shade = Math.floor(24 + rand() * 58);
      ctx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 18})`;
      ctx.fillRect(x, y, r, r);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 42);
  tex.needsUpdate = true;
  return tex;
}

/** Procedural brushed stainless/slate LHB coach side with crimson stripe & glowing amber windows. */
function createLhbCoachTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Brushed steel-slate upper body
    const bodyGrad = ctx.createLinearGradient(0, 0, 0, h);
    bodyGrad.addColorStop(0, '#cfdbe8');
    bodyGrad.addColorStop(0.55, '#9fb1c4');
    bodyGrad.addColorStop(0.82, '#5a6b7e');
    bodyGrad.addColorStop(1, '#263445');
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle roof trim shadow
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 0, w, 14);

    // Authentic crimson LHB waist stripe
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 88, w, 24);
    ctx.fillStyle = '#991b1b';
    ctx.fillRect(0, 112, w, 4);

    // Crisp KohraConnect cyan accent pinstripe
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, 83, w, 4);

    // End vestibule doors
    const drawDoor = (dx: number) => {
      ctx.fillStyle = '#334155';
      ctx.fillRect(dx, 24, 28, 128);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 2;
      ctx.strokeRect(dx + 2, 26, 24, 124);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(dx + 8, 42, 12, 26);
    };
    drawDoor(10);
    drawDoor(w - 38);

    // 7 recessed glowing warm-amber passenger windows
    for (let i = 0; i < 7; i += 1) {
      const wx = 58 + i * 57;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(wx - 2, 34, 42, 36);
      const winGrad = ctx.createLinearGradient(0, 36, 0, 68);
      winGrad.addColorStop(0, '#fde68a');
      winGrad.addColorStop(0.55, '#f59e0b');
      winGrad.addColorStop(1, '#b45309');
      ctx.fillStyle = winGrad;
      ctx.fillRect(wx + 2, 38, 34, 28);
      // Window glass reflection bar
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(wx + 6, 40, 8, 24);
    }

    // Panel seam lines
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    for (let x = 48; x < w - 40; x += 57) {
      ctx.fillRect(x, 16, 1, 138);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function probeWebGL(): { ok: boolean; reason?: string } {
  if (typeof window === 'undefined' || !window.WebGLRenderingContext) {
    return { ok: false, reason: 'WebGLRenderingContext is unavailable in this environment.' };
  }
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      return { ok: false, reason: 'Browser returned null for both webgl2 and webgl contexts.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

const PROFILE_CARDS = [
  {
    title: 'Solo / Light',
    key: 'solo_light',
    buffer: '10 min buffer',
    sigma: 'σ = 3.0 min',
    detail: 'Quick footbridge crossing for light carry-on travel.',
    accent: 'border-sky-400/40',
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
    accent: 'border-emerald-400/55',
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
    accent: 'border-amber-400/50',
    badge: 'text-amber-300',
    tilt: 'rotate-6 translate-x-2 translate-y-2',
    hoverLift: 'hover:-translate-y-4 hover:rotate-0 hover:z-30',
  },
] as const;

export function FogFlythroughHero({ onOpenMonitor }: FogFlythroughHeroProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);

  // Beat overlay refs mutated directly inside rAF (zero React re-renders per scroll frame)
  const scrollHintRef = useRef<HTMLDivElement | null>(null);
  const heroTitleRef = useRef<HTMLDivElement | null>(null);
  const signARef = useRef<HTMLDivElement | null>(null);
  const signBRef = useRef<HTMLDivElement | null>(null);
  const wallSloganRef = useRef<HTMLDivElement | null>(null);
  const fogCardRef = useRef<HTMLDivElement | null>(null);
  const profileCardsRef = useRef<HTMLDivElement | null>(null);
  const overviewRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const stationLabelLayerRef = useRef<HTMLDivElement | null>(null);
  const stationLabelRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const reducedMotionRef = useRef(false);
  const [webglFallback, setWebglFallback] = useState(false);
  const [activeSlide, setActiveSlide] = useState<0 | 1>(0);
  const slideManualRef = useRef(false);

  // Track prefers-reduced-motion ONLY to disable inertial lag & slow ambient drift —
  // NEVER disable the 3D WebGL canvas, rails, train, fog, or India map!
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq) {
      reducedMotionRef.current = mq.matches;
      const handler = (e: MediaQueryListEvent) => {
        reducedMotionRef.current = e.matches;
      };
      mq.addEventListener?.('change', handler);
      return () => mq.removeEventListener?.('change', handler);
    }
    return undefined;
  }, []);

  useEffect(() => {
    const probe = probeWebGL();
    if (!probe.ok) {
      console.warn('[KohraConnect] WebGL unavailable, using CSS fallback:', probe.reason);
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
    } catch (err) {
      console.warn(
        '[KohraConnect] Three.js WebGLRenderer failed to initialize:',
        err instanceof Error ? err.message : String(err),
      );
      setWebglFallback(true);
      return undefined;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x0c1d30, 1);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(0x0c1d30, 0.011);
    scene.fog = fog;
    scene.background = new THREE.Color(0x0c1d30);

    const camera = new THREE.PerspectiveCamera(
      52,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      300,
    );
    camera.position.set(1.6, 2.8, 19);

    // Rich winter-night lighting
    const hemi = new THREE.HemisphereLight(0xc2e0ff, 0x162436, 1.35);
    scene.add(hemi);
    const dirLight = new THREE.DirectionalLight(0xeef6ff, 1.35);
    dirLight.position.set(12, 20, 22);
    scene.add(dirLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
    rimLight.position.set(-14, 12, -24);
    scene.add(rimLight);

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
    const trackTex = <T extends THREE.Texture>(t: T): T => {
      textures.push(t);
      return t;
    };

    // ---------------- CORRIDOR GROUP (fades cleanly on overhead India transition) ----------------
    const corridorGroup = new THREE.Group();
    scene.add(corridorGroup);

    // Horizon mist vanishing-point glow
    const horizonTex = trackTex(
      createGlowSpriteTexture('rgba(96, 178, 232, 0.42)', 'rgba(32, 78, 118, 0.22)'),
    );
    const horizonGlow = new THREE.Sprite(
      trackMat(
        new THREE.SpriteMaterial({
          map: horizonTex,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          fog: false,
        }),
      ),
    );
    horizonGlow.position.set(0, 4.6, -86);
    horizonGlow.scale.set(100, 48, 1);
    corridorGroup.add(horizonGlow);

    // Ground plane
    const ground = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(200, 260)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x091320, roughness: 0.94, metalness: 0.08 })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.02, -52);
    corridorGroup.add(ground);

    // Procedural gravel ballast track bed
    const ballastTex = trackTex(createBallastTexture());
    const bed = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(5.2, 0.16, 190)),
      trackMat(
        new THREE.MeshStandardMaterial({
          map: ballastTex,
          roughness: 0.95,
          metalness: 0.06,
        }),
      ),
    );
    bed.position.set(0, 0.0, -48);
    corridorGroup.add(bed);

    // Concrete sleepers (InstancedMesh: top at y = 0.16)
    const sleeperCount = 152;
    const sleeperGeo = trackGeo(new THREE.BoxGeometry(3.2, 0.1, 0.34));
    const sleeperMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.88, metalness: 0.1 }),
    );
    const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < sleeperCount; i += 1) {
      dummy.position.set(0, 0.11, 38 - i * 1.24);
      dummy.updateMatrix();
      sleepers.setMatrixAt(i, dummy.matrix);
    }
    sleepers.instanceMatrix.needsUpdate = true;
    corridorGroup.add(sleepers);

    // Twin broad-gauge steel rail heads (centered y=0.26, height=0.20 => rail top y=0.36)
    const railMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2d8eb,
        emissive: 0x183047,
        emissiveIntensity: 0.45,
        metalness: 0.9,
        roughness: 0.22,
      }),
    );
    const railGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.2, 190));
    const leftRail = new THREE.Mesh(railGeo, railMat);
    leftRail.position.set(-RAIL_GAUGE_HALF, 0.26, -48);
    const rightRail = new THREE.Mesh(railGeo, railMat);
    rightRail.position.set(RAIL_GAUGE_HALF, 0.26, -48);
    corridorGroup.add(leftRail, rightRail);

    // H-beam steel overhead mast portals + insulator discs + sagging 25 kV catenary wire
    const steelMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3f647d, metalness: 0.72, roughness: 0.38 }),
    );
    const insulatorMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.35, metalness: 0.2 }),
    );
    const mastPostGeo = trackGeo(new THREE.BoxGeometry(0.24, 7.6, 0.24));
    const mastFlangeGeo = trackGeo(new THREE.BoxGeometry(0.36, 7.6, 0.06));
    const crossBeamGeo = trackGeo(new THREE.BoxGeometry(8.8, 0.22, 0.22));
    const braceGeo = trackGeo(new THREE.BoxGeometry(1.5, 0.1, 0.1));
    const insulatorGeo = trackGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 8));
    const beaconGeo = trackGeo(new THREE.SphereGeometry(0.14, 8, 8));
    const cyanBeaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
    const amberBeaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfbbf24 }));

    const portalZs: number[] = [];
    const portalItems: Array<{ group: THREE.Group; baseZ: number; beaconMat: THREE.MeshBasicMaterial; phase: number }> = [];
    for (let i = 0; i < 10; i += 1) {
      const z = 14 - i * 16;
      portalZs.push(z);
      const portal = new THREE.Group();
      // Left & right H-beam masts
      for (const side of [-1, 1]) {
        const px = side * 4.2;
        const web = new THREE.Mesh(mastPostGeo, steelMat);
        web.position.set(px, 3.8, 0);
        const f1 = new THREE.Mesh(mastFlangeGeo, steelMat);
        f1.position.set(px, 3.8, 0.12);
        const f2 = new THREE.Mesh(mastFlangeGeo, steelMat);
        f2.position.set(px, 3.8, -0.12);
        const brace = new THREE.Mesh(braceGeo, steelMat);
        brace.position.set(side * 3.55, 6.25, 0);
        brace.rotation.z = side * -Math.PI / 4;
        portal.add(web, f1, f2, brace);
      }
      const cross = new THREE.Mesh(crossBeamGeo, steelMat);
      cross.position.set(0, 6.9, 0);
      // Ceramic insulator discs suspending 25 kV catenary
      const ins = new THREE.Mesh(insulatorGeo, insulatorMat);
      ins.position.set(0, 6.55, 0);
      const ins2 = new THREE.Mesh(insulatorGeo, insulatorMat);
      ins2.position.set(0, 5.72, 0);
      const beaconMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? 0x38bdf8 : 0xfbbf24,
          transparent: true,
          opacity: 0.9,
        }),
      );
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(0, 7.18, 0.16);
      portal.add(cross, ins, ins2, beacon);
      portal.position.z = z;
      corridorGroup.add(portal);
      portalItems.push({ group: portal, baseZ: z, beaconMat, phase: i * 1.15 });
    }
    void cyanBeaconMat;
    void amberBeaconMat;

    // Contact wire (exact height y=5.45 touching pantograph!) + sagging upper messenger wire
    const contactWireMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.72 }),
    );
    const contactWire = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 190, 6)),
      contactWireMat,
    );
    contactWire.rotation.x = Math.PI / 2;
    contactWire.position.set(0, CONTACT_WIRE_Y, -48);
    corridorGroup.add(contactWire);

    const messengerMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.5 }),
    );
    for (let i = 0; i < portalZs.length - 1; i += 1) {
      const zA = portalZs[i]!;
      const zB = portalZs[i + 1]!;
      const sagCurve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 6.38, zA),
        new THREE.Vector3(0, 5.82, (zA + zB) / 2),
        new THREE.Vector3(0, 6.38, zB),
      );
      corridorGroup.add(
        new THREE.Mesh(trackGeo(new THREE.TubeGeometry(sagCurve, 12, 0.02, 5, false)), messengerMat),
      );
    }

    // Trackside signal gantry shifting emerald -> amber -> crimson
    const signalGroup = new THREE.Group();
    const sigPole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.2, 5.2, 0.2)), steelMat);
    sigPole.position.set(2.95, 2.6, -10);
    const sigBox = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.72, 1.45, 0.42)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x0c141d, metalness: 0.45, roughness: 0.55 })),
    );
    sigBox.position.set(2.95, 4.75, -9.85);
    const signalBulbMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x10b981 }));
    const signalBulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.26, 12, 12)), signalBulbMat);
    signalBulb.position.set(2.95, 4.75, -9.6);
    const signalHaloTex = trackTex(
      createGlowSpriteTexture('rgba(255,255,255,0.95)', 'rgba(255,255,255,0.3)'),
    );
    const signalHaloMat = trackMat(
      new THREE.SpriteMaterial({
        map: signalHaloTex,
        color: 0x10b981,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const signalHalo = new THREE.Sprite(signalHaloMat);
    signalHalo.position.set(2.95, 4.75, -9.45);
    signalHalo.scale.set(3.6, 3.6, 1);
    const signalGlow = new THREE.PointLight(0x10b981, 14, 28, 1.5);
    signalGlow.position.set(2.95, 4.75, -8.8);
    signalGroup.add(sigPole, sigBox, signalBulb, signalHalo, signalGlow);
    corridorGroup.add(signalGroup);

    // ---------------- REALISTIC INDIAN RAILWAYS WAP-7 + 3 LHB COACHES ----------------
    const trainGroup = new THREE.Group();
    const darkMetalMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.68, roughness: 0.42 }),
    );
    const wheelSteelMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.88, roughness: 0.28 }),
    );
    const wheelGeo = trackGeo(new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.14, 16));
    wheelGeo.rotateZ(Math.PI / 2);
    const axleGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.08, RAIL_GAUGE_HALF * 2 + 0.16, 8));
    axleGeo.rotateZ(Math.PI / 2);
    const bogieFrameGeo = trackGeo(new THREE.BoxGeometry(2.3, 0.36, 3.1));

    const wheelMeshes: THREE.Mesh[] = [];
    const buildBogie = (zPos: number, axles: number[]): THREE.Group => {
      const b = new THREE.Group();
      const frame = new THREE.Mesh(bogieFrameGeo, darkMetalMat);
      frame.position.set(0, WHEEL_CENTER_Y + 0.08, 0);
      b.add(frame);
      axles.forEach((az) => {
        const wL = new THREE.Mesh(wheelGeo, wheelSteelMat);
        wL.position.set(-RAIL_GAUGE_HALF, WHEEL_CENTER_Y, az);
        const wR = new THREE.Mesh(wheelGeo, wheelSteelMat);
        wR.position.set(RAIL_GAUGE_HALF, WHEEL_CENTER_Y, az);
        const axle = new THREE.Mesh(axleGeo, darkMetalMat);
        axle.position.set(0, WHEEL_CENTER_Y, az);
        wheelMeshes.push(wL, wR);
        b.add(wL, wR, axle);
      });
      b.position.z = zPos;
      return b;
    };

    // Locomotive (WAP-7 inspired aerodynamic nose, centered at z = 0, facing +Z)
    const locoGroup = new THREE.Group();
    const locoWhiteMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xdbe5f0, metalness: 0.42, roughness: 0.38 }),
    );
    const locoCrimsonMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xdc2626, metalness: 0.35, roughness: 0.42 }),
    );
    const locoCyanMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
    );
    const locoChassis = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.86, 0.42, 13.8)), darkMetalMat);
    locoChassis.position.set(0, 1.18, 0);

    // Aerodynamic sloped WAP-7 profile extruded across width 2.86
    const noseShape = new THREE.Shape();
    noseShape.moveTo(-6.9, 1.38);
    noseShape.lineTo(6.9, 1.38);
    noseShape.lineTo(7.25, 2.05);
    noseShape.lineTo(6.85, 2.75);
    noseShape.lineTo(5.9, 3.85);
    noseShape.lineTo(-6.5, 3.85);
    noseShape.lineTo(-6.9, 3.55);
    noseShape.closePath();
    const locoShellGeo = trackGeo(
      new THREE.ExtrudeGeometry(noseShape, {
        depth: 2.82,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.06,
        bevelSegments: 2,
      }),
    );
    // Rotate so length runs along Z (+Z is front nose) and width along X
    locoShellGeo.center();
    locoShellGeo.rotateY(-Math.PI / 2);
    const locoShell = new THREE.Mesh(locoShellGeo, locoWhiteMat);
    locoShell.position.set(0, 2.66, 0.16);

    // Authentic crimson LHB waist band + cyan KohraConnect stripe
    const crimsonStripe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.98, 0.42, 13.9)),
      locoCrimsonMat,
    );
    crimsonStripe.position.set(0, 2.15, 0.05);
    const cyanStripe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(3.0, 0.1, 13.9)),
      locoCyanMat,
    );
    cyanStripe.position.set(0, 2.42, 0.05);

    // Front cowcatcher / buffer beam
    const cowcatcher = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.55, 0.56, 0.7)),
      locoCrimsonMat,
    );
    cowcatcher.position.set(0, 0.85, 7.05);
    cowcatcher.rotation.x = 0.28;

    // Sloped dark tinted windshield + subtle warm cab interior glow
    const glassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: 0x7c4a10,
        emissiveIntensity: 0.35,
        metalness: 0.85,
        roughness: 0.15,
      }),
    );
    const windshield = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.26, 0.82, 0.1)), glassMat);
    windshield.position.set(0, 3.22, 6.62);
    windshield.rotation.x = -0.68;

    // Side cab windows
    for (const side of [-1, 1]) {
      const sideWin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.65, 1.5)), glassMat);
      sideWin.position.set(side * 1.48, 3.12, 4.9);
      locoGroup.add(sideWin);
    }

    // Roof AC / resistor grid humps + insulator bushings
    const roofGrid = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.9, 0.24, 5.2)), darkMetalMat);
    roofGrid.position.set(0, 4.02, -0.5);

    // Raised DIAMOND PANTOGRAPH touching exact CONTACT_WIRE_Y (5.45)
    const pantoMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe11d48, metalness: 0.6, roughness: 0.35 }),
    );
    const panZ = -3.4;
    const panBaseY = 4.04;
    const panMidY = (panBaseY + CONTACT_WIRE_Y) / 2;
    const panArmGeo = trackGeo(new THREE.BoxGeometry(0.07, 0.92, 0.07));
    for (const side of [-0.45, 0.45]) {
      const lFront = new THREE.Mesh(panArmGeo, pantoMat);
      lFront.position.set(side, (panBaseY + panMidY) / 2, panZ + 0.35);
      lFront.rotation.x = -0.78;
      const lBack = new THREE.Mesh(panArmGeo, pantoMat);
      lBack.position.set(side, (panBaseY + panMidY) / 2, panZ - 0.35);
      lBack.rotation.x = 0.78;
      const uFront = new THREE.Mesh(panArmGeo, pantoMat);
      uFront.position.set(side, (panMidY + CONTACT_WIRE_Y) / 2, panZ + 0.35);
      uFront.rotation.x = 0.78;
      const uBack = new THREE.Mesh(panArmGeo, pantoMat);
      uBack.position.set(side, (panMidY + CONTACT_WIRE_Y) / 2, panZ - 0.35);
      uBack.rotation.x = -0.78;
      locoGroup.add(lFront, lBack, uFront, uBack);
    }
    // Carbon collector pan touching y = CONTACT_WIRE_Y + subtle 25 kV contact glint
    const panHead = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.75, 0.06, 0.24)), wheelSteelMat);
    panHead.position.set(0, CONTACT_WIRE_Y - 0.03, panZ);
    const sparkTex = trackTex(
      createGlowSpriteTexture('rgba(224,248,255,0.98)', 'rgba(56,189,248,0.5)'),
    );
    const panSparkMat = trackMat(
      new THREE.SpriteMaterial({
        map: sparkTex,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const panSpark = new THREE.Sprite(panSparkMat);
    panSpark.position.set(0, CONTACT_WIRE_Y + 0.02, panZ);
    panSpark.scale.set(1.5, 1.5, 1);
    locoGroup.add(panHead, panSpark);

    // Dual halogen headlight housings + volumetric additive cones + bright roof marker
    const hlTex = trackTex(createHeadlightTexture());
    const coneGeo = trackGeo(new THREE.ConeGeometry(3.0, 24, 18, 1, true));
    const coneMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: hlTex,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const hlHaloTex = trackTex(
      createGlowSpriteTexture('rgba(255,248,218,0.98)', 'rgba(255,216,130,0.45)'),
    );
    const hlSpriteMat = trackMat(
      new THREE.SpriteMaterial({
        map: hlHaloTex,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const hlCones: THREE.Mesh[] = [];
    for (const hx of [-0.62, 0.62]) {
      const housing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 0.32, 0.2)), darkMetalMat);
      housing.position.set(hx, 1.82, 7.22);
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.rotation.x = Math.PI / 2;
      cone.position.set(hx, 1.72, 19.3);
      const halo = new THREE.Sprite(hlSpriteMat);
      halo.position.set(hx, 1.82, 7.42);
      halo.scale.set(2.3, 2.3, 1);
      hlCones.push(cone);
      locoGroup.add(housing, cone, halo);
    }
    // Top twin-beam marker light
    const roofHalo = new THREE.Sprite(hlSpriteMat);
    roofHalo.position.set(0, 3.72, 6.2);
    roofHalo.scale.set(1.6, 1.6, 1);
    const trainLight = new THREE.PointLight(0xffe6aa, 22, 40, 1.4);
    trainLight.position.set(0, 1.9, 8.6);
    locoGroup.add(locoChassis, locoShell, crimsonStripe, cyanStripe, cowcatcher, windshield, roofGrid, roofHalo, trainLight);

    // Co-Co twin bogies (3 axles each) resting flush on y = RAIL_TOP_Y
    locoGroup.add(buildBogie(4.0, [-1.1, 0, 1.1]));
    locoGroup.add(buildBogie(-4.0, [-1.1, 0, 1.1]));
    trainGroup.add(locoGroup);

    // 3 Trailing LHB Passenger Coaches with glowing amber window strips + bellows + red tail lights
    const coachSideTex = trackTex(createLhbCoachTexture());
    const coachSideMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: coachSideTex,
        emissiveMap: coachSideTex,
        emissive: 0xffd08a,
        emissiveIntensity: 0.42,
        metalness: 0.45,
        roughness: 0.4,
      }),
    );
    const coachEndMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.55 }),
    );
    const coachRoofMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.5, roughness: 0.5 }),
    );
    const coachMats = [
      coachSideMat, // +X
      coachSideMat, // -X
      coachRoofMat, // +Y
      darkMetalMat, // -Y
      coachEndMat,  // +Z
      coachEndMat,  // -Z
    ];
    const coachGeo = trackGeo(new THREE.BoxGeometry(2.86, 2.65, 13.6));
    const bellowGeo = trackGeo(new THREE.BoxGeometry(1.7, 2.25, 0.8));
    const acHumpGeo = trackGeo(new THREE.BoxGeometry(1.9, 0.28, 3.0));

    for (let c = 0; c < 3; c += 1) {
      const cz = -14.4 - c * 14.3;
      const coach = new THREE.Mesh(coachGeo, coachMats);
      coach.position.set(0, 2.68, cz);
      const chassis = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.74, 0.36, 13.5)), darkMetalMat);
      chassis.position.set(0, 1.2, cz);
      const bellow = new THREE.Mesh(bellowGeo, darkMetalMat);
      bellow.position.set(0, 2.48, cz + 7.15);
      const ac1 = new THREE.Mesh(acHumpGeo, coachRoofMat);
      ac1.position.set(0, 4.12, cz + 3.2);
      const ac2 = new THREE.Mesh(acHumpGeo, coachRoofMat);
      ac2.position.set(0, 4.12, cz - 3.2);
      trainGroup.add(coach, chassis, bellow, ac1, ac2);
      trainGroup.add(buildBogie(cz + 4.3, [-0.85, 0.85]));
      trainGroup.add(buildBogie(cz - 4.3, [-0.85, 0.85]));

      // Rear-end red tail/marker lights on Coach 3
      if (c === 2) {
        const tailHaloTex = trackTex(
          createGlowSpriteTexture('rgba(255,60,60,0.95)', 'rgba(220,38,38,0.4)'),
        );
        const tailMat = trackMat(
          new THREE.SpriteMaterial({
            map: tailHaloTex,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        );
        for (const tx of [-0.92, 0.92]) {
          const tl = new THREE.Sprite(tailMat);
          tl.position.set(tx, 2.15, cz - 6.95);
          tl.scale.set(1.1, 1.1, 1);
          trainGroup.add(tl);
        }
      }
    }

    trainGroup.position.set(0, 0, -28);
    corridorGroup.add(trainGroup);

    // 32 layered drifting volumetric fog sprites advancing & sweeping across tracks
    const fogTex = trackTex(createFogTexture());
    const fogSprites: Array<{
      sprite: THREE.Sprite;
      baseX: number;
      z: number;
      xSpeed: number;
      zSpeed: number;
      phase: number;
      baseOpacity: number;
    }> = [];
    for (let i = 0; i < 32; i += 1) {
      const baseOpacity = 0.25 + (i % 5) * 0.06;
      const mat = trackMat(
        new THREE.SpriteMaterial({
          map: fogTex,
          transparent: true,
          opacity: baseOpacity,
          depthWrite: false,
        }),
      );
      const sprite = new THREE.Sprite(mat);
      const baseX = ((i * 7) % 30) - 15;
      const y = 1.5 + (i % 4) * 1.65;
      const z = 18 - i * 2.7;
      const scale = 12 + (i % 5) * 3.6;
      sprite.position.set(baseX, y, z);
      sprite.scale.set(scale * 1.65, scale * 0.72, 1);
      corridorGroup.add(sprite);
      fogSprites.push({
        sprite,
        baseX,
        z,
        xSpeed: 0.45 + (i % 4) * 0.14,
        zSpeed: 2.2 + (i % 5) * 0.9,
        phase: i * 0.85,
        baseOpacity,
      });
    }

    // Volumetric snow/mist-mote particle field drifting through headlights (GPU-light THREE.Points)
    const moteCount = 240;
    const motePositions = new Float32Array(moteCount * 3);
    const moteSpeeds = new Float32Array(moteCount);
    let mSeed = 4242;
    const mRand = () => {
      mSeed = (mSeed * 16807) % 2147483647;
      return (mSeed - 1) / 2147483646;
    };
    for (let i = 0; i < moteCount; i += 1) {
      motePositions[i * 3] = (mRand() - 0.5) * 18;
      motePositions[i * 3 + 1] = 0.5 + mRand() * 6.5;
      motePositions[i * 3 + 2] = 20 - mRand() * 78;
      moteSpeeds[i] = 0.55 + mRand() * 1.05;
    }
    const moteGeo = trackGeo(new THREE.BufferGeometry());
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    const moteTex = trackTex(
      createGlowSpriteTexture('rgba(235, 248, 255, 0.98)', 'rgba(125, 211, 252, 0.45)'),
    );
    const moteMat = trackMat(
      new THREE.PointsMaterial({
        map: moteTex,
        size: 0.42,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const mistMotes = new THREE.Points(moteGeo, moteMat);
    corridorGroup.add(mistMotes);

    // ---------------- ACCURATE 3D INDIA MAP (Overhead Cutaway, T = 7.2–9.8 s) ----------------
    const indiaGroup = new THREE.Group();
    indiaGroup.position.set(0, 12, -2);

    // Build accurate India extruded glass slab
    const indiaShape = new THREE.Shape();
    INDIA_OUTLINE_LATLON.forEach(([lat, lon], idx) => {
      const { sx, sy } = projectLatLonToShape(lat, lon);
      if (idx === 0) indiaShape.moveTo(sx, sy);
      else indiaShape.lineTo(sx, sy);
    });
    indiaShape.closePath();

    const indiaSlabGeo = trackGeo(
      new THREE.ExtrudeGeometry(indiaShape, {
        depth: 0.65,
        bevelEnabled: true,
        bevelThickness: 0.14,
        bevelSize: 0.14,
        bevelSegments: 2,
      }),
    );
    indiaSlabGeo.rotateX(-Math.PI / 2);

    const indiaSlabMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0f2238,
        emissive: 0x0c243a,
        emissiveIntensity: 0.45,
        metalness: 0.55,
        roughness: 0.35,
        transparent: true,
        opacity: 0.94,
      }),
    );
    const indiaSlab = new THREE.Mesh(indiaSlabGeo, indiaSlabMat);
    indiaSlab.position.y = -0.3;
    indiaGroup.add(indiaSlab);

    // Crisp cyan beveled border outline hovering on top face of India slab
    const borderPts = INDIA_OUTLINE_LATLON.map(([lat, lon]) => {
      const { x, z } = projectLatLon(lat, lon);
      return new THREE.Vector3(x, 0.56, z);
    });
    const borderGeo = trackGeo(new THREE.BufferGeometry().setFromPoints(borderPts));
    const borderMat = trackMat(
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 }),
    );
    indiaGroup.add(new THREE.LineLoop(borderGeo, borderMat));

    // Faint lat/lon graticule grid across India
    const gridVerts: number[] = [];
    for (let lat = 8; lat <= 38; lat += 6) {
      const p1 = projectLatLon(lat, 66);
      const p2 = projectLatLon(lat, 99);
      gridVerts.push(p1.x, -0.38, p1.z, p2.x, -0.38, p2.z);
    }
    for (let lon = 68; lon <= 98; lon += 6) {
      const p1 = projectLatLon(6, lon);
      const p2 = projectLatLon(39, lon);
      gridVerts.push(p1.x, -0.38, p1.z, p2.x, -0.38, p2.z);
    }
    const graticuleGeo = trackGeo(new THREE.BufferGeometry());
    graticuleGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridVerts, 3));
    indiaGroup.add(
      new THREE.LineSegments(
        graticuleGeo,
        trackMat(new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14 })),
      ),
    );

    // Real 6 station beacons + pulsing rings
    const stByCode = new Map(INDIA_STATIONS.map((s) => [s.code, s]));
    const stNodeGeo = trackGeo(new THREE.SphereGeometry(0.45, 14, 14));
    const stRingGeo = trackGeo(new THREE.RingGeometry(0.68, 0.92, 24));
    const stRings: THREE.Mesh[] = [];
    const stBeaconHaloTex = trackTex(
      createGlowSpriteTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0.28)'),
    );
    INDIA_STATIONS.forEach((st) => {
      const node = new THREE.Mesh(
        stNodeGeo,
        trackMat(new THREE.MeshBasicMaterial({ color: st.color })),
      );
      node.position.set(st.x, 0.85, st.z);
      const ring = new THREE.Mesh(
        stRingGeo,
        trackMat(
          new THREE.MeshBasicMaterial({
            color: st.color,
            transparent: true,
            opacity: 0.72,
            side: THREE.DoubleSide,
          }),
        ),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(st.x, 0.65, st.z);
      const halo = new THREE.Sprite(
        trackMat(
          new THREE.SpriteMaterial({
            map: stBeaconHaloTex,
            color: st.color,
            transparent: true,
            opacity: 0.75,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        ),
      );
      halo.position.set(st.x, 0.85, st.z);
      halo.scale.set(2.4, 2.4, 1);
      indiaGroup.add(node, ring, halo);
      stRings.push(ring);
    });

    // Elevated glowing curved corridor arcs + store NDLS->CNB & CNB->BSB curves for pulse dot
    const arcCurves: Record<string, THREE.QuadraticBezierCurve3> = {};
    INDIA_CORRIDOR_LINKS.forEach(([fromCode, toCode, hex]) => {
      const a = stByCode.get(fromCode);
      const b = stByCode.get(toCode);
      if (!a || !b) return;
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(a.x, 0.85, a.z),
        new THREE.Vector3((a.x + b.x) / 2, 1.3 + dist * 0.28, (a.z + b.z) / 2),
        new THREE.Vector3(b.x, 0.85, b.z),
      );
      arcCurves[`${fromCode}-${toCode}`] = curve;
      indiaGroup.add(
        new THREE.Mesh(
          trackGeo(new THREE.TubeGeometry(curve, 24, 0.14, 6, false)),
          trackMat(
            new THREE.MeshBasicMaterial({
              color: hex,
              transparent: true,
              opacity: 0.9,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
            }),
          ),
        ),
      );
    });

    // 3 Moving train pulse dots gliding continuously along NDLS->CNB->BSB, NDLS->LKO->BSB, CNB->PRYJ->BSB
    const pulseDotGeo = trackGeo(new THREE.SphereGeometry(0.32, 12, 12));
    const pulseDotMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const pulseDefs: Array<{ legA: string; legB: string; color: number; speed: number; offset: number }> = [
      { legA: 'NDLS-CNB', legB: 'CNB-BSB', color: 0x38bdf8, speed: 0.22, offset: 0.0 },
      { legA: 'NDLS-LKO', legB: 'LKO-BSB', color: 0xf59e0b, speed: 0.17, offset: 0.38 },
      { legA: 'CNB-PRYJ', legB: 'PRYJ-BSB', color: 0x10b981, speed: 0.25, offset: 0.65 },
    ];
    const pulseItems = pulseDefs.map((def) => {
      const dot = new THREE.Mesh(pulseDotGeo, pulseDotMat);
      const halo = new THREE.Sprite(
        trackMat(
          new THREE.SpriteMaterial({
            map: stBeaconHaloTex,
            color: def.color,
            transparent: true,
            opacity: 0.95,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
        ),
      );
      halo.scale.set(2.2, 2.2, 1);
      indiaGroup.add(dot, halo);
      return { ...def, dot, halo };
    });

    // Animated Indo-Gangetic fog-belt mist cloud layer hovering over NDLS -> PNBE
    const beltFogSprites: Array<{ sprite: THREE.Sprite; baseX: number; phase: number }> = [];
    const ndlsPt = stByCode.get('NDLS')!;
    const pnbePt = stByCode.get('PNBE')!;
    for (let i = 0; i < 10; i += 1) {
      const k = i / 9;
      const fx = lerp(ndlsPt.x - 1.5, pnbePt.x + 1.5, k);
      const fz = lerp(ndlsPt.z, pnbePt.z, k) + Math.sin(i * 1.4) * 1.2;
      const s = new THREE.Sprite(
        trackMat(
          new THREE.SpriteMaterial({
            map: fogTex,
            transparent: true,
            opacity: 0.36,
            depthWrite: false,
          }),
        ),
      );
      s.position.set(fx, 1.4 + (i % 3) * 0.25, fz);
      s.scale.set(6.5, 3.6, 1);
      indiaGroup.add(s);
      beltFogSprites.push({ sprite: s, baseX: fx, phase: i * 0.7 });
    }

    indiaGroup.visible = false;
    scene.add(indiaGroup);

    const cGreen = new THREE.Color(0x10b981);
    const cAmber = new THREE.Color(0xf59e0b);
    const cRed = new THREE.Color(0xef4444);
    const tmpColor = new THREE.Color();
    const tmpVec = new THREE.Vector3();

    let targetP = 0;
    let smoothP = 0;
    let mouseTargetX = 0;
    let mouseTargetY = 0;
    let mouseX = 0;
    let mouseY = 0;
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

    const onPointerMove = (ev: PointerEvent) => {
      if (reducedMotionRef.current) return;
      mouseTargetX = (ev.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      mouseTargetY = (ev.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    };

    const onResize = () => {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(w, h);
    };

    const setElBeat = (
      el: HTMLElement | null,
      opacity: number,
      translateY = 0,
      scale = 1,
      interactive = false,
      blurPx = 0,
    ) => {
      if (!el) return;
      const clamped = Math.max(0, Math.min(1, opacity));
      el.style.opacity = clamped.toFixed(3);
      el.style.transform = `translate3d(0, ${translateY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      el.style.filter = blurPx > 0.2 ? `blur(${blurPx.toFixed(1)}px)` : 'none';
      el.style.pointerEvents = interactive && clamped > 0.2 ? 'auto' : 'none';
      el.style.visibility = clamped > 0.01 ? 'visible' : 'hidden';
    };

    const renderFrame = (dt: number) => {
      const isReduced = reducedMotionRef.current;
      elapsed += dt * (isReduced ? 0.55 : 1.0);

      if (isReduced) {
        smoothP = targetP;
        mouseX = 0;
        mouseY = 0;
      } else {
        smoothP += (targetP - smoothP) * (1 - Math.exp(-dt * 7));
        mouseX += (mouseTargetX - mouseX) * (1 - Math.exp(-dt * 5));
        mouseY += (mouseTargetY - mouseY) * (1 - Math.exp(-dt * 5));
      }
      const T = smoothP * REEL_DURATION;

      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${smoothP.toFixed(4)})`;
      }

      // Dynamic FOV push on low-angle rush (52 -> 62 deg), disabled under reduced motion
      const desiredFov = isReduced
        ? 52
        : 52 + 10 * ramp(T, 0, 2.8) * (1 - ramp(T, 3.2, 6.2));
      if (Math.abs(camera.fov - desiredFov) > 0.05) {
        camera.fov = desiredFov;
        camera.updateProjectionMatrix();
      }

      // Cinematic orbit/breathing sway so parallax against catenary poles is unmistakable at scroll=0
      const swayX = Math.sin(elapsed * 0.58) * (isReduced ? 0.55 : 1.25) + mouseX * 0.45;
      const swayY = Math.sin(elapsed * 0.44 + 1.0) * (isReduced ? 0.22 : 0.48) - mouseY * 0.3;

      // Choreographed 4-act camera flight blended cleanly on top of live ambient sway:
      const rushK = ramp(T, 0, 2.8);
      const sweepK = ramp(T, 2.8, 4.8);
      const trackK = ramp(T, 4.8, 7.2);
      const craneK = ramp(T, 7.2, 9.6);

      const camX =
        (lerp(1.4, -0.8, rushK) + lerp(0, 5.2, sweepK) - lerp(0, 1.4, trackK)) * (1 - craneK) +
        swayX * (1 - craneK * 0.5);
      const camY =
        lerp(2.6, 1.9, rushK) +
        lerp(0, 1.1, sweepK) +
        lerp(0, 0.4, trackK) +
        lerp(0, 52, craneK) +
        swayY * (1 - craneK * 0.6);
      const camZ =
        lerp(20, 4, rushK) +
        lerp(0, -10, sweepK) +
        lerp(0, -6, trackK) +
        lerp(0, 38, craneK);
      camera.position.set(camX, camY, camZ);

      const lookX = lerp(0, 0.6, sweepK) * (1 - craneK) + Math.sin(elapsed * 0.35) * 0.35 * (1 - craneK);
      const lookY = lerp(2.2, 2.5, sweepK) + lerp(0, 9.8, craneK) + swayY * 0.25;
      const lookZ = lerp(-26, -16, sweepK) + lerp(0, 16, craneK);
      camera.lookAt(lookX, lookY, lookZ);

      // Subtle cinematic banking roll during lateral sweep (±0.06 rad max)
      if (!isReduced) {
        const bank = Math.sin(sweepK * Math.PI) * 0.06 * (1 - craneK);
        camera.rotation.z += bank;
      }

      // Fog density surges dramatically mid-corridor (0.012 -> 0.048) then clears for India map
      if (T < 5.0) {
        fog.density = lerp(0.012, 0.048, ramp(T, 0.6, 4.8));
      } else {
        fog.density = lerp(0.048, 0.004, ramp(T, 5.6, 8.2));
      }

      // Express-speed infinite wrap-around track scroll even at scroll=0
      const ambientRoll = elapsed * (isReduced ? 5.5 : 11.5);
      const trackOffset = (ambientRoll + T * 20) % 16;
      ballastTex.offset.y = -((elapsed * (isReduced ? 0.75 : 1.65) + T * 2.8) % 1);

      for (let i = 0; i < sleeperCount; i += 1) {
        const baseZ = 38 - i * 1.24;
        let sz = baseZ + (trackOffset % 1.24);
        if (sz > 38) sz -= sleeperCount * 1.24;
        dummy.position.set(0, 0.11, sz);
        dummy.updateMatrix();
        sleepers.setMatrixAt(i, dummy.matrix);
      }
      sleepers.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < portalItems.length; i += 1) {
        const p = portalItems[i];
        if (!p) continue;
        let pz = p.baseZ + trackOffset;
        if (pz > 22) pz -= portalItems.length * 16;
        p.group.position.z = pz;
        p.beaconMat.opacity = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(elapsed * 4.5 + p.phase));
      }

      // Spin all locomotive & coach wheelsets continuously on the rails
      const wheelSpin = dt * (isReduced ? 4.5 : 9.5);
      for (let i = 0; i < wheelMeshes.length; i += 1) {
        wheelMeshes[i]!.rotation.x += wheelSpin;
      }

      // Signal light shifts emerald -> amber -> crimson + blinks clearly
      if (T < 2.5) {
        tmpColor.copy(cGreen);
      } else if (T < 4.5) {
        tmpColor.copy(cGreen).lerp(cAmber, ramp(T, 2.5, 4.2));
      } else {
        tmpColor.copy(cAmber).lerp(cRed, ramp(T, 4.5, 5.6));
      }
      const sigPulse = 0.65 + 0.4 * Math.sin(elapsed * 4.5);
      signalBulbMat.color.copy(tmpColor);
      signalHaloMat.color.copy(tmpColor);
      signalHaloMat.opacity = 0.8 * sigPulse;
      signalGlow.color.copy(tmpColor);
      signalGlow.intensity = 14 * sigPulse;

      // Headlight volumetric cones breathe & shimmer + 25 kV pantograph contact glint
      coneMat.opacity = 0.44 + 0.14 * Math.sin(elapsed * 3.1) + 0.06 * Math.sin(elapsed * 7.3);
      const coneScale = 1 + 0.055 * Math.sin(elapsed * 2.6);
      hlCones.forEach((c) => c.scale.set(coneScale, 1, coneScale));
      const sparkFlicker = Math.max(0, Math.sin(elapsed * 19) * Math.sin(elapsed * 7.1));
      panSparkMat.opacity = sparkFlicker > 0.55 ? 0.9 : 0.12;
      const sparkSz = sparkFlicker > 0.55 ? 2.1 : 0.9;
      panSpark.scale.set(sparkSz, sparkSz, 1);

      // Train breathes & surges subtly on the tracks even at scroll=0, gliding forward on scroll
      const railVibe = isReduced ? 0 : Math.sin(elapsed * 16) * 0.012;
      const trainSurge = Math.sin(elapsed * 0.72) * (isReduced ? 0.8 : 2.5);
      trainGroup.position.set(0, railVibe, lerp(-24, 12, ramp(T, 0, 7.0)) + trainSurge);

      // Fade corridor out cleanly while revealing gently rotating full 3D India map
      const mapK = ramp(T, 6.7, 8.0);
      corridorGroup.visible = mapK < 0.96;
      indiaGroup.visible = mapK > 0.02;
      indiaGroup.position.y = lerp(6, 12, mapK);
      indiaGroup.rotation.y = isReduced ? 0 : Math.sin(elapsed * 0.35) * 0.08 * mapK;

      // Rushing snow/mist-mote particles flowing across headlights
      const mPos = moteGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < moteCount; i += 1) {
        const sp = moteSpeeds[i] ?? 0.6;
        let mz = mPos.getZ(i) + dt * ((isReduced ? 3.2 : 7.5) * sp + (targetP > 0 ? 4.5 : 0));
        if (mz > 22) mz = -56;
        const mx = mPos.getX(i) + Math.sin(elapsed * 0.9 + i) * dt * 0.45;
        mPos.setXYZ(i, mx > 9 ? -9 : mx < -9 ? 9 : mx, mPos.getY(i), mz);
      }
      mPos.needsUpdate = true;

      // Layered drifting volumetric fog sprites rushing toward +Z AND weaving laterally
      for (let i = 0; i < fogSprites.length; i += 1) {
        const fs = fogSprites[i];
        if (!fs) continue;
        fs.z += dt * fs.zSpeed * (isReduced ? 0.45 : 1.0);
        if (fs.z > 22) fs.z = -66;
        fs.sprite.position.z = fs.z;
        fs.sprite.position.x = fs.baseX + Math.sin(elapsed * fs.xSpeed + fs.phase) * 5.6;
        const pulse = 0.8 + 0.3 * Math.sin(elapsed * 1.25 + fs.phase);
        const boost =
          T < 5.5
            ? lerp(0.78, 1.32, ramp(T, 0.8, 5.0))
            : lerp(1.32, 0.1, ramp(T, 5.8, 7.6));
        (fs.sprite.material as THREE.SpriteMaterial).opacity = Math.min(
          0.68,
          fs.baseOpacity * boost * pulse,
        );
      }

      // Animate India map beacons, Indo-Gangetic fog belt & all 3 moving train pulse dots
      if (indiaGroup.visible) {
        const ringPulse = 1 + 0.42 * Math.sin(elapsed * 3.2);
        stRings.forEach((ring, idx) => {
          const s = ringPulse + (idx % 2) * 0.14;
          ring.scale.set(s, s, 1);
        });

        beltFogSprites.forEach((bf) => {
          bf.sprite.position.x = bf.baseX + Math.sin(elapsed * 0.55 + bf.phase) * 1.4;
          (bf.sprite.material as THREE.SpriteMaterial).opacity = 0.36 * mapK;
        });

        pulseItems.forEach((pi) => {
          const loopT = (elapsed * pi.speed + pi.offset) % 1;
          const cA = arcCurves[pi.legA];
          const cB = arcCurves[pi.legB];
          if (cA && cB) {
            const pt = loopT < 0.5 ? cA.getPoint(loopT * 2) : cB.getPoint((loopT - 0.5) * 2);
            pi.dot.position.copy(pt);
            pi.halo.position.copy(pt);
          }
        });

        // Update razor-sharp HTML station pills projected directly from rotated 3D India group
        indiaGroup.updateMatrixWorld();
        camera.updateMatrixWorld();
        const w = window.innerWidth;
        const h = window.innerHeight;
        INDIA_STATIONS.forEach((st) => {
          const el = stationLabelRefs.current[st.code];
          if (!el) return;
          tmpVec.set(st.x, 1.25, st.z).applyMatrix4(indiaGroup.matrixWorld);
          tmpVec.project(camera);
          const sx = (tmpVec.x * 0.5 + 0.5) * w;
          const sy = (-tmpVec.y * 0.5 + 0.5) * h;
          const visible =
            tmpVec.z < 1 && mapK > 0.25 && sx > 24 && sx < w - 24 && sy > 56 && sy < h - 90;
          el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -120%)`;
          el.style.opacity = visible ? Math.min(1, (mapK - 0.25) * 1.6).toFixed(3) : '0';
        });
      }

      if (stationLabelLayerRef.current) {
        stationLabelLayerRef.current.style.visibility = mapK > 0.25 ? 'visible' : 'hidden';
      }

      // Screen-space beats with subtle blur-to-sharp reveals
      setElBeat(scrollHintRef.current, 1 - ramp(T, 0.25, 1.15), lerp(0, 14, ramp(T, 0.25, 1.15)));

      const heroOp = 1 - ramp(T, 0.85, 1.85);
      if (heroTitleRef.current) {
        heroTitleRef.current.style.opacity = heroOp.toFixed(3);
        heroTitleRef.current.style.visibility = heroOp > 0.01 ? 'visible' : 'hidden';
        heroTitleRef.current.style.transform = `perspective(1400px) rotateY(14deg) rotateZ(-2deg) translate3d(0, ${(-ramp(T, 0.6, 1.85) * 44).toFixed(1)}px, 0) scale(${(1 + ramp(T, 0.6, 1.85) * 0.1).toFixed(3)})`;
      }

      const sloganOp = bandOpacity(T, 3.25, 3.9, 5.85, 6.5);
      const cardOp = bandOpacity(T, 3.85, 4.45, 5.65, 6.25);
      const profOp = bandOpacity(T, 6.05, 6.55, 7.25, 7.75);
      setElBeat(signARef.current, bandOpacity(T, 0, 0.35, 1.35, 1.85), lerp(10, -26, ramp(T, 0, 1.85)));
      setElBeat(signBRef.current, bandOpacity(T, 1.5, 2.05, 2.9, 3.45), lerp(28, -26, ramp(T, 1.5, 3.45)));
      setElBeat(wallSloganRef.current, sloganOp, lerp(26, -18, ramp(T, 3.25, 6.5)), 1, false, (1 - sloganOp) * 5);
      setElBeat(fogCardRef.current, cardOp, lerp(30, -14, ramp(T, 3.85, 6.25)), 1, true, (1 - cardOp) * 5);
      setElBeat(profileCardsRef.current, profOp, lerp(34, -14, ramp(T, 6.05, 7.75)), 1, true, (1 - profOp) * 4);
      setElBeat(overviewRef.current, ramp(T, 7.65, 8.25), lerp(26, 0, ramp(T, 7.65, 8.25)), 1, true);

      if (T >= 8.6 && !slideManualRef.current) {
        setActiveSlide((prev) => (prev === 1 ? prev : 1));
      } else if (T < 8.4 && !slideManualRef.current) {
        setActiveSlide((prev) => (prev === 0 ? prev : 0));
      }

      renderer.render(scene, camera);
    };

    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      renderFrame(dt);
      rafId = window.requestAnimationFrame(animate);
    };

    readScrollTarget();
    smoothP = targetP;
    renderFrame(0.016);

    window.addEventListener('scroll', readScrollTarget, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('resize', onResize);
    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', readScrollTarget);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglFallback) {
    return (
      <div
        data-testid="fog-flythrough-hero"
        data-fallback-mode="no-webgl"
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
      className="relative h-[600vh] w-full bg-[#0c1d30] text-slate-100"
    >
      <HeroNav onOpenMonitor={onOpenMonitor} progressBarRef={progressBarRef} />

      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <div ref={canvasHostRef} className="absolute inset-0" aria-hidden="true" />

        {/* Subtle dark edge vignette */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 90% 80% at 50% 50%, transparent 48%, rgba(5,11,20,0.56) 100%)',
          }}
        />

        {/* Projected razor-sharp HTML station labels synced to 3D India Map */}
        <div
          ref={stationLabelLayerRef}
          className="pointer-events-none absolute inset-0 z-20"
          style={{ visibility: 'hidden' }}
        >
          {INDIA_STATIONS.map((st) => (
            <div
              key={st.code}
              ref={(el) => {
                stationLabelRefs.current[st.code] = el;
              }}
              className={`absolute top-0 left-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider shadow-lg backdrop-blur-sm ${st.badgeClass}`}
              style={{ opacity: 0, willChange: 'transform, opacity' }}
            >
              {st.code}
            </div>
          ))}
        </div>

        {/* Hero Title (T=0-1.8s) */}
        <div
          ref={heroTitleRef}
          className="pointer-events-none absolute inset-x-4 top-[14vh] z-20 mx-auto max-w-5xl px-2 sm:inset-x-10"
          style={{ transformOrigin: 'left center' }}
        >
          <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.28em] text-sky-300 uppercase">
            North India Winter Rail Corridor
          </p>
          <h1 className="text-[clamp(2.7rem,8.2vw,6.4rem)] leading-[0.88] font-black tracking-tighter text-white uppercase drop-shadow-[0_14px_34px_rgba(0,0,0,0.75)]">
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
          className="pointer-events-none absolute right-5 bottom-[20vh] z-20 rounded-xl border border-sky-400/40 bg-[#07111e]/78 px-4 py-3 text-right backdrop-blur-md sm:right-12"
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
          className="pointer-events-none absolute inset-x-4 top-[28vh] z-20 mx-auto max-w-md rounded-2xl border border-amber-400/45 bg-[#0b1523]/80 px-6 py-4 text-center backdrop-blur-md"
          style={{ opacity: 0 }}
        >
          <p className="font-mono text-xs font-bold tracking-[0.24em] text-amber-300 uppercase">
            80M VISIBILITY
          </p>
          <p className="mt-1 text-2xl font-black tracking-tight text-white uppercase sm:text-3xl">
            DELAYS COMPOUND.
          </p>
        </div>

        {/* Wall Slogan (T=3.3-6.5s) */}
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

        {/* Glass Fog Card (T=3.9-6.2s) */}
        <div
          ref={fogCardRef}
          className="group absolute left-4 top-[34vh] z-20 w-[min(92vw,370px)] rounded-2xl border border-rose-400/40 bg-[#0c1624]/84 p-5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)] backdrop-blur-md transition-transform duration-300 hover:-translate-y-1 sm:left-10"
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
            80m vis · +52m delay · RED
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
                className={`rounded-2xl border ${card.accent} bg-[#0b1523]/86 p-4 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)] backdrop-blur-md transition-all duration-300 ${card.tilt} ${card.hoverLift}`}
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

        {/* 2 Overview Slides (T=7.7-9.8s) */}
        <div
          ref={overviewRef}
          className="absolute inset-x-4 bottom-[6vh] z-30 mx-auto max-w-2xl"
          style={{ opacity: 0, pointerEvents: 'none' }}
        >
          <div className="rounded-2xl border border-white/15 bg-[#07111e]/82 px-6 py-5 text-center shadow-[0_24px_64px_-20px_rgba(0,0,0,0.92)] backdrop-blur-md">
            {activeSlide === 0 ? (
              <div className="space-y-3">
                <p className="font-mono text-[11px] font-semibold tracking-[0.24em] text-sky-300 uppercase">
                  6 Live Stations · 11 Curated Corridors
                </p>
                <h2 className="text-2xl font-black tracking-tight text-white uppercase sm:text-3xl">
                  TRACK BEFORE IT BREAKS.
                </h2>
                <button
                  type="button"
                  onClick={onOpenMonitor}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-sky-300/70 bg-transparent px-6 py-2 text-sm font-semibold text-sky-200 transition-colors hover:bg-sky-400/15 hover:text-white"
                >
                  <span>Open Live Monitor</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-[0.2em] text-emerald-300 uppercase">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  Live irctc.dev + Open-Meteo on AWS
                </p>
                <h2 className="text-2xl font-black tracking-tight text-white uppercase sm:text-3xl">
                  EVENT-DRIVEN PRECISION
                </h2>
                <button
                  type="button"
                  onClick={onOpenMonitor}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-sky-400 to-emerald-400 px-6 py-2 text-sm font-bold text-slate-950 shadow-[0_0_24px_rgba(16,185,129,0.4)] transition-transform hover:scale-[1.03]"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Open Live Monitor</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="mt-4 flex items-center justify-center gap-4">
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

        {/* Initial Scroll Cue */}
        <div
          ref={scrollHintRef}
          className="pointer-events-none absolute inset-x-0 bottom-7 z-20 flex flex-col items-center gap-1.5 text-center"
        >
          <span className="rounded-full border border-sky-300/30 bg-[#050b14]/65 px-3.5 py-1 font-mono text-[11px] font-medium tracking-[0.2em] text-sky-200 uppercase backdrop-blur-sm">
            Scroll to fly through the fog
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
          <div className="flex items-center gap-2.5">
            <img
              src="/kohraconnect-logo.jpg"
              alt="KohraConnect logo"
              width={28}
              height={28}
              className="h-7 w-7 shrink-0 rounded-lg border border-amber-400/30 object-cover shadow-sm"
            />
            <span className="font-mono text-base font-black tracking-tight uppercase">
              <span className="text-white">KOHRA</span>
              <span className="text-sky-400">CONNECT</span>
            </span>
          </div>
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
            className="h-full w-full origin-left bg-gradient-to-r from-sky-400 to-emerald-400"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      )}
    </header>
  );
}
