/**
 * Three.js WebGL2 HDR cinematic lane renderer.
 *
 * Refined art direction:
 * - Pure deep-void backdrop with silky domain-warped GLSL dynamic fluid currents
 *   (no skeuomorphic fretboard panel; true RGBA alpha in transparent mode)
 * - Large, high-contrast, phone-readable fret typography inside sleek dark-core notes
 * - Eye-comfortable restrained HDR bloom (no blinding glare or light pollution)
 * - Faithful Phigros geometric hit effect: razor-thin axis-aligned square, 45° diamond,
 *   rotating opposite broken arcs, center pin-dot, rotating flat square shards + rich 3D particle bursts
 * - Physical 3D luminous guitar strings with pluck vibration & live bend deflection
 *
 * Every animation is purely deterministic from `frame.clockMs` / `frame.visualTick`
 * so live preview and offline video export match frame-for-frame.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { TICKS_PER_QUARTER, tickAtTime, timeAtTick } from '../timeline';
import type {
  AppearanceSettings,
  LaneNote,
  LoadedScore,
  ProjectSettings,
  TrackScore,
} from '../types';
import type { HitEffects } from './effects';
import {
  bendDeflectionPx,
  computeGeometry,
  drawHudOverlay,
  laneNoteColor,
  sampleBendValue,
  type LaneAssets,
  type LaneFrame,
  type LaneGeometry,
} from './lane';

const WORLD_SCALE = 0.01; // 100 px = 1 world unit
const MAX_NOTES = 220;
const MAX_BEATS = 64;
const MAX_CHORDS = 96;
const MAX_PARTICLES = 1600;
const MAX_RIBBON_TRIS = 14000;
const MAX_STRINGS = 12;
const STRING_SEGMENTS = 72;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function easeOutCubic(t: number): number {
  const p = 1 - clamp01(t);
  return 1 - p * p * p;
}

function easeOutQuint(t: number): number {
  const p = 1 - clamp01(t);
  return 1 - p * p * p * p * p;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Deterministic PRNG seeded by integer (keeps preview & offline export 100% identical). */
function hash01(seed: number): number {
  let x = (seed | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function hexToColor(hex: string, fallback = 0x3ee8ff): THREE.Color {
  const c = new THREE.Color();
  try {
    c.set(hex);
  } catch {
    c.setHex(fallback);
  }
  return c;
}

function pxToWorldX(px: number, width: number): number {
  return (px - width * 0.5) * WORLD_SCALE;
}

function pxToWorldY(py: number, height: number): number {
  return (height * 0.5 - py) * WORLD_SCALE;
}

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(r, hw * 0.96, hh * 0.96);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + cr, -hh);
  shape.lineTo(hw - cr, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  shape.lineTo(hw, hh - cr);
  shape.quadraticCurveTo(hw, hh, hw - cr, hh);
  shape.lineTo(-hw + cr, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  shape.lineTo(-hw, -hh + cr);
  shape.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return shape;
}

function createDiamondShape(w: number, h: number): THREE.Shape {
  const hw = w * 0.54;
  const hh = h * 0.54;
  const shape = new THREE.Shape();
  shape.moveTo(0, hh);
  shape.lineTo(hw, 0);
  shape.lineTo(0, -hh);
  shape.lineTo(-hw, 0);
  shape.closePath();
  return shape;
}

/** Final ACES Filmic + subtle Chromatic Aberration + Vignette + Alpha/Black Edge finish shader. */
const CinematicFinishShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uChromatic: { value: 0.0012 },
    uVignette: { value: 0.24 },
    uTransparent: { value: 0.0 },
    uBlackEdgeFade: { value: 0.0 },
    uExposure: { value: 1.02 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uChromatic;
    uniform float uVignette;
    uniform float uTransparent;
    uniform float uBlackEdgeFade;
    uniform float uExposure;
    varying vec2 vUv;

    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    vec3 linearToSRGB(vec3 c) {
      return mix(
        c * 12.92,
        1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
        step(vec3(0.0031308), c)
      );
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);
      vec2 dir = dist > 0.0001 ? centered / dist : vec2(0.0);
      vec2 shift = dir * uChromatic * (0.2 + dist * 1.2);

      vec4 centerSample = texture2D(tDiffuse, vUv);
      vec3 hdr;
      if (uChromatic > 0.00005) {
        float r = texture2D(tDiffuse, clamp(vUv + shift, 0.0, 1.0)).r;
        float g = centerSample.g;
        float b = texture2D(tDiffuse, clamp(vUv - shift, 0.0, 1.0)).b;
        hdr = vec3(r, g, b);
      } else {
        hdr = centerSample.rgb;
      }

      hdr *= uExposure;

      if (uTransparent < 0.5 && uBlackEdgeFade < 0.5 && uVignette > 0.001) {
        float vig = 1.0 - smoothstep(0.42, 0.96, dist) * uVignette;
        hdr *= vig;
      }

      vec3 mapped = linearToSRGB(acesFilm(hdr));

      if (uTransparent > 0.5) {
        float glowLuma = max(mapped.r, max(mapped.g, mapped.b));
        float bloomAlpha = smoothstep(0.05, 0.72, glowLuma) * 0.9;
        float alpha = clamp(max(centerSample.a, bloomAlpha), 0.0, 1.0);
        vec3 col = alpha > 0.004 ? clamp(mapped / max(alpha, 0.45), 0.0, 1.0) : vec3(0.0);
        gl_FragColor = vec4(col, alpha);
        return;
      }

      if (uBlackEdgeFade > 0.5) {
        float ex = smoothstep(0.0, 0.032, min(vUv.x, 1.0 - vUv.x));
        float ey = smoothstep(0.0, 0.032, min(vUv.y, 1.0 - vUv.y));
        mapped *= ex * ey;
      }

      gl_FragColor = vec4(mapped, 1.0);
    }
  `,
};

/**
 * Deep Void + Dynamic Fluid Ink Backdrop Shader:
 * Smooth domain-warped FBM fluid currents drifting organically through dark void space,
 * with delicate restrained tonal accents (zero eye fatigue, no skeuomorphic panels).
 */
const VoidFluidShader = {
  uniforms: {
    uTop: { value: new THREE.Color('#03040a') },
    uBottom: { value: new THREE.Color('#090810') },
    uAccent: { value: new THREE.Color('#ffb84d') },
    uAccent2: { value: new THREE.Color('#5ce6f2') },
    uGlow: { value: 0.6 },
    uFluid: { value: 1.0 },
    uEnergy: { value: 0.0 },
    uTime: { value: 0.0 },
    uHitUv: { value: new THREE.Vector2(0.22, 0.5) },
    uHasTex: { value: 0.0 },
    uTex: { value: null as THREE.Texture | null },
    uDim: { value: 0.45 },
    uAspect: { value: 16 / 9 },
    uTexAspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.9999, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uTop;
    uniform vec3 uBottom;
    uniform vec3 uAccent;
    uniform vec3 uAccent2;
    uniform float uGlow;
    uniform float uFluid;
    uniform float uEnergy;
    uniform float uTime;
    uniform vec2 uHitUv;
    uniform float uHasTex;
    uniform sampler2D uTex;
    uniform float uDim;
    uniform float uAspect;
    uniform float uTexAspect;
    varying vec2 vUv;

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
      float a = 0.5;
      mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = rot * p * 2.02 + vec2(1.7, 9.2);
        a *= 0.5;
      }
      return v;
    }

    void main() {
      // Deep void base
      vec3 base = mix(uBottom * 0.42, uTop * 0.55, smoothstep(0.0, 1.0, vUv.y));

      if (uHasTex > 0.5) {
        vec2 uv = vUv;
        if (uTexAspect > uAspect) {
          float scale = uAspect / max(0.001, uTexAspect);
          uv.x = (uv.x - 0.5) * scale + 0.5;
        } else {
          float scale = uTexAspect / max(0.001, uAspect);
          uv.y = (uv.y - 0.5) * scale + 0.5;
        }
        vec3 img = texture2D(uTex, uv).rgb;
        base = mix(img, base * 0.25, uDim);
      }

      // Silky domain-warped dynamic fluid silk drifting in the void
      vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0) * 1.85;
      float t = uTime * 0.16;

      vec2 q = vec2(
        fbm(p + vec2(t * 0.7, -t * 0.35)),
        fbm(p + vec2(-t * 0.45 + 5.2, t * 0.55 + 1.3))
      );
      vec2 r = vec2(
        fbm(p + 2.6 * q + vec2(1.7 - t * 0.4, 9.2 + t * 0.25)),
        fbm(p + 2.6 * q + vec2(8.3 + t * 0.3, 2.8 - t * 0.45))
      );
      float f = fbm(p + 2.2 * r);

      // Fine silk filament highlights along fluid ridges (restrained, low-glare!)
      float ridge = smoothstep(0.42, 0.78, f);
      float curl = smoothstep(0.32, 0.85, length(r - 0.5) * 1.45);
      float fineSilk = pow(clamp(1.0 - abs(f - 0.54) * 5.2, 0.0, 1.0), 2.4);

      vec3 deepIndigo = vec3(0.008, 0.014, 0.036);
      vec3 fluidCol = mix(deepIndigo, uAccent2 * 0.16, curl * 0.65);
      fluidCol = mix(fluidCol, uAccent * 0.12, ridge * 0.55);
      fluidCol += mix(uAccent2, uAccent, 0.45) * fineSilk * 0.052;

      // Distant cosmic void: never illuminated or flashed by foreground note hits
      vec3 col = base * 0.65 + fluidCol * (0.48 + uGlow * 0.42) * uFluid;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/** Dynamic vertex-colored ribbon/quad mesh (zero per-frame GPU allocation). */
class DynamicRibbonLayer {
  readonly mesh: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  private readonly maxVertices: number;
  private vertexCount = 0;

  constructor(maxTriangles: number, additive: boolean) {
    this.maxVertices = maxTriangles * 3;
    this.positions = new Float32Array(this.maxVertices * 3);
    this.colors = new Float32Array(this.maxVertices * 4);
    this.geometry = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(this.colors, 4);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', posAttr);
    this.geometry.setAttribute('color', colAttr);

    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  reset(): void {
    this.vertexCount = 0;
  }

  pushQuad(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    rA: number, gA: number, bA: number, aA: number,
    rB: number, gB: number, bB: number, aB: number,
  ): void {
    if (this.vertexCount + 6 > this.maxVertices) return;
    const p = this.positions;
    const c = this.colors;
    let pi = this.vertexCount * 3;
    let ci = this.vertexCount * 4;

    p[pi++] = x0; p[pi++] = y0; p[pi++] = z0;
    p[pi++] = x1; p[pi++] = y1; p[pi++] = z1;
    p[pi++] = x2; p[pi++] = y2; p[pi++] = z2;

    p[pi++] = x0; p[pi++] = y0; p[pi++] = z0;
    p[pi++] = x2; p[pi++] = y2; p[pi++] = z2;
    p[pi++] = x3; p[pi++] = y3; p[pi++] = z3;

    c[ci++] = rA; c[ci++] = gA; c[ci++] = bA; c[ci++] = aA;
    c[ci++] = rA; c[ci++] = gA; c[ci++] = bA; c[ci++] = aA;
    c[ci++] = rB; c[ci++] = gB; c[ci++] = bB; c[ci++] = aB;

    c[ci++] = rA; c[ci++] = gA; c[ci++] = bA; c[ci++] = aA;
    c[ci++] = rB; c[ci++] = gB; c[ci++] = bB; c[ci++] = aB;
    c[ci++] = rB; c[ci++] = gB; c[ci++] = bB; c[ci++] = aB;

    this.vertexCount += 6;
  }

  /** Push a crisp filled rotated square (for Phigros flat shards). */
  pushRotatedSquare(
    cx: number, cy: number, cz: number,
    halfSize: number, rot: number,
    r: number, g: number, b: number, a: number,
  ): void {
    const co = Math.cos(rot) * halfSize;
    const si = Math.sin(rot) * halfSize;
    const x0 = cx - co + si; const y0 = cy - si - co;
    const x1 = cx + co + si; const y1 = cy + si - co;
    const x2 = cx + co - si; const y2 = cy + si + co;
    const x3 = cx - co - si; const y3 = cy - si + co;
    this.pushQuad(x0, y0, cz, x1, y1, cz, x2, y2, cz, x3, y3, cz, r, g, b, a, r, g, b, a);
  }

  /** Push a razor-thin mitered hollow square / diamond frame (exact Phigros geometry). */
  pushHollowSquare(
    cx: number, cy: number, cz: number,
    halfOuter: number, strokeW: number, rot: number,
    r: number, g: number, b: number, a: number,
  ): void {
    const ho = halfOuter;
    const hi = Math.max(0.001, halfOuter - strokeW);
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const ox: number[] = [];
    const oy: number[] = [];
    const ix: number[] = [];
    const iy: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const dx = corners[i][0];
      const dy = corners[i][1];
      ox.push(cx + (dx * cosR - dy * sinR) * ho);
      oy.push(cy + (dx * sinR + dy * cosR) * ho);
      ix.push(cx + (dx * cosR - dy * sinR) * hi);
      iy.push(cy + (dx * sinR + dy * cosR) * hi);
    }
    for (let i = 0; i < 4; i += 1) {
      const ni = (i + 1) % 4;
      this.pushQuad(
        ox[i], oy[i], cz,
        ix[i], iy[i], cz,
        ix[ni], iy[ni], cz,
        ox[ni], oy[ni], cz,
        r, g, b, a, r, g, b, a,
      );
    }
  }

  /** Push a crisp circular arc stroke (for Phigros rotating opposite broken arcs & ripples). */
  pushArc(
    cx: number, cy: number, cz: number,
    radius: number, halfWidth: number,
    startAng: number, endAng: number, segments: number,
    r: number, g: number, b: number, a: number,
  ): void {
    const rOut = radius + halfWidth;
    const rIn = Math.max(0.001, radius - halfWidth);
    for (let i = 0; i < segments; i += 1) {
      const a0 = startAng + (endAng - startAng) * (i / segments);
      const a1 = startAng + (endAng - startAng) * ((i + 1) / segments);
      const c0 = Math.cos(a0); const s0 = Math.sin(a0);
      const c1 = Math.cos(a1); const s1 = Math.sin(a1);
      this.pushQuad(
        cx + c0 * rOut, cy + s0 * rOut, cz,
        cx + c0 * rIn, cy + s0 * rIn, cz,
        cx + c1 * rIn, cy + s1 * rIn, cz,
        cx + c1 * rOut, cy + s1 * rOut, cz,
        r, g, b, a, r, g, b, a,
      );
    }
  }

  /** Push a flat translucent circle disc (Phigros flat inner halo & center dot). */
  pushDisc(
    cx: number, cy: number, cz: number,
    radius: number, segments: number,
    r: number, g: number, b: number, a: number,
  ): void {
    if (this.vertexCount + segments * 3 > this.maxVertices) return;
    const p = this.positions;
    const c = this.colors;
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      let pi = this.vertexCount * 3;
      let ci = this.vertexCount * 4;
      p[pi++] = cx; p[pi++] = cy; p[pi++] = cz;
      p[pi++] = cx + Math.cos(a0) * radius; p[pi++] = cy + Math.sin(a0) * radius; p[pi++] = cz;
      p[pi++] = cx + Math.cos(a1) * radius; p[pi++] = cy + Math.sin(a1) * radius; p[pi++] = cz;
      for (let k = 0; k < 3; k += 1) {
        c[ci++] = r; c[ci++] = g; c[ci++] = b; c[ci++] = a;
      }
      this.vertexCount += 3;
    }
  }

  /** Push a polyline strip of given half-widths and colors. */
  pushStrip(
    pts: Array<{ x: number; y: number; z: number; hw: number; r: number; g: number; b: number; a: number }>,
  ): void {
    if (pts.length < 2) return;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-5) continue;
      const nx = -dy / len;
      const ny = dx / len;
      this.pushQuad(
        a.x + nx * a.hw, a.y + ny * a.hw, a.z,
        a.x - nx * a.hw, a.y - ny * a.hw, a.z,
        b.x - nx * b.hw, b.y - ny * b.hw, b.z,
        b.x + nx * b.hw, b.y + ny * b.hw, b.z,
        a.r, a.g, a.b, a.a,
        b.r, b.g, b.b, b.a,
      );
    }
  }

  commit(): void {
    this.geometry.setDrawRange(0, this.vertexCount);
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.mesh.visible = this.vertexCount > 0;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

interface PooledNoteVisual {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  rimMesh: THREE.Mesh;
  glyphMesh: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshBasicMaterial;
  glyphMat: THREE.MeshBasicMaterial;
}

interface ActiveBendInfo {
  stringIdx: number;
  note: LaneNote;
  value: number;
  deflectionPx: number;
  color: THREE.Color;
  tension: number;
}

/** High-DPI cached canvas texture factory for huge, phone-readable 3D fret numbers. */
class GlyphTextureCache {
  private readonly cache = new Map<string, THREE.CanvasTexture>();
  private readonly maxEntries = 160;

  get(text: string, colorHex: string, fontFamily: string): THREE.CanvasTexture {
    const key = `${text}|${colorHex}|${fontFamily}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.get(oldestKey)?.dispose();
        this.cache.delete(oldestKey);
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 256, 256);
      const len = Math.max(1, text.length);
      // Oversized bold numerals tuned for effortless phone-screen readability
      const fontSize = len <= 1 ? 196 : len === 2 ? 166 : 124;
      ctx.font = `900 ${fontSize}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 28;
      ctx.strokeStyle = 'rgba(2, 4, 10, 0.96)';
      ctx.strokeText(text, 128, 132);
      ctx.fillStyle = colorHex;
      ctx.fillText(text, 128, 132);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    this.cache.set(key, texture);
    return texture;
  }

  dispose(): void {
    for (const tex of this.cache.values()) tex.dispose();
    this.cache.clear();
  }
}

export class WebGLLaneRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly renderPass: RenderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly finishPass: ShaderPass;

  // Void + Dynamic Fluid backdrop scene
  private readonly bgScene: THREE.Scene;
  private readonly bgCamera: THREE.OrthographicCamera;
  private readonly bgMat: THREE.ShaderMaterial;
  private readonly bgQuad: THREE.Mesh;
  private bgImageSource: HTMLImageElement | null = null;
  private bgImageTexture: THREE.Texture | null = null;

  // Lighting
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.PointLight;

  // Dynamic geometry layers
  private readonly stringsLayer: DynamicRibbonLayer;
  private readonly ribbonsNormal: DynamicRibbonLayer;
  private readonly ribbonsAdditive: DynamicRibbonLayer;
  private readonly vfxFlatLayer: DynamicRibbonLayer;

  // Graceful tapered celestial playhead meridian (no stiff bar, no 6 arbitrary boxes!)
  private readonly bendReceptors: THREE.Mesh[] = [];

  // Shared note geometries
  private readonly noteBodyGeos: Record<'capsule' | 'circle' | 'square' | 'diamond', THREE.BufferGeometry>;
  private readonly noteRimGeos: Record<'capsule' | 'circle' | 'square' | 'diamond', THREE.BufferGeometry>;
  private readonly glyphPlaneGeo: THREE.PlaneGeometry;
  private readonly notePool: PooledNoteVisual[] = [];
  private readonly glyphs = new GlyphTextureCache();

  // Beat bars & chord bridges
  private readonly beatPool: THREE.Mesh[] = [];
  private readonly chordPool: THREE.Mesh[] = [];

  // Rich 3D particle bursts (crisp sparkling motes)
  private readonly particlePositions: Float32Array;
  private readonly particleColors: Float32Array;
  private readonly particleGeo: THREE.BufferGeometry;
  private readonly particlePoints: THREE.Points;

  private width = 0;
  private height = 0;
  private disposed = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 140);

    // Balanced studio lighting for dark-obsidian beveled 3D note bodies
    this.scene.add(new THREE.AmbientLight(0xdbe8ff, 0.85));
    this.keyLight = new THREE.DirectionalLight(0xfff4e0, 1.45);
    this.keyLight.position.set(-4, 6, 12);
    this.scene.add(this.keyLight);
    this.rimLight = new THREE.PointLight(0x3ee8ff, 2.0, 28, 1.5);
    this.rimLight.position.set(0, 0, 4.5);
    this.scene.add(this.rimLight);

    // Full-screen Deep Void + Dynamic Fluid backdrop scene
    this.bgScene = new THREE.Scene();
    this.bgCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.bgMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(VoidFluidShader.uniforms),
      vertexShader: VoidFluidShader.vertexShader,
      fragmentShader: VoidFluidShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.bgQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bgMat);
    this.bgScene.add(this.bgQuad);

    // HDR RenderTarget + Restrained Eye-Friendly Post-Processing
    this.renderTarget = new THREE.WebGLRenderTarget(1280, 720, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.composer = new EffectComposer(this.renderer, this.renderTarget);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.renderPass.clear = false;
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.14, 0.30, 0.96);
    this.finishPass = new ShaderPass(CinematicFinishShader);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.finishPass);

    // Dynamic ribbon & flat-geometry VFX layers
    this.stringsLayer = new DynamicRibbonLayer(MAX_STRINGS * STRING_SEGMENTS * 6, false);
    this.stringsLayer.mesh.renderOrder = 2;
    this.scene.add(this.stringsLayer.mesh);

    this.ribbonsNormal = new DynamicRibbonLayer(MAX_RIBBON_TRIS, false);
    this.ribbonsNormal.mesh.renderOrder = 4;
    this.scene.add(this.ribbonsNormal.mesh);

    this.ribbonsAdditive = new DynamicRibbonLayer(MAX_RIBBON_TRIS, true);
    this.ribbonsAdditive.mesh.renderOrder = 6;
    this.scene.add(this.ribbonsAdditive.mesh);

    // Dedicated flat-geometry source-over VFX layer for authentic razor-thin Phigros hit effects
    this.vfxFlatLayer = new DynamicRibbonLayer(MAX_RIBBON_TRIS, false);
    this.vfxFlatLayer.mesh.renderOrder = 15;
    this.scene.add(this.vfxFlatLayer.mesh);

    // Riding focal bead shown ONLY on strings actively undergoing a pitch bend
    const bendRecGeo = new THREE.RingGeometry(0.28, 0.46, 24);
    for (let i = 0; i < MAX_STRINGS; i += 1) {
      const bRec = new THREE.Mesh(
        bendRecGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffc864,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      bRec.visible = false;
      bRec.renderOrder = 10;
      this.scene.add(bRec);
      this.bendReceptors.push(bRec);
    }

    // Shared beveled note geometries
    const extrudeOpts: THREE.ExtrudeGeometryOptions = {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.036,
      bevelSize: 0.032,
      bevelSegments: 3,
      curveSegments: 12,
    };
    const rimExtrudeOpts: THREE.ExtrudeGeometryOptions = {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 12,
    };

    const makeCentered = (shape: THREE.Shape, opts: THREE.ExtrudeGeometryOptions) => {
      const geo = new THREE.ExtrudeGeometry(shape, opts);
      geo.center();
      return geo;
    };

    this.noteBodyGeos = {
      capsule: makeCentered(createRoundedRectShape(0.96, 0.96, 0.34), extrudeOpts),
      circle: makeCentered(createRoundedRectShape(0.96, 0.96, 0.46), extrudeOpts),
      square: makeCentered(createRoundedRectShape(0.96, 0.96, 0.14), extrudeOpts),
      diamond: makeCentered(createDiamondShape(0.98, 0.98), extrudeOpts),
    };
    this.noteRimGeos = {
      capsule: makeCentered(createRoundedRectShape(1.06, 1.06, 0.38), rimExtrudeOpts),
      circle: makeCentered(createRoundedRectShape(1.06, 1.06, 0.51), rimExtrudeOpts),
      square: makeCentered(createRoundedRectShape(1.06, 1.06, 0.17), rimExtrudeOpts),
      diamond: makeCentered(createDiamondShape(1.08, 1.08), rimExtrudeOpts),
    };
    // Oversized glyph plane so fret numbers fill the note body cleanly for mobile legibility
    this.glyphPlaneGeo = new THREE.PlaneGeometry(1.04, 1.04);

    for (let i = 0; i < MAX_NOTES; i += 1) {
      const group = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x090c14,
        emissive: 0x3ee8ff,
        emissiveIntensity: 0.12,
        metalness: 0.38,
        roughness: 0.28,
        transparent: true,
        opacity: 0.97,
      });
      const bodyMesh = new THREE.Mesh(this.noteBodyGeos.capsule, bodyMat);
      bodyMesh.renderOrder = 12;

      const rimMat = new THREE.MeshBasicMaterial({
        color: 0x3ee8ff,
        transparent: true,
        opacity: 0.92,
      });
      const rimMesh = new THREE.Mesh(this.noteRimGeos.capsule, rimMat);
      rimMesh.position.z = -0.022;
      rimMesh.renderOrder = 11;

      const glyphMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        depthWrite: false,
      });
      const glyphMesh = new THREE.Mesh(this.glyphPlaneGeo, glyphMat);
      glyphMesh.position.z = 0.12;
      glyphMesh.renderOrder = 13;

      group.add(rimMesh, bodyMesh, glyphMesh);
      group.visible = false;
      this.scene.add(group);
      this.notePool.push({ group, bodyMesh, rimMesh, glyphMesh, bodyMat, rimMat, glyphMat });
    }

    // Beat guide planes
    const unitPlane = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < MAX_BEATS; i += 1) {
      const mesh = new THREE.Mesh(
        unitPlane,
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
        }),
      );
      mesh.visible = false;
      mesh.renderOrder = 1;
      this.scene.add(mesh);
      this.beatPool.push(mesh);
    }

    // Chord bridges
    for (let i = 0; i < MAX_CHORDS; i += 1) {
      const mesh = new THREE.Mesh(
        unitPlane,
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
        }),
      );
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.scene.add(mesh);
      this.chordPool.push(mesh);
    }

    // Rich crisp 3D micro-particle sparks flying out on hits
    this.particlePositions = new Float32Array(MAX_PARTICLES * 3);
    this.particleColors = new Float32Array(MAX_PARTICLES * 3);
    this.particleGeo = new THREE.BufferGeometry();
    const pPos = new THREE.BufferAttribute(this.particlePositions, 3);
    pPos.setUsage(THREE.DynamicDrawUsage);
    const pCol = new THREE.BufferAttribute(this.particleColors, 3);
    pCol.setUsage(THREE.DynamicDrawUsage);
    this.particleGeo.setAttribute('position', pPos);
    this.particleGeo.setAttribute('color', pCol);
    const particleMat = new THREE.PointsMaterial({
      size: 0.16,
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      map: this.createSoftParticleTexture(),
    });
    this.particlePoints = new THREE.Points(this.particleGeo, particleMat);
    this.particlePoints.frustumCulled = false;
    this.particlePoints.renderOrder = 17;
    this.scene.add(this.particlePoints);
  }

  private createSoftParticleTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.24, 'rgba(255,255,255,0.88)');
      g.addColorStop(0.55, 'rgba(255,255,255,0.22)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private ensureSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private syncBackgroundTexture(image: HTMLImageElement | null): void {
    if (image === this.bgImageSource) return;
    if (this.bgImageTexture) {
      this.bgImageTexture.dispose();
      this.bgImageTexture = null;
    }
    this.bgImageSource = image;
    if (image && image.complete && image.naturalWidth > 0) {
      const tex = new THREE.Texture(image);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      this.bgImageTexture = tex;
    }
  }

  private computeHitEnergy(track: TrackScore, clockMs: number): number {
    let energy = 0;
    const notes = track.notes;
    for (let i = 0; i < notes.length; i += 1) {
      const dt = clockMs - notes[i].timeMs;
      if (dt < -10) break;
      if (dt <= 380) {
        const k = Math.exp(-dt / 120);
        energy = Math.max(energy, k);
      }
    }
    return clamp01(energy);
  }

  private computeStringEnergies(track: TrackScore, clockMs: number, stringCount: number): Float32Array {
    const out = new Float32Array(stringCount);
    const notes = track.notes;
    for (let i = 0; i < notes.length; i += 1) {
      const n = notes[i];
      const dt = clockMs - n.timeMs;
      if (dt < -10) break;
      const idx = n.string - 1;
      if (idx < 0 || idx >= stringCount) continue;
      if (dt <= 520) {
        const e = Math.exp(-dt / 165);
        if (e > out[idx]) out[idx] = e;
      } else if (clockMs <= n.endTimeMs) {
        if (0.30 > out[idx]) out[idx] = 0.30;
      }
    }
    return out;
  }

  private collectBends(
    track: TrackScore,
    geometry: LaneGeometry,
    appearance: AppearanceSettings,
    clockMs: number,
  ): Map<number, ActiveBendInfo> {
    const map = new Map<number, ActiveBendInfo>();
    if (!appearance.showBendEffects) return map;
    for (const note of track.notes) {
      if (!note.bendPoints || note.bendPoints.length < 2) continue;
      const dur = Math.max(40, note.durationMs);
      const elapsed = clockMs - note.timeMs;
      if (elapsed < -20 || elapsed > dur + 260) continue;

      let value = 0;
      if (elapsed <= dur) {
        const u = clamp01(elapsed / dur);
        value = sampleBendValue(note.bendPoints, u);
      } else {
        const endVal = sampleBendValue(note.bendPoints, 1);
        const rel = clamp01((elapsed - dur) / 240);
        value = endVal * Math.exp(-rel * 5.2) * Math.cos(rel * Math.PI * 2.5);
      }
      if (Math.abs(value) < 0.04) continue;
      const deflectionPx = bendDeflectionPx(value, geometry, appearance);
      const stringIdx = note.string - 1;
      map.set(stringIdx, {
        stringIdx,
        note,
        value,
        deflectionPx,
        color: hexToColor(laneNoteColor(note, appearance)),
        tension: clamp01(Math.abs(value) / 4),
      });
    }
    return map;
  }

  private updateCamera(
    geometry: LaneGeometry,
    settings: ProjectSettings,
    frame: LaneFrame,
    hitEnergy: number,
  ): void {
    const { height, orientation } = geometry;
    const tilt = clamp01(settings.appearance.webglCameraTilt ?? 0.36);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfH = (height * 0.5) * WORLD_SCALE;
    const baseDist = halfH / Math.tan(fovRad * 0.5);

    const tSec = frame.clockMs * 0.001;
    const breatheX = Math.sin(tSec * 0.65) * 0.12 * tilt;
    const breatheY = Math.cos(tSec * 0.48) * 0.08 * tilt;
    const recoilZ = -hitEnergy * 0.12 * tilt * clamp01(settings.appearance.hitFlash);

    const perspBoost = settings.layout.perspectiveAxis !== 'off'
      ? clamp(Math.abs(settings.layout.perspectiveAngle) / 60, 0, 1) * 0.35
      : 0;
    const effectiveTilt = clamp(tilt + perspBoost, 0, 1.15);

    if (orientation === 'horizontal') {
      const yaw = effectiveTilt * 0.22;
      const pitch = effectiveTilt * 0.16;
      const dist = baseDist * (1 + effectiveTilt * 0.06) + recoilZ;
      const camX = -Math.sin(yaw) * dist + breatheX;
      const camY = -Math.sin(pitch) * dist + breatheY;
      const camZ = Math.cos(yaw) * Math.cos(pitch) * dist;
      this.camera.position.set(camX, camY, camZ);
      this.camera.lookAt(effectiveTilt * 0.35, 0, 0);
    } else {
      const pitch = effectiveTilt * 0.44;
      const dist = baseDist * (1 + effectiveTilt * 0.1) + recoilZ;
      const camX = breatheX;
      const camY = -Math.sin(pitch) * dist + breatheY;
      const camZ = Math.cos(pitch) * dist;
      this.camera.position.set(camX, camY, camZ);
      this.camera.lookAt(0, effectiveTilt * 0.5, 0);
    }
    this.camera.updateMatrixWorld();
  }

  /** Render one complete frame into this renderer's WebGL canvas. */
  render(
    width: number,
    height: number,
    score: LoadedScore,
    track: TrackScore,
    settings: ProjectSettings,
    frame: LaneFrame,
    _effects: HitEffects,
    assets: LaneAssets,
  ): LaneGeometry {
    this.ensureSize(width, height);
    const geometry = computeGeometry(width, height, track, settings);
    const appearance = settings.appearance;
    const layout = settings.layout;
    const horizontal = geometry.orientation === 'horizontal';
    const timeMode = layout.spacing === 'time';
    const clockMs = frame.clockMs;
    const effectClockMs = frame.effectClockMs ?? clockMs;
    const hitEnergy = this.computeHitEnergy(track, effectClockMs);
    const stringCount = Math.min(MAX_STRINGS, Math.max(1, geometry.stringCount));
    const stringEnergies = this.computeStringEnergies(track, effectClockMs, stringCount);
    const activeBends = this.collectBends(track, geometry, appearance, clockMs);

    const accent = hexToColor(appearance.accent, 0x3ee8ff);
    const accent2 = hexToColor(appearance.accent2, 0xff4fd8);
    const hitColor = hexToColor(appearance.hitLineColor, 0x3ee8ff);
    const stringBaseColor = hexToColor(appearance.stringColor, 0x9fc0d9);
    const goldColor = new THREE.Color(0xffcf66);
    const bendCoral = new THREE.Color(0xff6b3d);

    this.updateCamera(geometry, settings, frame, hitEnergy);
    this.rimLight.color.copy(accent);
    this.rimLight.intensity = 1.7;

    // 1. Update Deep Void + Dynamic Fluid backdrop uniforms
    this.syncBackgroundTexture(assets.backgroundImage);
    const isTransparent = appearance.backgroundMode === 'transparent';
    const isBlack = appearance.backgroundMode === 'black';
    if (!isTransparent && !isBlack) {
      this.bgMat.uniforms.uTop.value.copy(hexToColor(appearance.backgroundTop, 0x03040a));
      this.bgMat.uniforms.uBottom.value.copy(hexToColor(appearance.backgroundBottom, 0x090810));
      this.bgMat.uniforms.uAccent.value.copy(accent);
      this.bgMat.uniforms.uAccent2.value.copy(accent2);
      this.bgMat.uniforms.uGlow.value = appearance.laneGlow;
      this.bgMat.uniforms.uFluid.value = clamp(appearance.webglFluid ?? 1, 0, 1.5);
      this.bgMat.uniforms.uEnergy.value = hitEnergy;
      this.bgMat.uniforms.uTime.value = clockMs * 0.001;
      this.bgMat.uniforms.uHitUv.value.set(
        geometry.hitX / Math.max(1, width),
        1 - geometry.hitY / Math.max(1, height),
      );
      this.bgMat.uniforms.uHasTex.value = this.bgImageTexture ? 1.0 : 0.0;
      this.bgMat.uniforms.uTex.value = this.bgImageTexture;
      this.bgMat.uniforms.uDim.value = appearance.backgroundImageDim;
      this.bgMat.uniforms.uAspect.value = width / Math.max(1, height);
      this.bgMat.uniforms.uTexAspect.value = this.bgImageSource
        ? this.bgImageSource.naturalWidth / Math.max(1, this.bgImageSource.naturalHeight)
        : width / Math.max(1, height);
    }

    // 2. Reset dynamic geometry layers
    this.stringsLayer.reset();
    this.ribbonsNormal.reset();
    this.ribbonsAdditive.reset();
    this.vfxFlatLayer.reset();

    // 3. Draw Bolder, Sculptural 3D Luminous Guitar Strings floating freely in the Void
    const hitWX = pxToWorldX(geometry.hitX, width);
    const hitWY = pxToWorldY(geometry.hitY, height);
    const spanMargin = geometry.gap * (0.65 + appearance.hitLineExtension * 0.55);
    const wHalfW = width * 0.5 * WORLD_SCALE;
    const wHalfH = height * 0.5 * WORLD_SCALE;

    for (let i = 0; i < stringCount; i += 1) {
      const energy = stringEnergies[i] ?? 0;
      const bend = activeBends.get(i);
      // Substantially thicker, clearly legible metallic-silk guitar strings (graduated gauge)
      const gaugeFactor = 0.78 + (1 - i / Math.max(1, stringCount - 1)) * 0.55;
      const baseHalfW = Math.max(0.016, appearance.stringWidth * 0.0155 * geometry.unit * gaugeFactor);
      const col = stringBaseColor.clone().lerp(accent, 0.25 + energy * 0.55);
      if (bend) col.lerp(bendCoral, bend.tension * 0.78);
      // Steady silky luminosity (calm sheen, NO harsh flashing spike!)
      const hdrBoost = 0.88 + energy * 0.34 + (bend ? bend.tension * 0.45 : 0);
      const alpha = clamp01(appearance.stringOpacity + 0.32 + energy * 0.28 + (bend ? 0.25 : 0));

      const pts: Array<{ x: number; y: number; z: number; hw: number; r: number; g: number; b: number; a: number }> = [];
      const vibFreq = 46 + i * 7;
      const vibAmp = energy * 0.052 * geometry.unit;

      if (horizontal) {
        const baseY = pxToWorldY(geometry.stringYs[i] ?? geometry.cy, height);
        const startX = -wHalfW * 1.45;
        const endX = wHalfW * 1.58;
        const bendWorldDy = bend ? -bend.deflectionPx * WORLD_SCALE : 0;

        for (let s = 0; s <= STRING_SEGMENTS; s += 1) {
          const u = s / STRING_SEGMENTS;
          const wx = startX + (endX - startX) * u;
          const distFromHit = Math.abs(wx - hitWX);
          const bowRadius = wHalfW * 0.62;
          const bowT = clamp01(1 - distFromHit / bowRadius);
          const bowWeight = bowT * bowT * (3 - 2 * bowT);
          const vibEnvelope = Math.exp(-distFromHit * 0.52) * Math.sin(u * Math.PI);
          const vib = Math.sin(clockMs * 0.001 * vibFreq + u * 18) * vibAmp * vibEnvelope;
          const wy = baseY + bendWorldDy * bowWeight + vib;
          const wz = 0.012 + energy * 0.03 * Math.exp(-distFromHit * 0.7) + (bend ? bowWeight * 0.04 : 0);
          const edgeFade = isBlack ? clamp01(Math.sin(u * Math.PI) * 3.2) : 1;
          const localBoost = hdrBoost * (0.80 + 0.36 * Math.exp(-distFromHit * 0.42));
          pts.push({
            x: wx,
            y: wy,
            z: wz,
            hw: baseHalfW * (1 + energy * 0.32 * Math.exp(-distFromHit * 0.55)),
            r: col.r * localBoost,
            g: col.g * localBoost,
            b: col.b * localBoost,
            a: alpha * edgeFade,
          });
        }
      } else {
        const baseX = pxToWorldX(geometry.stringXs[i] ?? geometry.cx, width);
        const startY = -wHalfH * 1.12;
        const endY = wHalfH * 1.12;
        const bendWorldDx = bend ? bend.deflectionPx * WORLD_SCALE : 0;

        for (let s = 0; s <= STRING_SEGMENTS; s += 1) {
          const u = s / STRING_SEGMENTS;
          const wy = startY + (endY - startY) * u;
          const distFromHit = Math.abs(wy - hitWY);
          const bowRadius = wHalfH * 0.65;
          const bowT = clamp01(1 - distFromHit / bowRadius);
          const bowWeight = bowT * bowT * (3 - 2 * bowT);
          const vibEnvelope = Math.exp(-distFromHit * 0.52) * Math.sin(u * Math.PI);
          const vib = Math.sin(clockMs * 0.001 * vibFreq + u * 18) * vibAmp * vibEnvelope;
          const wx = baseX + bendWorldDx * bowWeight + vib;
          const wz = 0.012 + energy * 0.03 * Math.exp(-distFromHit * 0.7) + (bend ? bowWeight * 0.04 : 0);
          const edgeFade = isBlack ? clamp01(Math.sin(u * Math.PI) * 3.2) : 1;
          const localBoost = hdrBoost * (0.80 + 0.36 * Math.exp(-distFromHit * 0.42));
          pts.push({
            x: wx,
            y: wy,
            z: wz,
            hw: baseHalfW * (1 + energy * 0.32 * Math.exp(-distFromHit * 0.55)),
            r: col.r * localBoost,
            g: col.g * localBoost,
            b: col.b * localBoost,
            a: alpha * edgeFade,
          });
        }
      }
      this.stringsLayer.pushStrip(pts);
    }

    // 4. Artistic Tapered Celestial Light-Spindle Playhead Meridian (NO stiff bar, NO 6 boxes!)
    const hitVisible = appearance.showHitLine;
    if (hitVisible) {
      const gateLen = (geometry.span + spanMargin * 2.4) * WORLD_SCALE;
      const halfLen = gateLen * 0.5;
      const maxCoreHw = Math.max(0.016, appearance.hitLineWidth * 0.0062 * geometry.unit);
      const maxHaloHw = maxCoreHw * (5.2 + appearance.hitLineGlow * 4.2);
      const segs = 36;
      const tSec = clockMs * 0.001;

      const corePts: Array<{ x: number; y: number; z: number; hw: number; r: number; g: number; b: number; a: number }> = [];
      const veilPts: Array<{ x: number; y: number; z: number; hw: number; r: number; g: number; b: number; a: number }> = [];
      const whiteWarm = new THREE.Color(0xfff7e6);

      const laneMidX = pxToWorldX((geometry.left + geometry.right) * 0.5, width);
      const laneMidY = pxToWorldY((geometry.top + geometry.bottom) * 0.5, height);

      for (let s = 0; s <= segs; s += 1) {
        const u = s / segs; // 0..1 from one tapered needle tip to the other
        const centered = (u - 0.5) * 2; // -1..+1
        // Smooth graceful spindle taper: needle-thin tips -> silky ribbon across the strings
        const env = Math.pow(Math.max(0, Math.sin(u * Math.PI)), 1.35);
        // Subtle organic living shimmer drifting gently along the filament (calm, NOT strobing!)
        const shimmer = 0.88 + 0.12 * Math.sin(u * 10.0 - tSec * 2.1);
        const colCore = hitColor.clone().lerp(whiteWarm, 0.35 + env * 0.32);
        const colVeil = hitColor.clone().lerp(accent2, Math.abs(centered) * 0.45);
        const coreBoost = (0.95 + appearance.hitLineGlow * 0.32 + hitEnergy * 0.16) * shimmer;
        const veilBoost = (0.52 + appearance.hitLineGlow * 0.25 + hitEnergy * 0.12) * shimmer;

        const wx = horizontal ? hitWX : laneMidX + centered * halfLen;
        const wy = horizontal ? laneMidY + centered * halfLen : hitWY;

        corePts.push({
          x: wx,
          y: wy,
          z: 0.06,
          hw: maxCoreHw * (0.12 + 0.88 * env),
          r: colCore.r * coreBoost,
          g: colCore.g * coreBoost,
          b: colCore.b * coreBoost,
          a: clamp01(env * 0.96),
        });
        veilPts.push({
          x: wx,
          y: wy,
          z: 0.04,
          hw: maxHaloHw * (0.08 + 0.92 * env),
          r: colVeil.r * veilBoost,
          g: colVeil.g * veilBoost,
          b: colVeil.b * veilBoost,
          a: clamp01(env * (0.24 + appearance.hitLineGlow * 0.18)),
        });
      }
      this.ribbonsAdditive.pushStrip(veilPts);
      this.ribbonsAdditive.pushStrip(corePts);

      // Subtle liquid-light focal glint ONLY when a string is actively struck (soft, non-strobing)
      for (let i = 0; i < stringCount; i += 1) {
        const energy = stringEnergies[i] ?? 0;
        if (energy > 0.08) {
          const wx = horizontal ? hitWX : pxToWorldX(geometry.stringXs[i] ?? geometry.cx, width);
          const wy = horizontal ? pxToWorldY(geometry.stringYs[i] ?? geometry.cy, height) : hitWY;
          const softEnergy = energy * energy;
          const glintR = geometry.noteH * WORLD_SCALE * (0.14 + energy * 0.20);
          const glintCol = hitColor.clone().lerp(whiteWarm, 0.42);
          this.ribbonsAdditive.pushDisc(
            wx, wy, 0.09, glintR, 18,
            glintCol.r * (0.76 + energy * 0.22),
            glintCol.g * (0.76 + energy * 0.22),
            glintCol.b * (0.76 + energy * 0.22),
            clamp01(softEnergy * 0.32),
          );
        }
      }
    }

    for (let i = 0; i < MAX_STRINGS; i += 1) {
      const bRec = this.bendReceptors[i];
      if (!hitVisible || i >= stringCount) {
        bRec.visible = false;
        continue;
      }
      const bend = activeBends.get(i);
      if (bend) {
        const wx = horizontal ? hitWX : pxToWorldX(geometry.stringXs[i] ?? geometry.cx, width);
        const wy = horizontal ? pxToWorldY(geometry.stringYs[i] ?? geometry.cy, height) : hitWY;
        const bx = horizontal ? wx : wx + bend.deflectionPx * WORLD_SCALE;
        const by = horizontal ? wy - bend.deflectionPx * WORLD_SCALE : wy;
        const bs = geometry.noteH * WORLD_SCALE * (0.26 + bend.tension * 0.16);
        bRec.visible = true;
        bRec.position.set(bx, by, 0.12);
        bRec.scale.set(bs, bs, 1);
        const bm = bRec.material as THREE.MeshBasicMaterial;
        bm.color.copy(bendCoral).lerp(goldColor, 0.55).multiplyScalar(1.22);

        this.ribbonsAdditive.pushStrip([
          { x: wx, y: wy, z: 0.08, hw: 0.016, r: bend.color.r * 0.85, g: bend.color.g * 0.85, b: bend.color.b * 0.85, a: 0.55 },
          { x: bx, y: by, z: 0.10, hw: 0.026, r: goldColor.r * 1.15, g: goldColor.g * 1.15, b: goldColor.b * 1.15, a: 0.85 },
        ]);
      } else {
        bRec.visible = false;
      }
    }

    // 5. Delicate Floating Beat Guides in Void Space
    let beatUsed = 0;
    if (appearance.showBeatGuides && appearance.beatGuideOpacity > 0.005) {
      const spanLen = (geometry.span + spanMargin * 1.2) * WORLD_SCALE;
      const currentTick = timeMode ? tickAtTime(score.timeline, frame.visualMs) : frame.visualTick;
      const minTick = Math.max(0, Math.floor((currentTick - TICKS_PER_QUARTER * 6) / TICKS_PER_QUARTER) * TICKS_PER_QUARTER);
      const maxTick = Math.min(score.timeline.endTick, currentTick + TICKS_PER_QUARTER * 28);
      for (let tick = minTick; tick <= maxTick && beatUsed < MAX_BEATS; tick += TICKS_PER_QUARTER) {
        const isBar = tick % (TICKS_PER_QUARTER * 4) === 0;
        const pxPos = timeMode
          ? (horizontal
            ? geometry.hitX + (timeAtTick(score.timeline, tick) - frame.visualMs) * geometry.pxPerMs
            : geometry.hitY - (timeAtTick(score.timeline, tick) - frame.visualMs) * geometry.pxPerMs)
          : (horizontal
            ? geometry.hitX + (tick - frame.visualTick) * geometry.pxPerTick
            : geometry.hitY - (tick - frame.visualTick) * geometry.pxPerTick);

        if (horizontal && (pxPos < -80 || pxPos > width + 80)) continue;
        if (!horizontal && (pxPos < -80 || pxPos > height + 80)) continue;

        const mesh = this.beatPool[beatUsed++];
        mesh.visible = true;
        const thick = (isBar ? 0.022 : 0.010) * geometry.unit;
        const bMat = mesh.material as THREE.MeshBasicMaterial;
        bMat.color.copy(isBar ? accent : stringBaseColor).multiplyScalar(isBar ? 0.95 : 0.65);
        bMat.opacity = clamp01(appearance.beatGuideOpacity * (isBar ? 1.55 : 0.65));

        if (horizontal) {
          const laneMidY = pxToWorldY((geometry.top + geometry.bottom) * 0.5, height);
          mesh.position.set(pxToWorldX(pxPos, width), laneMidY, -0.02);
          mesh.scale.set(thick, spanLen, 1);
        } else {
          const laneMidX = pxToWorldX((geometry.left + geometry.right) * 0.5, width);
          mesh.position.set(laneMidX, pxToWorldY(pxPos, height), -0.02);
          mesh.scale.set(spanLen, thick, 1);
        }
      }
    }
    for (let i = beatUsed; i < MAX_BEATS; i += 1) this.beatPool[i].visible = false;

    // 6. Visible Notes + Tails + Bends + Slides/Legato + Chord Bridges
    const notePosFor = (tick: number, timeMs: number): number => {
      if (timeMode) {
        const d = (timeMs - frame.visualMs) * geometry.pxPerMs;
        return horizontal ? geometry.hitX + d : geometry.hitY - d;
      }
      const d = (tick - frame.visualTick) * geometry.pxPerTick;
      return horizontal ? geometry.hitX + d : geometry.hitY - d;
    };

    const marginPx = Math.max(geometry.noteW, geometry.noteH) * 2.5 + 140;
    const visibleNotes: Array<{
      note: LaneNote;
      px: number;
      py: number;
      endPx: number;
      endPy: number;
      color: THREE.Color;
      colorHex: string;
    }> = [];
    const byId = new Map<number, { px: number; py: number; color: THREE.Color }>();

    for (let i = 0; i < track.notes.length; i += 1) {
      const note = track.notes[i];
      const strIdx = note.string - 1;
      const startAxis = notePosFor(note.tick, note.timeMs);
      const endAxis = notePosFor(note.endTick, note.endTimeMs);

      const minAxis = Math.min(startAxis, endAxis);
      const maxAxis = Math.max(startAxis, endAxis);
      const limit = horizontal ? width : height;
      if (maxAxis < -marginPx || minAxis > limit + marginPx) continue;

      const px = horizontal ? startAxis : (geometry.stringXs[strIdx] ?? geometry.cx);
      const py = horizontal ? (geometry.stringYs[strIdx] ?? geometry.cy) : startAxis;
      const endPx = horizontal ? endAxis : px;
      const endPy = horizontal ? py : endAxis;
      const colorHex = laneNoteColor(note, appearance);
      const color = hexToColor(colorHex);
      const hasBendTag = !!(note.bendPoints && note.bendPoints.length >= 2);
      const hasSlideOrLegato = note.tags.includes('slide') || note.tags.includes('legato') || !!note.link;
      if (hasBendTag) {
        color.lerp(bendCoral, 0.72);
      } else if (hasSlideOrLegato) {
        color.lerp(new THREE.Color(0x52e5f5), 0.74);
      }
      visibleNotes.push({ note, px, py, endPx, endPy, color, colorHex });
      byId.set(note.id, { px, py, color });
    }

    // 6a. Chord bridges
    let chordUsed = 0;
    if (appearance.showChordBridges) {
      const tickGroups = new Map<number, typeof visibleNotes>();
      for (const item of visibleNotes) {
        if (item.note.chordSize < 2) continue;
        const arr = tickGroups.get(item.note.tick);
        if (arr) arr.push(item);
        else tickGroups.set(item.note.tick, [item]);
      }
      for (const group of tickGroups.values()) {
        if (group.length < 2 || chordUsed >= MAX_CHORDS) continue;
        const mesh = this.chordPool[chordUsed++];
        const first = group[0];
        let lo = Infinity;
        let hi = -Infinity;
        for (const item of group) {
          const v = horizontal ? item.py : item.px;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        const span = Math.max(2, hi - lo) * WORLD_SCALE;
        const thick = Math.max(0.022, geometry.noteH * 0.10 * WORLD_SCALE);
        const age = clockMs - first.note.timeMs;
        const fade = age > 0 ? clamp01(1 - age / 200) : 1;
        const cMat = mesh.material as THREE.MeshBasicMaterial;
        cMat.color.copy(first.color);
        cMat.opacity = 0.45 * fade;
        mesh.visible = fade > 0.02;
        if (horizontal) {
          mesh.position.set(pxToWorldX(first.px, width), pxToWorldY((lo + hi) * 0.5, height), 0.04);
          mesh.scale.set(thick, span, 1);
        } else {
          mesh.position.set(pxToWorldX((lo + hi) * 0.5, width), pxToWorldY(first.py, height), 0.04);
          mesh.scale.set(span, thick, 1);
        }
      }
    }
    for (let i = chordUsed; i < MAX_CHORDS; i += 1) this.chordPool[i].visible = false;

    // 6b. Slide & Legato sleek curves
    for (const item of visibleNotes) {
      const link = item.note.link;
      if (!link) continue;
      if (link.kind === 'slide' && !appearance.connectSlide) continue;
      if (link.kind === 'legato' && !appearance.connectLegato) continue;

      const targetInfo = byId.get(link.targetId);
      const tStrIdx = link.targetString - 1;
      const tAxis = notePosFor(link.targetTick, link.targetTimeMs);
      const tPx = targetInfo ? targetInfo.px : (horizontal ? tAxis : (geometry.stringXs[tStrIdx] ?? geometry.cx));
      const tPy = targetInfo ? targetInfo.py : (horizontal ? (geometry.stringYs[tStrIdx] ?? geometry.cy) : tAxis);

      const x0 = pxToWorldX(item.px, width);
      const y0 = pxToWorldY(item.py, height);
      const x1 = pxToWorldX(tPx, width);
      const y1 = pxToWorldY(tPy, height);

      const steps = 16;
      const pts: Array<{ x: number; y: number; z: number; hw: number; r: number; g: number; b: number; a: number }> = [];
      const linkCol = link.kind === 'slide'
        ? item.color.clone().lerp(new THREE.Color(0x52e5f5), 0.45)
        : item.color.clone().lerp(goldColor, 0.5);
      const arcLift = link.kind === 'legato' ? 0.22 * geometry.unit : 0.06 * geometry.unit;
      const hwBase = Math.max(0.020, geometry.noteH * WORLD_SCALE * (link.kind === 'slide' ? 0.13 : 0.08));

      for (let s = 0; s <= steps; s += 1) {
        const u = s / steps;
        const arch = Math.sin(u * Math.PI);
        const mx = x0 + (x1 - x0) * u;
        const my = y0 + (y1 - y0) * u + (link.kind === 'legato' && horizontal ? arch * 0.16 * geometry.unit : 0);
        const mz = 0.06 + arch * arcLift;
        pts.push({
          x: mx,
          y: my,
          z: mz,
          hw: hwBase * (0.78 + arch * 0.35),
          r: linkCol.r * 0.95,
          g: linkCol.g * 0.95,
          b: linkCol.b * 0.95,
          a: 0.78,
        });
      }
      this.ribbonsNormal.pushStrip(pts);
    }

    // 6c. Sustain Tails & Curved Bend Ribbons (rich, restrained, non-glaring)
    for (const item of visibleNotes) {
      const { note, px, py, endPx, endPy, color } = item;
      const hasBend = appearance.showBendEffects && !!(note.bendPoints && note.bendPoints.length >= 2);
      const spanPx = Math.hypot(endPx - px, endPy - py);
      const showTail = hasBend
        || (appearance.tailMode === 'all' && spanPx > 6)
        || (appearance.tailMode === 'long' && (note.durationMs >= 260 || spanPx > geometry.noteW * 1.15));

      if (!showTail || spanPx < 4) continue;

      if (hasBend && note.bendPoints) {
        const steps = clamp(Math.round(spanPx / 10), 14, 38);
        const pts: Array<{ x: number; y: number; z: number; hw: number; r: number; g: number; b: number; a: number }> = [];
        const baseHw = Math.max(0.036, geometry.noteH * WORLD_SCALE * 0.18);
        const isActive = clockMs >= note.timeMs && clockMs <= note.endTimeMs;

        for (let s = 0; s <= steps; s += 1) {
          const u = s / steps;
          const bVal = sampleBendValue(note.bendPoints, u);
          const defPx = bendDeflectionPx(bVal, geometry, appearance);
          const curPx = horizontal ? px + (endPx - px) * u : px + defPx;
          const curPy = horizontal ? py + defPx : py + (endPy - py) * u;
          const tension = clamp01(Math.abs(bVal) / 4);
          // Rich sunset-coral to warm amber crest (never washed-out blinding white!)
          const c = bendCoral.clone().lerp(goldColor, tension * 0.72);
          const boost = (0.88 + tension * 0.32) * (isActive ? 1.14 : 0.95);
          const taper = 1 - u * 0.30;
          pts.push({
            x: pxToWorldX(curPx, width),
            y: pxToWorldY(curPy, height),
            z: 0.07 + tension * 0.10,
            hw: baseHw * taper * (1 + tension * 0.25),
            r: c.r * boost,
            g: c.g * boost,
            b: c.b * boost,
            a: clamp01(0.88 - u * 0.16),
          });
        }
        this.ribbonsNormal.pushStrip(pts);
      } else {
        const x0 = pxToWorldX(px, width);
        const y0 = pxToWorldY(py, height);
        const x1 = pxToWorldX(endPx, width);
        const y1 = pxToWorldY(endPy, height);
        const hw = Math.max(0.024, (horizontal ? geometry.noteH : geometry.noteW) * WORLD_SCALE * 0.28 * appearance.tailWidth);
        const activeHold = clockMs >= note.timeMs && clockMs <= note.endTimeMs;
        const boost = activeHold ? 1.05 : 0.80;
        const alpha = clamp01(appearance.tailOpacity * (activeHold ? 1.25 : 0.85));
        this.ribbonsNormal.pushStrip([
          { x: x0, y: y0, z: 0.03, hw, r: color.r * boost, g: color.g * boost, b: color.b * boost, a: alpha },
          { x: (x0 + x1) * 0.5, y: (y0 + y1) * 0.5, z: 0.03, hw: hw * 0.82, r: color.r * boost * 0.88, g: color.g * boost * 0.88, b: color.b * boost * 0.88, a: alpha * 0.70 },
          { x: x1, y: y1, z: 0.03, hw: hw * 0.28, r: color.r * 0.7, g: color.g * 0.7, b: color.b * 0.7, a: alpha * 0.12 },
        ]);
      }
    }

    // 6d. Sculpted 3D Note Gems with LARGE Phone-Readable Fret Numerals
    let noteUsed = 0;
    const baseScaleX = geometry.noteW * WORLD_SCALE * 1.12;
    const baseScaleY = geometry.noteH * WORLD_SCALE * 1.16;

    for (let i = 0; i < visibleNotes.length && noteUsed < MAX_NOTES; i += 1) {
      const { note, px, py, color } = visibleNotes[i];
      const age = clockMs - note.timeMs;
      const pastT = age > 0 ? clamp01(age / 180) : 0;
      if (pastT >= 0.99) continue;

      // Primary smooth fade-out after crossing the playhead, accompanied by a
      // gentle, unhurried shrink (1.0 -> ~0.52) so scaling supports rather than dominates.
      const pastScale = age > 0 ? 1 - 0.48 * Math.pow(pastT, 1.15) : 1;
      const pastFade = age > 0 ? Math.pow(1 - pastT, 1.15) : 1;
      if (pastFade <= 0.01) continue;

      const hitProximity = age > 0
        ? Math.exp(-Math.pow(age / 55, 2))
        : Math.exp(-Math.pow(age / 70, 2));
      const visual = this.notePool[noteUsed++];
      visual.group.visible = true;

      const isHarmonic = appearance.harmonicDiamond && note.tags.includes('harmonic');
      const shapeKey: 'capsule' | 'circle' | 'square' | 'diamond' = isHarmonic
        ? 'diamond'
        : appearance.noteShape === 'diamond'
          ? 'diamond'
          : appearance.noteShape === 'circle'
            ? 'circle'
            : appearance.noteShape === 'square'
              ? 'square'
              : 'capsule';

      const bodyGeo = this.noteBodyGeos[shapeKey];
      const rimGeo = this.noteRimGeos[shapeKey];
      if (visual.bodyMesh.geometry !== bodyGeo) visual.bodyMesh.geometry = bodyGeo;
      if (visual.rimMesh.geometry !== rimGeo) visual.rimMesh.geometry = rimGeo;

      const pop = 1 + hitProximity * 0.16 * clamp01(appearance.hitFlash + 0.25);
      const scaleFactor = pop * pastScale;
      const sx = (shapeKey === 'circle' || shapeKey === 'diamond' ? Math.max(baseScaleX, baseScaleY) : baseScaleX) * scaleFactor;
      const sy = (shapeKey === 'circle' || shapeKey === 'diamond' ? Math.max(baseScaleX, baseScaleY) : baseScaleY) * scaleFactor;
      const zLift = 0.07 * pastScale + hitProximity * 0.10 * pastScale;

      visual.group.position.set(pxToWorldX(px, width), pxToWorldY(py, height), zLift);
      visual.group.scale.set(sx, sy, Math.min(sx, sy));

      const showBody = appearance.noteShape !== 'text';
      visual.bodyMesh.visible = showBody;
      visual.rimMesh.visible = showBody && appearance.noteBorder > 0.02;

      // Deep dark obsidian-velvet core + steady warm luminous rim (no harsh strobe flash!)
      visual.bodyMat.color.copy(color).multiplyScalar(0.08);
      visual.bodyMat.emissive.copy(color);
      visual.bodyMat.emissiveIntensity = (0.10 + appearance.noteGlow * 0.18 + hitProximity * 0.16) * pastFade;
      visual.bodyMat.opacity = 0.97 * pastFade;

      const rimBoost = (0.95 + appearance.noteGlow * 0.35 + hitProximity * 0.25) * pastFade;
      visual.rimMat.color.copy(color).lerp(new THREE.Color(0xffffff), 0.14 + hitProximity * 0.16).multiplyScalar(rimBoost);
      visual.rimMat.opacity = clamp01((0.82 + appearance.noteBorder * 0.18) * pastFade);

      const glyphText = note.text || String(note.fret);
      const glyphColor = appearance.noteAutoText ? '#ffffff' : appearance.noteTextColor;
      const tex = this.glyphs.get(glyphText, glyphColor, appearance.noteFont);
      if (visual.glyphMat.map !== tex) {
        visual.glyphMat.map = tex;
        visual.glyphMat.needsUpdate = true;
      }
      // Crisp bright readable white without triggering bloom blur on digits
      visual.glyphMat.color.setHex(0xffffff).multiplyScalar(0.95);
      visual.glyphMat.opacity = pastFade;
    }
    for (let i = noteUsed; i < MAX_NOTES; i += 1) this.notePool[i].group.visible = false;

    // 7. Faithful Phigros Geometric Hit VFX (Razor-thin lines, broken rotating arcs,
    //    rotating square shards) + Rich Fine 3D Particle Bursts!
    let particleUsed = 0;
    const fxEnabled = appearance.hitEffect !== 'none' && appearance.effectIntensity > 0.01;
    const fxDurationMs = Math.max(220, appearance.effectDuration * 1000);
    const fxIntensity = clamp(appearance.effectIntensity, 0, 1.5);
    const fxSizeScale = clamp(appearance.webglEffectScale ?? 1, 0.45, 1.65);
    const particleDensity = clamp(appearance.webglParticleDensity ?? 1, 0, 2);
    const unitW = geometry.unit * WORLD_SCALE;

    if (fxEnabled) {
      for (let i = 0; i < track.notes.length; i += 1) {
        const note = track.notes[i];
        const age = effectClockMs - note.timeMs;
        if (age < 0) break;
        if (age > fxDurationMs) continue;

        const p = clamp01(age / fxDurationMs);
        const life = 1 - p;
        const grow = easeOutQuint(p);
        const effScale = (0.72 + fxIntensity * 0.42) * fxSizeScale;

        const strIdx = note.string - 1;
        const hx = horizontal ? hitWX : pxToWorldX(geometry.stringXs[strIdx] ?? geometry.cx, width);
        const hy = horizontal ? pxToWorldY(geometry.stringYs[strIdx] ?? geometry.cy, height) : hitWY;

        const col = hexToColor(laneNoteColor(note, appearance));
        if (note.bendPoints && note.bendPoints.length >= 2) col.lerp(bendCoral, 0.72);
        else if (note.tags.includes('slide') || note.tags.includes('legato') || note.link) col.lerp(new THREE.Color(0x52e5f5), 0.74);

        const acc = accent2.clone();
        const white = new THREE.Color(0xffffff);

        const chordDamp = 1 / Math.pow(Math.max(1, note.chordSize), 0.26);

        if (appearance.hitEffect === 'phigros') {
          // Compact, tighter Phigros geometry (~72% scale) with vivid, silky HDR glow clearly above notes & playhead
          const phiScale = effScale * 0.72;
          // Snappy-yet-smooth rise (~25ms glow, ~12ms geometry) keeps impact punchy without harsh 1-frame pops
          const geomAttack = smoothstep(0, 0.025, p);
          const glowAttack = smoothstep(0, 0.055, p);
          const softLife = Math.pow(life, 1.08);
          const glowEnv = glowAttack * softLife * chordDamp;

          // 1. Radiant velvet glow halo + flat inner discs
          const velvetGlowR = unitW * (26 + 56 * grow) * phiScale;
          this.ribbonsAdditive.pushDisc(
            hx, hy, 0.105, velvetGlowR, 28,
            col.r * 1.32, col.g * 1.32, col.b * 1.32,
            glowEnv * 0.34 * fxIntensity,
          );
          const outerHaloR = unitW * (21 + 51 * grow) * phiScale;
          this.vfxFlatLayer.pushDisc(hx, hy, 0.11, outerHaloR, 28, acc.r, acc.g, acc.b, geomAttack * softLife * 0.16 * fxIntensity);
          const innerDiscR = unitW * (9 + 9 * fxIntensity) * phiScale;
          this.vfxFlatLayer.pushDisc(hx, hy, 0.12, innerDiscR, 20, col.r * 1.15, col.g * 1.15, col.b * 1.15, glowEnv * 0.34);

          const squareSide = unitW * (51 + 64 * fxIntensity) * (0.78 + 1.68 * grow) * phiScale;
          const halfSq = squareSide * 0.5;
          const halfDia = squareSide * 0.74 * 0.70710678;

          // 2. Razor-thin 45°-rotated Diamond outline
          this.vfxFlatLayer.pushHollowSquare(
            hx, hy, 0.14,
            halfDia, Math.max(0.013, unitW * 2.7), Math.PI * 0.25,
            acc.r * 1.28, acc.g * 1.28, acc.b * 1.28, geomAttack * softLife * 0.72,
          );

          // 3. Razor-thin Axis-aligned Square outline
          this.vfxFlatLayer.pushHollowSquare(
            hx, hy, 0.15,
            halfSq, Math.max(0.016, unitW * 3.4), 0,
            col.r * 1.38, col.g * 1.38, col.b * 1.38, geomAttack * softLife * 0.95,
          );

          // 4. Signature Phigros Two Opposite Rotating Broken Arcs — VIVID LUMINOUS HDR GLOW!
          const seedDeg = Math.floor(hash01(note.id * 73) * 360);
          const arcRot = p * 2.4 + (seedDeg * Math.PI) / 1800;
          const arcRadius = squareSide * 0.62;
          const arcHalfW = Math.max(0.022, unitW * 2.8);
          for (let k = 0; k < 2; k += 1) {
            const start = arcRot - 0.62 + Math.PI * k;
            const arcBase = k === 0 ? col : acc;
            const arcBright = arcBase.clone().lerp(white, 0.28);
            // Wide, luminous velvet HDR halo ribbon strictly around the rotating broken arcs
            this.ribbonsAdditive.pushArc(
              hx, hy, 0.155,
              arcRadius, arcHalfW * 3.1,
              start - 0.05, start + 1.55, 22,
              arcBase.r * 1.38, arcBase.g * 1.38, arcBase.b * 1.38, glowEnv * (k === 0 ? 0.56 : 0.48),
            );
            // Radiant HDR core arc (clearly brighter than notes & playhead)
            this.ribbonsAdditive.pushArc(
              hx, hy, 0.165,
              arcRadius, arcHalfW,
              start, start + 1.5, 22,
              arcBright.r * 1.68, arcBright.g * 1.68, arcBright.b * 1.68,
              (0.35 + 0.65 * glowAttack) * softLife * (k === 0 ? 0.96 : 0.88) * chordDamp,
            );
          }

          // 5. Crisp luminous center pin-dot
          const dotAlpha = smoothstep(0, 0.03, p) * Math.max(0, 1 - p * 2.1) * 0.90 * chordDamp;
          if (dotAlpha > 0.01) {
            const dotCol = col.clone().lerp(white, 0.72);
            this.vfxFlatLayer.pushDisc(
              hx, hy, 0.17,
              Math.max(0.016, unitW * (2.3 + 1.7 * fxIntensity) * phiScale), 12,
              dotCol.r * 1.45, dotCol.g * 1.45, dotCol.b * 1.45, dotAlpha,
            );
          }

          // 6. Faithful Phigros Rotating Flat Square Shards (compact spread + rich count)
          const shardCount = Math.round(11 + 12 * fxIntensity);
          for (let k = 0; k < shardCount; k += 1) {
            const seed = note.id * 997 + k * 41;
            const delay = hash01(seed + 1) * 0.04;
            const pLife = 0.36 + hash01(seed + 2) * 0.52;
            const pt = clamp01((p - delay) / Math.max(0.06, pLife));
            if (pt <= 0 || pt >= 1) continue;
            const angle = hash01(seed + 3) * Math.PI * 2;
            const speed = 32 + hash01(seed + 4) * 145 * (0.55 + fxIntensity);
            const dist = speed * easeOutCubic(pt) * unitW * 1.08 * fxSizeScale;
            const sx = hx + Math.cos(angle) * dist;
            const sy = hy + Math.sin(angle) * dist;
            const sz = 0.17 + (hash01(seed + 5) - 0.3) * 0.45 * pt;
            const size = unitW * (4.8 + 9.2 * hash01(seed + 6)) * (1 - pt * 0.28) * fxSizeScale;
            const spin = (hash01(seed + 7) - 0.5) * 5.2 + pt * 2.8;
            const sAlpha = smoothstep(0, 0.04, pt) * (1 - pt) * 0.92;
            const sCol = k % 4 === 1 ? white : (k % 2 === 0 ? col : acc);
            this.vfxFlatLayer.pushRotatedSquare(sx, sy, sz, size * 0.5, spin, sCol.r * 1.24, sCol.g * 1.24, sCol.b * 1.24, sAlpha);
          }
        } else if (appearance.hitEffect === 'prism') {
          // Chromatic rotating hexagons + tumbling crystal facets
          const pScale = effScale * 0.76;
          const hexR = unitW * (28 + 68 * grow) * pScale;
          const rot = p * 1.45 + hash01(note.id * 53) * Math.PI;
          this.ribbonsAdditive.pushArc(hx, hy, 0.15, hexR, Math.max(0.018, unitW * 2.4), rot, rot + Math.PI * 2, 6, col.r * 1.35, col.g * 1.35, col.b * 1.35, life * 0.86);
          this.ribbonsAdditive.pushArc(hx, hy, 0.14, hexR * 0.76, Math.max(0.014, unitW * 1.9), -rot * 1.3, -rot * 1.3 + Math.PI * 2, 6, acc.r * 1.25, acc.g * 1.25, acc.b * 1.25, life * 0.68);
          this.vfxFlatLayer.pushArc(hx, hy, 0.16, hexR * 0.54, Math.max(0.013, unitW * 1.7), rot * 0.8, rot * 0.8 + Math.PI * 2, 3, 1, 1, 1, life * 0.55);
          for (let k = 0; k < 8; k += 1) {
            const seed = note.id * 719 + k * 29;
            const ang = (k / 8) * Math.PI * 2 + rot * 0.4;
            const dist = unitW * (24 + 92 * easeOutCubic(p)) * pScale * (0.7 + hash01(seed) * 0.5);
            const sx = hx + Math.cos(ang) * dist;
            const sy = hy + Math.sin(ang) * dist;
            const sz = 0.16 + (hash01(seed + 1) - 0.3) * 0.4 * p;
            const sCol = k % 2 === 0 ? col : acc;
            this.vfxFlatLayer.pushRotatedSquare(sx, sy, sz, unitW * 5.2 * (1 - p * 0.4) * fxSizeScale, ang + p * 4, sCol.r * 1.2, sCol.g * 1.2, sCol.b * 1.2, life * 0.82);
          }
        } else if (appearance.hitEffect === 'cyber') {
          // Counter-rotating segmented tech rings + crisp cross scan pulse
          const cScale = effScale * 0.75;
          const rOut = unitW * (26 + 74 * grow) * cScale;
          const rIn = unitW * (18 + 42 * grow) * cScale;
          const rot = p * 2.8 + hash01(note.id * 89) * Math.PI * 2;
          for (let k = 0; k < 3; k += 1) {
            const s = rot + (k * Math.PI * 2) / 3;
            this.ribbonsAdditive.pushArc(hx, hy, 0.16, rOut, Math.max(0.018, unitW * 2.5), s, s + 1.15, 14, col.r * 1.45, col.g * 1.45, col.b * 1.45, life * 0.9);
            const s2 = -rot * 1.35 + (k * Math.PI * 2) / 3;
            this.ribbonsAdditive.pushArc(hx, hy, 0.15, rIn, Math.max(0.014, unitW * 1.9), s2, s2 + 0.95, 12, acc.r * 1.3, acc.g * 1.3, acc.b * 1.3, life * 0.75);
          }
          const crossLen = unitW * (34 + 58 * grow) * cScale;
          const crossW = Math.max(0.012, unitW * 1.8) * life;
          this.ribbonsAdditive.pushQuad(
            hx - crossLen, hy - crossW, 0.15, hx + crossLen, hy - crossW, 0.15,
            hx + crossLen, hy + crossW, 0.15, hx - crossLen, hy + crossW, 0.15,
            col.r * 1.3, col.g * 1.3, col.b * 1.3, life * 0.55,
            col.r * 1.3, col.g * 1.3, col.b * 1.3, life * 0.55,
          );
        } else if (appearance.hitEffect === 'ripple') {
          // Three staggered expanding acoustic shockwaves
          const rScale = effScale * 0.78;
          for (let ring = 0; ring < 3; ring += 1) {
            const rp = clamp01((p - ring * 0.12) / (1 - ring * 0.12));
            if (rp <= 0 || rp >= 1) continue;
            const rLife = 1 - rp;
            const rad = unitW * (16 + (74 + ring * 20) * easeOutCubic(rp)) * rScale;
            const rCol = ring === 1 ? acc : col;
            this.ribbonsAdditive.pushArc(
              hx, hy, 0.14 + ring * 0.01,
              rad, Math.max(0.013, unitW * (2.6 - ring * 0.45) * rLife),
              0, Math.PI * 2, 36,
              rCol.r * 1.3, rCol.g * 1.3, rCol.b * 1.3, rLife * (0.85 - ring * 0.18),
            );
          }
        } else if (appearance.hitEffect === 'spark') {
          // Molten golden star-burst streaks & crisp core flash
          const spScale = effScale * 0.8;
          const rayCount = 10;
          const seedBase = note.id * 431;
          for (let k = 0; k < rayCount; k += 1) {
            const ang = (k / rayCount) * Math.PI * 2 + (hash01(seedBase + k) - 0.5) * 0.35;
            const r0 = unitW * (8 + 38 * easeOutCubic(p)) * spScale;
            const r1 = r0 + unitW * (28 + 54 * hash01(seedBase + k + 31)) * life * spScale;
            const nx = -Math.sin(ang) * Math.max(0.012, unitW * 1.8 * life);
            const ny = Math.cos(ang) * Math.max(0.012, unitW * 1.8 * life);
            const rCol = k % 3 === 0 ? white : (k % 2 === 0 ? col : acc);
            this.ribbonsAdditive.pushQuad(
              hx + Math.cos(ang) * r0 - nx, hy + Math.sin(ang) * r0 - ny, 0.16,
              hx + Math.cos(ang) * r0 + nx, hy + Math.sin(ang) * r0 + ny, 0.16,
              hx + Math.cos(ang) * r1 + nx * 0.2, hy + Math.sin(ang) * r1 + ny * 0.2, 0.16,
              hx + Math.cos(ang) * r1 - nx * 0.2, hy + Math.sin(ang) * r1 - ny * 0.2, 0.16,
              rCol.r * 1.45, rCol.g * 1.45, rCol.b * 1.45, life * 0.9,
              rCol.r * 1.1, rCol.g * 1.1, rCol.b * 1.1, 0,
            );
          }
          const flashAlpha = Math.max(0, 1 - p * 3.2);
          if (flashAlpha > 0.01) {
            this.ribbonsAdditive.pushDisc(hx, hy, 0.17, unitW * 16 * spScale * (1 - p * 0.5), 18, 1.3, 1.25, 1.1, flashAlpha * 0.65);
          }
        } else {
          // 'smoke': layered billowing translucent ink-clouds rising softly
          const smScale = effScale * 0.85;
          for (let k = 0; k < 6; k += 1) {
            const seed = note.id * 613 + k * 53;
            const ang = hash01(seed) * Math.PI * 2;
            const dist = unitW * (12 + 52 * easeOutCubic(p)) * (0.5 + hash01(seed + 1) * 0.7) * smScale;
            const cx = hx + Math.cos(ang) * dist;
            const cy = hy + Math.sin(ang) * dist + unitW * 26 * p * smScale;
            const rad = unitW * (18 + 34 * grow) * (0.65 + hash01(seed + 2) * 0.55) * smScale;
            const sCol = k % 2 === 0 ? col : acc;
            this.vfxFlatLayer.pushDisc(cx, cy, 0.11 + k * 0.005, rad, 20, sCol.r * 0.95, sCol.g * 0.95, sCol.b * 0.95, life * 0.18 * fxIntensity);
          }
        }

        // 7b. Rich, Delicate Sparkling 3D Micro-Particles flying out into Z-depth!
        const baseSparkCount = (note.chordSize > 2 ? 22 : 36) * (appearance.hitEffect === 'spark' ? 1.3 : 1);
        const sparkCount = particleDensity <= 0.01
          ? 0
          : Math.round(baseSparkCount * clamp(fxIntensity, 0.55, 1.4) * particleDensity);
        for (let k = 0; k < sparkCount && particleUsed < MAX_PARTICLES; k += 1) {
          const seed = note.id * 1597 + k * 131;
          const angle = hash01(seed) * Math.PI * 2;
          const speed = (0.55 + hash01(seed + 1) * 2.85) * geometry.noteH * WORLD_SCALE * fxSizeScale;
          const zSpeed = (hash01(seed + 2) - 0.22) * 1.85;
          const pLife = 0.45 + hash01(seed + 3) * 0.55;
          const pt = clamp01(p / pLife);
          if (pt >= 1) continue;

          const travel = easeOutCubic(pt);
          const swirl = Math.sin(pt * 5.0 + seed) * 0.045;
          const pxW = hx + Math.cos(angle) * speed * travel + swirl;
          const pyW = hy + Math.sin(angle) * speed * travel - 0.20 * pt * pt;
          const pzW = 0.14 + zSpeed * travel * 0.85;

          const pi = particleUsed * 3;
          this.particlePositions[pi] = pxW;
          this.particlePositions[pi + 1] = pyW;
          this.particlePositions[pi + 2] = pzW;

          const pAttack = smoothstep(0, 0.05, pt);
          const twinkle = 0.88 + 0.12 * Math.sin(clockMs * 0.008 + seed);
          const pCol = k % 4 === 0 ? white : (k % 3 === 0 ? acc : col);
          const fade = pAttack * Math.pow(1 - pt, 1.30) * 1.25 * twinkle * chordDamp;
          this.particleColors[pi] = pCol.r * fade;
          this.particleColors[pi + 1] = pCol.g * fade;
          this.particleColors[pi + 2] = pCol.b * fade;
          particleUsed += 1;
        }
      }
    }

    this.particleGeo.setDrawRange(0, particleUsed);
    (this.particleGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.particlePoints.visible = particleUsed > 0;

    // 8. Commit dynamic geometry buffers
    this.stringsLayer.commit();
    this.ribbonsNormal.commit();
    this.ribbonsAdditive.commit();
    this.vfxFlatLayer.commit();

    // 9. Steady, Silky Optical Bloom (rich steady luminosity, ZERO harsh strobe flashes!)
    const bloomStrength = clamp(appearance.webglBloom ?? 0.9, 0, 2.2);
    this.bloomPass.strength = bloomStrength * 0.32;
    this.bloomPass.radius = 0.50;
    this.bloomPass.threshold = 0.72;

    const chromaticSetting = clamp01(appearance.webglChromatic ?? 0.32);
    this.finishPass.uniforms.uChromatic.value = chromaticSetting * 0.0008;
    this.finishPass.uniforms.uVignette.value = isTransparent || isBlack ? 0 : 0.22;
    this.finishPass.uniforms.uTransparent.value = isTransparent ? 1.0 : 0.0;
    this.finishPass.uniforms.uBlackEdgeFade.value = isBlack ? 1.0 : 0.0;
    this.finishPass.uniforms.uExposure.value = 1.02;

    this.renderer.setClearColor(0x000000, isTransparent ? 0 : 1);
    this.renderer.setRenderTarget(this.composer.writeBuffer);
    this.renderer.clear(true, true, false);
    this.renderer.setRenderTarget(this.composer.readBuffer);
    this.renderer.clear(true, true, false);
    if (!isTransparent && !isBlack) {
      this.renderer.render(this.bgScene, this.bgCamera);
    }
    this.renderer.setRenderTarget(null);
    this.composer.render();

    return geometry;
  }

  /** Render WebGL2 scene and blit cleanly onto a 2D target context (+ optional flat HUD). */
  renderToContext(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    score: LoadedScore,
    track: TrackScore,
    settings: ProjectSettings,
    frame: LaneFrame,
    effects: HitEffects,
    assets: LaneAssets,
  ): LaneGeometry {
    const geometry = this.render(width, height, score, track, settings, frame, effects, assets);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(this.canvas, 0, 0, width, height);
    drawHudOverlay(ctx, width, height, score, track, settings, frame);
    return geometry;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.glyphs.dispose();
    this.stringsLayer.dispose();
    this.ribbonsNormal.dispose();
    this.ribbonsAdditive.dispose();
    this.vfxFlatLayer.dispose();
    if (this.bgImageTexture) this.bgImageTexture.dispose();
    this.bgQuad.geometry.dispose();
    this.bgMat.dispose();
    this.glyphPlaneGeo.dispose();
    for (const g of Object.values(this.noteBodyGeos)) g.dispose();
    for (const g of Object.values(this.noteRimGeos)) g.dispose();
    for (const n of this.notePool) {
      n.bodyMat.dispose();
      n.rimMat.dispose();
      n.glyphMat.dispose();
    }
    this.particleGeo.dispose();
    (this.particlePoints.material as THREE.PointsMaterial).map?.dispose();
    (this.particlePoints.material as THREE.Material).dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}

/** Probe whether WebGL2 is usable in this browser environment. */
export function isWebGL2Available(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    return !!gl;
  } catch {
    return false;
  }
}
