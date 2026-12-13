/**
 * Canvas hit effects. Everything is deterministic per spawn seed so the
 * offline exporter and the live preview look identical at the same timestamp.
 */
import type { HitEffectKind, LaneOrientation } from '../types';

export interface EffectGeometry {
  unit: number;
  hitY: number;
  hitX?: number;
  orientation?: LaneOrientation;
  ok?: boolean;
}

interface Particle {
  angle: number;
  speed: number;
  size: number;
  life: number;
  delay: number;
  spin: number;
  wobble: number;
  gravity: number;
  drag: number;
  /** 0 = crisp shape, > 0 = soft (pre-blurred) shape with that much extra spread. */
  soft?: number;
  /** Variant / sub-type discriminator (e.g., shard shape, spark tier). */
  variant?: number;
}

interface EffectInstance {
  kind: Exclude<HitEffectKind, 'none'>;
  x: number;
  y: number;
  color: string;
  accent: string;
  born: number;
  duration: number;
  intensity: number;
  seed: number;
  particles: Particle[];
  ringOnly: boolean;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** FNV-1a over a short string, used to seed effects from their colours. */
function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function easeOutCubic(t: number): number {
  const p = 1 - clamp01(t);
  return 1 - p * p * p;
}

function easeOutQuart(t: number): number {
  const p = 1 - clamp01(t);
  return 1 - p * p * p * p;
}

function easeOutQuint(t: number): number {
  const p = 1 - clamp01(t);
  return 1 - p * p * p * p * p;
}

function mixColor(hex: string, target: string, amount: number): string {
  const parse = (value: string) => {
    const raw = value.replace('#', '');
    const full = raw.length === 3 ? raw.split('').map((part) => part + part).join('') : raw;
    const n = Number.parseInt(full, 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [200, 210, 220];
  };
  const a = parse(hex);
  const b = parse(target);
  const t = Math.min(1, Math.max(0, amount));
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)}, ${Math.round(a[1] + (b[1] - a[1]) * t)}, ${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

const smokeSpriteCache = new Map<string, HTMLCanvasElement>();
const glowSpriteCache = new Map<string, HTMLCanvasElement>();
const softShardCache = new Map<string, HTMLCanvasElement>();

function smokeSprite(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = smokeSpriteCache.get(color);
  if (cached) return cached;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, color);
  gradient.addColorStop(0.28, color);
  gradient.addColorStop(0.62, color);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = 0.42;
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  // Layered billow lobes create organic cloud density instead of a uniform ball.
  const rng = mulberry32(0x51f0a3);
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 11; i += 1) {
    const theta = rng() * Math.PI * 2;
    const dist = (0.08 + rng() * 0.24) * size;
    const cx = size / 2 + Math.cos(theta) * dist;
    const cy = size / 2 + Math.sin(theta) * dist;
    const radius = size * (0.18 + rng() * 0.22);
    const lobe = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    lobe.addColorStop(0, color);
    lobe.addColorStop(0.5, color);
    lobe.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.1 + rng() * 0.12;
    ctx.fillStyle = lobe;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  smokeSpriteCache.set(color, canvas);
  return canvas;
}

function glowSprite(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = glowSpriteCache.get(color);
  if (cached) return cached;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, color);
  gradient.addColorStop(0.24, color);
  gradient.addColorStop(0.6, color);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  glowSpriteCache.set(color, canvas);
  return canvas;
}

/** Pre-blurred square: baking the blur once keeps the export fast and deterministic. */
function softShardSprite(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = softShardCache.get(color);
  if (cached) return cached;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  // The core square is half the sprite, so callers draw it at 2x the shard size.
  ctx.filter = 'blur(9px)';
  ctx.fillStyle = color;
  ctx.fillRect(size / 4, size / 4, size / 2, size / 2);
  softShardCache.set(color, canvas);
  return canvas;
}

function makeParticles(kind: EffectInstance['kind'], intensity: number, rng: () => number): Particle[] {
  const particles: Particle[] = [];
  if (kind === 'smoke') {
    const count = Math.round(16 + 20 * intensity);
    for (let i = 0; i < count; i += 1) {
      const spread = 0.3 + rng() * 0.7;
      particles.push({
        angle: -Math.PI / 2 + (rng() - 0.5) * 2.2 * spread,
        speed: 22 + rng() * 105 * (0.6 + intensity),
        size: 0.28 + rng() * 0.62,
        life: 0.58 + rng() * 0.48,
        delay: rng() * 0.14,
        spin: (rng() - 0.5) * 2.2,
        wobble: rng() * Math.PI * 2,
        gravity: -16 - rng() * 24,
        drag: 0.7 + rng() * 0.25,
        variant: i % 4,
      });
    }
  } else if (kind === 'phigros') {
    const count = Math.round(5 + 8 * intensity);
    for (let i = 0; i < count; i += 1) {
      const softRoll = rng();
      particles.push({
        angle: rng() * Math.PI * 2,
        speed: 34 + rng() * 150 * (0.5 + intensity),
        size: 0.28 + rng() * 0.72,
        life: 0.35 + rng() * 0.48,
        delay: rng() * 0.035,
        spin: (rng() - 0.5) * 5.2,
        wobble: rng() * Math.PI * 2,
        gravity: 0,
        drag: 1,
        // Roughly a third of the shards are out of focus; the rest stay crisp.
        soft: softRoll < 0.36 ? 0.45 + softRoll * 1.1 : 0,
      });
    }
  } else if (kind === 'spark') {
    // Tier 0 = fast molten needle streaks, Tier 1 = flickering cooling micro-embers.
    const count = Math.round(18 + 20 * intensity);
    for (let i = 0; i < count; i += 1) {
      const micro = i >= Math.round(count * 0.62);
      particles.push({
        angle: -Math.PI / 2 + (rng() - 0.5) * Math.PI * (micro ? 1.85 : 1.45),
        speed: micro
          ? 38 + rng() * 115 * (0.5 + intensity)
          : 95 + rng() * 265 * (0.55 + intensity),
        size: micro ? 0.035 + rng() * 0.055 : 0.055 + rng() * 0.09,
        life: micro ? 0.45 + rng() * 0.5 : 0.32 + rng() * 0.44,
        delay: rng() * (micro ? 0.08 : 0.03),
        spin: 0,
        wobble: rng() * Math.PI * 2,
        gravity: micro ? 140 + rng() * 110 : 250 + rng() * 130,
        drag: micro ? 2.4 : 3.6,
        variant: micro ? 1 : 0,
      });
    }
  } else if (kind === 'ripple') {
    // Floating musical droplets & light pearls drifting radially on water-like damping.
    const count = Math.round(10 + 10 * intensity);
    for (let i = 0; i < count; i += 1) {
      const baseAngle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.42;
      particles.push({
        angle: baseAngle,
        speed: 36 + rng() * 98 * (0.55 + intensity),
        size: 0.35 + rng() * 0.65,
        life: 0.52 + rng() * 0.46,
        delay: rng() * 0.1,
        spin: (rng() - 0.5) * 1.4,
        wobble: rng() * Math.PI * 2,
        gravity: -6 - rng() * 12,
        drag: 2.2,
        variant: i % 3,
      });
    }
  } else if (kind === 'prism') {
    // Faceted 3D-tumbling crystal triangles & kites.
    const count = Math.round(10 + 10 * intensity);
    for (let i = 0; i < count; i += 1) {
      const baseAngle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.36;
      particles.push({
        angle: baseAngle,
        speed: 55 + rng() * 160 * (0.5 + intensity),
        size: 0.4 + rng() * 0.72,
        life: 0.42 + rng() * 0.48,
        delay: rng() * 0.04,
        spin: (rng() - 0.5) * 7.5,
        wobble: rng() * Math.PI * 2,
        gravity: 0,
        drag: 1,
        variant: i % 3,
      });
    }
  } else {
    // Cyber: quantized tech data bars & neon sparks along 12 radial sectors.
    const count = Math.round(12 + 12 * intensity);
    for (let i = 0; i < count; i += 1) {
      const sector = Math.floor(rng() * 12);
      const angle = (sector / 12) * Math.PI * 2 + (rng() - 0.5) * 0.08;
      particles.push({
        angle,
        speed: 65 + rng() * 185 * (0.55 + intensity),
        size: 0.35 + rng() * 0.75,
        life: 0.34 + rng() * 0.44,
        delay: rng() * 0.045,
        spin: 0,
        wobble: rng() * Math.PI * 2,
        gravity: 0,
        drag: 1,
        variant: i % 2,
      });
    }
  }
  return particles;
}

export class HitEffects {
  private items: EffectInstance[] = [];

  clear(): void {
    this.items = [];
  }

  get size(): number {
    return this.items.length;
  }

  spawn(
    x: number,
    y: number,
    color: string,
    accent: string,
    born: number,
    kind: HitEffectKind,
    intensity: number,
    duration: number,
  ): void {
    if (kind === 'none') return;
    const clamped = clamp01(intensity);
    if (clamped <= 0.01) return;
    // Keep chords or very fast passages from flooding the canvas.
    if (this.items.length > 160) return;
    // Deterministic per (position, birth time, colour). The preview and the
    // exporter spawn effects in different orders and the exporter starts from
    // frame 0, so a running counter would make the same note produce a
    // different pattern in the video than in the preview.
    const seed = (Math.floor(x * 7919) ^ Math.floor(y * 104729) ^ Math.floor(born * 13) ^ hashString(`${color}|${accent}`)) >>> 0;
    const rng = mulberry32(seed);
    this.items.push({
      kind,
      x,
      y,
      color,
      accent,
      born,
      duration: Math.max(0.18, duration),
      intensity: clamped,
      seed,
      particles: makeParticles(kind, clamped, rng),
      ringOnly: false,
    });
  }

  /** Recent hit energy (0..1), used for the hit-line flash and screen flash. */
  energy(now: number): number {
    let sum = 0;
    for (const item of this.items) {
      const age = (now - item.born) / 1000;
      if (age < 0 || age > 0.24) continue;
      const p = age / 0.24;
      sum += (1 - p) * (1 - p) * item.intensity;
    }
    return Math.min(1.4, sum);
  }

  /** Recent hit energy localized to a specific receptor point (vertical or horizontal). */
  pointFlash(now: number, x: number, y: number, tolerance: number): { energy: number; color: string } | null {
    let bestEnergy = 0;
    let bestColor = '';
    for (const item of this.items) {
      if (Math.abs(item.x - x) > tolerance || Math.abs(item.y - y) > tolerance) continue;
      const age = (now - item.born) / 1000;
      if (age < 0 || age > 0.26) continue;
      const p = age / 0.26;
      const e = (1 - p) * (1 - p) * item.intensity;
      if (e > bestEnergy) {
        bestEnergy = e;
        bestColor = item.color;
      }
    }
    return bestEnergy > 0.01 ? { energy: Math.min(1, bestEnergy), color: bestColor } : null;
  }

  update(now: number): void {
    if (this.items.length === 0) return;
    this.items = this.items.filter((item) => now - item.born < item.duration * 1000 + 200);
  }

  draw(ctx: CanvasRenderingContext2D, now: number, geometry: EffectGeometry): void {
    const unit = geometry.unit;
    const horizontal = geometry.orientation === 'horizontal';
    for (const item of this.items) {
      const ageMs = now - item.born;
      const age = ageMs / (item.duration * 1000);
      if (age < 0 || age > 1.02) continue;
      const t = clamp01(age);
      ctx.save();
      ctx.translate(item.x, item.y);
      if (item.kind === 'phigros') this.drawPhigros(ctx, item, t, unit);
      else if (item.kind === 'smoke') this.drawSmoke(ctx, item, t, unit, horizontal);
      else if (item.kind === 'spark') this.drawSpark(ctx, item, t, unit, horizontal);
      else if (item.kind === 'ripple') this.drawRipple(ctx, item, t, unit);
      else if (item.kind === 'prism') this.drawPrism(ctx, item, t, unit);
      else this.drawCyber(ctx, item, t, unit, horizontal);
      ctx.restore();
    }
  }

  /**
   * User-tuned Phigros flat geometric hit effect (unit-linear scaling so preview
   * and exported resolutions match 1:1 while preserving the exact 1080p geometry).
   */
  private drawPhigros(ctx: CanvasRenderingContext2D, item: EffectInstance, t: number, unit: number): void {
    const p = clamp01(t);
    const life = 1 - p;
    const intensity = item.intensity;
    const grow = easeOutQuint(p);
    const scale = 0.72 + intensity * 0.42;
    // Phigros is flat geometry: thin outlines, translucent flat discs and
    // square shards. No additive glow, no starburst.
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineJoin = 'miter';

    // Flat translucent halo, then the small central disc from the reference.
    ctx.globalAlpha = life * 0.19 * intensity;
    ctx.fillStyle = item.accent;
    ctx.beginPath();
    ctx.arc(0, 0, unit * (21 + 51 * grow) * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = life * 0.38;
    ctx.fillStyle = item.color;
    ctx.beginPath();
    ctx.arc(0, 0, unit * (9 + 9 * intensity) * scale, 0, Math.PI * 2);
    ctx.fill();

    const square = unit * (51 + 64 * intensity) * (0.78 + 1.68 * grow) * scale;
    // Rotated square / diamond frame, slightly larger than the square.
    ctx.globalAlpha = life * 0.58;
    ctx.strokeStyle = item.accent;
    ctx.lineWidth = Math.max(1, unit * 3);
    const diamond = square * 0.74;
    ctx.beginPath();
    ctx.moveTo(0, -diamond);
    ctx.lineTo(diamond, 0);
    ctx.lineTo(0, diamond);
    ctx.lineTo(-diamond, 0);
    ctx.closePath();
    ctx.stroke();

    // Axis-aligned square frame.
    ctx.globalAlpha = life * 0.95;
    ctx.strokeStyle = item.color;
    ctx.lineWidth = Math.max(1, unit * 3.8);
    ctx.strokeRect(-square / 2, -square / 2, square, square);

    // Two opposite arcs, slowly rotating; the broken ring from the close-up.
    ctx.save();
    ctx.rotate(p * 2.4 + (item.seed % 360) * Math.PI / 1800);
    const arcRadius = square * 0.62;
    ctx.lineWidth = Math.max(1, unit * 5);
    ctx.lineCap = 'round';
    for (let i = 0; i < 2; i += 1) {
      ctx.globalAlpha = life * (i === 0 ? 0.95 : 0.72);
      ctx.strokeStyle = i === 0 ? item.color : item.accent;
      const start = -0.62 + Math.PI * i;
      ctx.beginPath();
      ctx.arc(0, 0, arcRadius, start, start + 1.5);
      ctx.stroke();
    }
    ctx.restore();

    // Center dot.
    ctx.globalAlpha = Math.max(0, 1 - p * 2.4);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1, unit * (2.4 + 2 * intensity) * scale), 0, Math.PI * 2);
    ctx.fill();

    // Flat square shards: a mix of filled and outlined pieces.
    let index = 0;
    for (const particle of item.particles) {
      const pt = clamp01((t - particle.delay) / Math.max(0.05, particle.life));
      if (pt <= 0 || pt >= 1) continue;
      const distance = particle.speed * easeOutCubic(pt) * unit * 1.2;
      const x = Math.cos(particle.angle) * distance;
      const y = Math.sin(particle.angle) * distance;
      const size = unit * (7 + 13 * particle.size) * (1 - pt * 0.25);
      const alpha = (1 - pt) * 0.85;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(particle.spin + pt * 2.8);
      ctx.globalAlpha = alpha;
      const color = index % 4 === 1 ? '#ffffff' : (index % 2 === 0 ? item.color : item.accent);
      const soft = particle.soft ?? 0;
      const sprite = soft > 0 ? softShardSprite(color) : null;
      if (sprite) {
        const box = size * 2 * (1 + soft * 0.2);
        ctx.globalAlpha = alpha * 0.8;
        ctx.drawImage(sprite, -box / 2, -box / 2, box, box);
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(-size / 2, -size / 2, size, size);
      }
      ctx.restore();
      index += 1;
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * High-craft atmospheric ink & stage smoke:
   * two-tone billowing mist puffs + calligraphic curling wisps + backlit embers.
   */
  private drawSmoke(ctx: CanvasRenderingContext2D, item: EffectInstance, t: number, unit: number, horizontal: boolean): void {
    const p = clamp01(t);
    const life = 1 - p;
    const intensity = item.intensity;
    // Rotate coordinate space +90deg in horizontal mode so the plume billows
    // naturally rightward away from the vertical judgement line.
    ctx.save();
    if (horizontal) ctx.rotate(Math.PI / 2);

    const outerSmokeColor = mixColor(item.color, '#dce6f2', 0.62);
    const coreSmokeColor = mixColor(item.accent, '#f5f8fc', 0.55);
    const outerSprite = smokeSprite(outerSmokeColor);
    const coreSprite = smokeSprite(coreSmokeColor);

    ctx.globalCompositeOperation = 'source-over';
    // 1. Layered billowing cloud base (5 staggered overlapping puffs with vortex curl).
    if (outerSprite && coreSprite) {
      const baseScale = unit * (50 + 88 * intensity);
      const puffs = [
        { dx: -0.28, dy: -0.06, scale: 1.08, phase: 0, spin: -0.45, core: false },
        { dx: 0.26, dy: -0.14, scale: 0.94, phase: 0.08, spin: 0.5, core: false },
        { dx: -0.05, dy: -0.34, scale: 0.9, phase: 0.14, spin: -0.3, core: true },
        { dx: 0.14, dy: -0.52, scale: 0.78, phase: 0.22, spin: 0.4, core: false },
        { dx: -0.18, dy: -0.46, scale: 0.72, phase: 0.26, spin: -0.6, core: true },
      ];
      for (const puff of puffs) {
        const local = clamp01((p - puff.phase) / Math.max(0.12, 1 - puff.phase));
        if (local <= 0) continue;
        const swell = easeOutCubic(local);
        const size = baseScale * puff.scale * (0.52 + swell * 1.65);
        const alpha = Math.pow(1 - local, 1.35) * 0.32 * (0.55 + intensity * 0.48);
        const px = puff.dx * size * 0.95 + Math.sin(local * 3.2 + puff.spin * 4) * unit * 10;
        const py = puff.dy * size * 1.45 - unit * 24 * swell;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(puff.spin * local * 1.6 + (item.seed % 100) * 0.03);
        ctx.scale(1.18, 0.86);
        ctx.globalAlpha = alpha;
        ctx.drawImage(puff.core ? coreSprite : outerSprite, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
    }

    // 2. Calligraphic curling smoke tendrils unfurling from the hit point.
    const wispCount = 5;
    ctx.lineCap = 'round';
    for (let i = 0; i < wispCount; i += 1) {
      const spread = (i / (wispCount - 1) - 0.5) * 1.85;
      const wispPhase = clamp01((p - i * 0.03) / Math.max(0.2, 0.88 - i * 0.04));
      if (wispPhase <= 0 || wispPhase >= 1) continue;
      const reach = unit * (45 + 78 * intensity) * easeOutQuart(wispPhase);
      const sway = Math.sin(wispPhase * 4.4 + i * 1.7 + (item.seed % 17)) * unit * 22;
      const ex = Math.sin(spread) * reach * 0.9 + sway * 0.5;
      const ey = -Math.cos(spread * 0.65) * reach - unit * 14 * wispPhase;
      const cx = ex * 0.45 - sway;
      const cy = ey * 0.52;
      const wispGrad = ctx.createLinearGradient(0, 0, ex, ey);
      const wispCol = i % 2 === 0 ? outerSmokeColor : coreSmokeColor;
      wispGrad.addColorStop(0, 'rgba(0,0,0,0)');
      wispGrad.addColorStop(0.32, wispCol);
      wispGrad.addColorStop(0.75, wispCol);
      wispGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = Math.pow(1 - wispPhase, 1.45) * 0.28 * intensity;
      ctx.strokeStyle = wispGrad;
      ctx.lineWidth = Math.max(1.5, unit * (10 * (1 - wispPhase * 0.55)));
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(cx, cy, ex, ey);
      ctx.stroke();
    }

    // 3. Turbulent drifting smoke particles.
    for (const particle of item.particles) {
      const pt = clamp01((t - particle.delay) / Math.max(0.06, particle.life));
      if (pt <= 0 || pt >= 1) continue;
      const spread = 1 - Math.exp(-2.2 * pt);
      const distance = particle.speed * spread * unit * 1.55;
      const angle = particle.angle + Math.sin(pt * 3.1 + particle.wobble) * 0.28;
      const x = Math.cos(angle) * distance;
      const y = Math.sin(angle) * distance + particle.gravity * pt * pt * 0.65 * unit;
      const sprite = particle.variant === 0 ? coreSprite : outerSprite;
      if (!sprite) continue;
      const size = unit * (24 + 42 * particle.size + 48 * pt) * (0.68 + intensity * 0.55);
      const alpha = Math.pow(1 - pt, 1.4) * life * 0.26 * (0.55 + intensity * 0.52);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle + Math.PI / 2 + particle.spin * pt * 0.6);
      ctx.scale(1.28, 0.66);
      ctx.globalAlpha = Math.min(0.48, alpha);
      ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
      ctx.restore();
    }

    // 4. Delicate luminous embers floating up inside the backlit smoke.
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < Math.min(10, item.particles.length); i += 1) {
      const particle = item.particles[i];
      const pt = clamp01((t - particle.delay * 0.5) / Math.max(0.08, particle.life * 0.92));
      if (pt <= 0 || pt >= 1) continue;
      const spread = 1 - Math.exp(-2.5 * pt);
      const distance = particle.speed * spread * unit * 1.48;
      const angle = particle.angle + Math.sin(pt * 4.2 + particle.wobble) * 0.26;
      const x = Math.cos(angle) * distance;
      const y = Math.sin(angle) * distance + particle.gravity * pt * pt * 0.75 * unit;
      const twinkle = 0.65 + 0.35 * Math.sin(pt * 18 + particle.wobble);
      const r = Math.max(0.9, unit * (1.2 + particle.size * 2.2) * (1 - pt * 0.55));
      ctx.globalAlpha = (1 - pt) * life * 0.72 * intensity * twinkle;
      ctx.fillStyle = i % 3 === 0 ? '#ffffff' : (i % 2 === 0 ? item.color : item.accent);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. Crisp soft impact kiss + diffused mist shock ring.
    if (p < 0.22) {
      const flash = 1 - p / 0.22;
      const radius = unit * (18 + 32 * intensity) * (1 + p * 2.4);
      const glow = glowSprite('#ffffff');
      if (glow) {
        ctx.globalAlpha = flash * 0.45;
        ctx.drawImage(glow, -radius / 2, -radius / 2, radius, radius);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = life * 0.2 * intensity;
    ctx.strokeStyle = mixColor(item.color, '#ffffff', 0.35);
    ctx.lineWidth = Math.max(1, unit * 2.2 * life);
    ctx.beginPath();
    ctx.arc(0, 0, unit * (12 + 76 * easeOutQuint(p)), 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * High-craft molten electric spark shower:
   * white-hot cross star flash + tapered dual-tier molten needles + micro-arcs.
   */
  private drawSpark(ctx: CanvasRenderingContext2D, item: EffectInstance, t: number, unit: number, horizontal: boolean): void {
    const p = clamp01(t);
    const life = 1 - p;
    const intensity = item.intensity;
    ctx.save();
    if (horizontal) ctx.rotate(Math.PI / 2);
    ctx.globalCompositeOperation = 'lighter';

    // 1. Hot core bloom + razor 4-point lens cross glint.
    const glow = glowSprite(item.color);
    if (glow) {
      const radius = unit * (18 + 46 * easeOutCubic(Math.min(1, p * 2.4))) * (0.72 + intensity * 0.7);
      ctx.globalAlpha = Math.pow(life, 1.3) * 0.82;
      ctx.drawImage(glow, -radius / 2, -radius / 2, radius, radius);
    }
    if (p < 0.34) {
      const starP = p / 0.34;
      const starLife = 1 - starP;
      const armH = unit * (28 + 54 * intensity) * easeOutQuart(starP);
      const armV = armH * 0.62;
      const thick = Math.max(1.2, unit * (3.6 * starLife));
      ctx.globalAlpha = starLife * 0.92;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(-armH, 0);
      ctx.lineTo(0, -thick);
      ctx.lineTo(armH, 0);
      ctx.lineTo(0, thick);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -armV);
      ctx.lineTo(thick * 0.85, 0);
      ctx.lineTo(0, armV);
      ctx.lineTo(-thick * 0.85, 0);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Brief jagged electric micro-arcs crackling near the impact core.
    if (p < 0.38) {
      const arcLife = 1 - p / 0.38;
      const rng = mulberry32(item.seed ^ 0x9e3779b9);
      ctx.strokeStyle = mixColor(item.color, '#ffffff', 0.65);
      ctx.lineWidth = Math.max(0.9, unit * 1.5 * arcLife);
      ctx.globalAlpha = arcLife * 0.78 * intensity;
      for (let a = 0; a < 3; a += 1) {
        const dir = -Math.PI * 0.88 + rng() * Math.PI * 0.76;
        const len = unit * (24 + 42 * intensity) * easeOutCubic(p / 0.38);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        for (let seg = 1; seg <= 3; seg += 1) {
          const frac = seg / 3;
          const jitter = (rng() - 0.5) * unit * 16 * (1 - frac * 0.4);
          const px = Math.cos(dir) * len * frac - Math.sin(dir) * jitter;
          const py = Math.sin(dir) * len * frac + Math.cos(dir) * jitter;
          ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }

    // 3. Dual-tier molten spark needles & flickering cooling embers.
    ctx.lineCap = 'round';
    for (const particle of item.particles) {
      const pt = clamp01((t - particle.delay) / Math.max(0.05, particle.life));
      if (pt <= 0 || pt >= 1) continue;
      const k = particle.drag || 3.4;
      const expTerm = Math.exp(-k * pt);
      const distance = (particle.speed * (1 - expTerm) / k) * unit * 3.1;
      const x = Math.cos(particle.angle) * distance;
      const y = Math.sin(particle.angle) * distance + particle.gravity * pt * pt * 0.42 * unit;

      if (particle.variant === 1) {
        // Cooling flickering micro-ember.
        const flicker = 0.45 + 0.55 * Math.abs(Math.sin(pt * 24 + particle.wobble));
        const r = Math.max(0.8, unit * (1.2 + particle.size * 22) * (1 - pt * 0.55));
        ctx.globalAlpha = (1 - pt) * 0.9 * flicker;
        ctx.fillStyle = pt < 0.28 ? '#ffffff' : (pt < 0.65 ? item.color : item.accent);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Tapered molten needle streak aligned with instantaneous velocity.
        const vx = Math.cos(particle.angle) * particle.speed * expTerm * unit * 3.1;
        const vy = Math.sin(particle.angle) * particle.speed * expTerm * unit * 3.1 + 2 * particle.gravity * pt * 0.42 * unit;
        const speedLen = Math.max(1, Math.hypot(vx, vy));
        const streakLen = Math.min(unit * 38, Math.max(unit * 5, speedLen * 0.056 * (1 - pt * 0.4)));
        const tailX = x - (vx / speedLen) * streakLen;
        const tailY = y - (vy / speedLen) * streakLen;
        const grad = ctx.createLinearGradient(tailX, tailY, x, y);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.45, pt < 0.55 ? item.color : item.accent);
        grad.addColorStop(1, '#ffffff');
        ctx.globalAlpha = (1 - pt * pt) * 0.96;
        ctx.strokeStyle = grad;
        ctx.lineWidth = Math.max(1, unit * (1.4 + particle.size * 18) * (1 - pt * 0.52));
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
    }

    // 4. Double crisp shockwave rings.
    ctx.globalAlpha = life * 0.46;
    ctx.strokeStyle = item.color;
    ctx.lineWidth = Math.max(0.9, unit * 2.2 * life);
    ctx.beginPath();
    ctx.arc(0, 0, unit * (10 + 58 * easeOutQuint(p)), 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = Math.max(0, 1 - p * 1.6) * 0.55;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(0.7, unit * 1.4 * life);
    ctx.beginPath();
    ctx.arc(0, 0, unit * (6 + 34 * easeOutCubic(p)), 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Resonance Ripples (涟漪):
   * 3 staggered harmonic acoustic rings + specular water crest arcs + floating light pearls.
   */
  private drawRipple(ctx: CanvasRenderingContext2D, item: EffectInstance, t: number, unit: number): void {
    const p = clamp01(t);
    const life = 1 - p;
    const intensity = item.intensity;
    const scale = 0.78 + intensity * 0.45;
    ctx.globalCompositeOperation = 'source-over';

    // 1. Soft inner resonant bloom.
    const glow = glowSprite(item.color);
    if (glow) {
      const r = unit * (32 + 54 * easeOutCubic(p)) * scale;
      ctx.globalAlpha = Math.pow(life, 1.5) * 0.34 * intensity;
      ctx.drawImage(glow, -r / 2, -r / 2, r, r);
    }

    // 2. Three staggered concentric acoustic waves with specular crest arcs.
    const waves = [
      { delay: 0, maxR: 88, width: 3.2, color: item.color, alpha: 0.92, specular: true },
      { delay: 0.12, maxR: 70, width: 2.2, color: item.accent, alpha: 0.68, specular: true },
      { delay: 0.25, maxR: 52, width: 1.4, color: '#ffffff', alpha: 0.52, specular: false },
    ];
    for (let w = 0; w < waves.length; w += 1) {
      const wave = waves[w];
      const wp = clamp01((p - wave.delay) / Math.max(0.1, 1 - wave.delay));
      if (wp <= 0) continue;
      const wLife = 1 - wp;
      const radius = unit * (10 + wave.maxR * easeOutQuart(wp)) * scale;

      ctx.globalAlpha = wLife * wLife * wave.alpha * intensity;
      ctx.strokeStyle = wave.color;
      ctx.lineWidth = Math.max(0.8, unit * wave.width * (0.4 + 0.6 * wLife));
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Refracted specular highlight arcs riding opposite crests of the ripple.
      if (wave.specular) {
        const rot = (item.seed % 360) * Math.PI / 180 + wp * 0.9 * (w === 0 ? 1 : -1);
        ctx.lineCap = 'round';
        ctx.globalAlpha = wLife * 0.72 * intensity;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(0.9, unit * (wave.width * 0.65) * wLife);
        ctx.beginPath();
        ctx.arc(0, 0, radius, rot - 0.42, rot + 0.42);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, radius, rot + Math.PI - 0.28, rot + Math.PI + 0.28);
        ctx.stroke();
      }
    }

    // 3. Delicate pluck-point harmonic diamond glint.
    if (p < 0.34) {
      const gp = 1 - p / 0.34;
      const r = unit * (14 + 14 * easeOutCubic(p / 0.34)) * scale;
      ctx.globalAlpha = gp * 0.85;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.9, unit * 1.5 * gp);
      ctx.beginPath();
      ctx.moveTo(-r, 0);
      ctx.lineTo(r, 0);
      ctx.moveTo(0, -r * 0.75);
      ctx.lineTo(0, r * 0.75);
      ctx.stroke();
    }

    // 4. Floating luminous water droplets & pearls drifting outward.
    for (const particle of item.particles) {
      const pt = clamp01((t - particle.delay) / Math.max(0.06, particle.life));
      if (pt <= 0 || pt >= 1) continue;
      const dist = particle.speed * (1 - Math.exp(-2.4 * pt)) / 2.4 * unit * 1.9 * scale;
      const swirl = particle.angle + Math.sin(pt * 3 + particle.wobble) * 0.14;
      const x = Math.cos(swirl) * dist;
      const y = Math.sin(swirl) * dist + particle.gravity * pt * pt * 0.45 * unit;
      const r = Math.max(1.2, unit * (2 + 4.4 * particle.size) * (1 - pt * 0.48));
      const pAlpha = Math.sin(pt * Math.PI) * 0.9 * intensity;

      if (particle.variant === 0) {
        // Hollow bubble droplet with specular highlight dot.
        ctx.globalAlpha = pAlpha * 0.82;
        ctx.strokeStyle = mixColor(item.color, '#ffffff', 0.45);
        ctx.lineWidth = Math.max(0.8, unit * 1.2);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x - r * 0.32, y - r * 0.32, Math.max(0.6, r * 0.28), 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Soft luminous light pearl.
        ctx.globalAlpha = pAlpha * 0.92;
        ctx.fillStyle = particle.variant === 1 ? item.color : mixColor(item.accent, '#ffffff', 0.5);
        ctx.beginPath();
        ctx.arc(x, y, r * 0.72, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.globalAlpha = 1;
  }

  /**
   * Crystal Prism Shatter (棱镜):
   * chromatic-dispersed hexagonal shockwave + 3D-tumbling faceted crystal shards.
   */
  private drawPrism(ctx: CanvasRenderingContext2D, item: EffectInstance, t: number, unit: number): void {
    const p = clamp01(t);
    const life = 1 - p;
    const intensity = item.intensity;
    const scale = 0.78 + intensity * 0.44;
    const grow = easeOutQuint(p);
    const baseRot = (item.seed % 360) * Math.PI / 180;

    const drawHex = (cx: number, cy: number, radius: number, rot: number, sides = 6) => {
      ctx.beginPath();
      for (let i = 0; i < sides; i += 1) {
        const a = rot + (i / sides) * Math.PI * 2;
        const px = cx + Math.cos(a) * radius;
        const py = cy + Math.sin(a) * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    ctx.globalCompositeOperation = 'source-over';
    ctx.lineJoin = 'miter';

    // 1. Chromatic dispersion hexagonal shockwave (3 subtly split spectral echoes).
    const hexR = unit * (22 + 64 * grow) * scale;
    const disp = unit * (3.4 * life + 0.8);
    const rot = baseRot + p * 0.45;
    const channels: Array<{ dx: number; dy: number; color: string; alpha: number; lw: number }> = [
      { dx: -disp, dy: -disp * 0.4, color: item.accent, alpha: 0.62, lw: 2.2 },
      { dx: disp, dy: disp * 0.4, color: item.color, alpha: 0.78, lw: 2.4 },
      { dx: 0, dy: 0, color: '#ffffff', alpha: 0.9, lw: 1.6 },
    ];
    for (const ch of channels) {
      ctx.globalAlpha = life * ch.alpha * intensity;
      ctx.strokeStyle = ch.color;
      ctx.lineWidth = Math.max(1, unit * ch.lw * (0.4 + 0.6 * life));
      drawHex(ch.dx, ch.dy, hexR, rot, 6);
      ctx.stroke();
    }

    // 2. Inner counter-rotating translucent crystal facet polygon.
    const innerR = unit * (14 + 34 * easeOutCubic(p)) * scale;
    ctx.globalAlpha = life * 0.18 * intensity;
    ctx.fillStyle = item.color;
    drawHex(0, 0, innerR, -rot * 1.2, 6);
    ctx.fill();
    ctx.globalAlpha = life * 0.6 * intensity;
    ctx.strokeStyle = mixColor(item.color, '#ffffff', 0.4);
    ctx.lineWidth = Math.max(0.9, unit * 1.4);
    ctx.stroke();

    // 3. Sharp 4-point diamond crystal flash at center.
    if (p < 0.36) {
      const sp = 1 - p / 0.36;
      const arm = unit * (26 + 38 * easeOutCubic(p / 0.36)) * scale;
      const mid = arm * 0.22 * sp;
      ctx.save();
      ctx.rotate(baseRot * 0.5 + p * 1.4);
      ctx.globalAlpha = sp * 0.92;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(0, -arm);
      ctx.lineTo(mid, -mid);
      ctx.lineTo(arm, 0);
      ctx.lineTo(mid, mid);
      ctx.lineTo(0, arm);
      ctx.lineTo(-mid, mid);
      ctx.lineTo(-arm, 0);
      ctx.lineTo(-mid, -mid);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 4. 3D-tumbling faceted crystal shards (triangles & elongated kites with specular flash).
    for (const particle of item.particles) {
      const pt = clamp01((t - particle.delay) / Math.max(0.05, particle.life));
      if (pt <= 0 || pt >= 1) continue;
      const dist = particle.speed * easeOutQuart(pt) * unit * 1.35 * scale;
      const x = Math.cos(particle.angle) * dist;
      const y = Math.sin(particle.angle) * dist;
      const tumble = Math.cos(particle.wobble + pt * particle.spin * 1.8);
      const scaleY = 0.28 + Math.abs(tumble) * 0.72;
      const glint = Math.abs(tumble) > 0.86;
      const sz = unit * (7.5 + 11.5 * particle.size) * (1 - pt * 0.32);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(particle.angle + particle.spin * pt * 0.75);
      ctx.scale(1, scaleY);
      ctx.globalAlpha = (1 - pt) * 0.92 * intensity;

      ctx.beginPath();
      if (particle.variant === 0) {
        // Elongated diamond / kite crystal.
        ctx.moveTo(sz * 1.15, 0);
        ctx.lineTo(0, sz * 0.52);
        ctx.lineTo(-sz * 0.85, 0);
        ctx.lineTo(0, -sz * 0.52);
      } else {
        // Razor crystal triangle.
        ctx.moveTo(sz * 1.1, 0);
        ctx.lineTo(-sz * 0.65, sz * 0.65);
        ctx.lineTo(-sz * 0.45, -sz * 0.55);
      }
      ctx.closePath();

      const baseCol = particle.variant === 2 ? item.accent : item.color;
      ctx.fillStyle = glint ? '#ffffff' : mixColor(baseCol, '#ffffff', particle.variant === 1 ? 0.35 : 0.08);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.72)';
      ctx.lineWidth = Math.max(0.7, unit * 1);
      ctx.stroke();
      ctx.restore();
    }

    ctx.globalAlpha = 1;
  }

  /**
   * Cyber Neon Pulse (脉冲):
   * dual counter-rotating HUD tech rings + 6-ray laser spikes + radial equalizer bars.
   */
  private drawCyber(ctx: CanvasRenderingContext2D, item: EffectInstance, t: number, unit: number, horizontal: boolean): void {
    const p = clamp01(t);
    const life = 1 - p;
    const intensity = item.intensity;
    const scale = 0.78 + intensity * 0.44;
    const grow = easeOutQuint(p);
    const seedAngle = (item.seed % 360) * Math.PI / 180;

    ctx.globalCompositeOperation = 'lighter';

    // 1. Brief neon scan-slice along the judgement axis.
    if (p < 0.28) {
      const sp = p / 0.28;
      const sLife = 1 - sp;
      const span = unit * (55 + 95 * easeOutQuart(sp)) * scale;
      const thick = Math.max(1.4, unit * (4.2 * sLife));
      ctx.save();
      if (horizontal) ctx.rotate(Math.PI / 2);
      const grad = ctx.createLinearGradient(-span, 0, span, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.25, item.color);
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(0.75, item.accent);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = sLife * 0.92 * intensity;
      ctx.fillStyle = grad;
      ctx.fillRect(-span, -thick / 2, span * 2, thick);
      ctx.restore();
    }

    // 2. Outer CW segmented HUD tech-ring with perimeter ticks.
    const outerR = unit * (24 + 58 * grow) * scale;
    ctx.save();
    ctx.rotate(seedAngle + p * 1.8);
    ctx.strokeStyle = item.color;
    ctx.lineWidth = Math.max(1.4, unit * 2.6 * (0.35 + 0.65 * life));
    ctx.globalAlpha = life * 0.88 * intensity;
    const segs = 6;
    for (let i = 0; i < segs; i += 1) {
      const a0 = (i / segs) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, a0, a0 + 0.62);
      ctx.stroke();
      // Calibration notch extending outward from each arc start.
      const tickLen = unit * (6 + 5 * life) * scale;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * outerR, Math.sin(a0) * outerR);
      ctx.lineTo(Math.cos(a0) * (outerR + tickLen), Math.sin(a0) * (outerR + tickLen));
      ctx.stroke();
    }
    ctx.restore();

    // 3. Inner CCW accent bracket ring.
    const innerR = unit * (14 + 38 * easeOutCubic(p)) * scale;
    ctx.save();
    ctx.rotate(-seedAngle - p * 2.5);
    ctx.strokeStyle = item.accent;
    ctx.lineWidth = Math.max(1.2, unit * 2.2 * (0.4 + 0.6 * life));
    ctx.globalAlpha = life * 0.8 * intensity;
    for (let i = 0; i < 4; i += 1) {
      const a0 = (i / 4) * Math.PI * 2 + 0.25;
      ctx.beginPath();
      ctx.arc(0, 0, innerR, a0, a0 + 0.9);
      ctx.stroke();
    }
    ctx.restore();

    // 4. 6-ray tapered laser flare spikes (first 46%).
    if (p < 0.46) {
      const lp = p / 0.46;
      const lLife = 1 - lp;
      const spikeInner = unit * (8 + 26 * easeOutCubic(lp)) * scale;
      const spikeOuter = unit * (28 + 68 * easeOutQuart(lp)) * scale;
      ctx.lineCap = 'round';
      for (let i = 0; i < 6; i += 1) {
        const a = seedAngle * 0.5 + (i / 6) * Math.PI * 2;
        ctx.globalAlpha = lLife * 0.85 * intensity;
        ctx.strokeStyle = i % 2 === 0 ? '#ffffff' : item.color;
        ctx.lineWidth = Math.max(0.8, unit * (2.6 * lLife));
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * spikeInner, Math.sin(a) * spikeInner);
        ctx.lineTo(Math.cos(a) * spikeOuter, Math.sin(a) * spikeOuter);
        ctx.stroke();
      }
    }

    // 5. Radial quantized neon equalizer / data bars.
    for (const particle of item.particles) {
      const pt = clamp01((t - particle.delay) / Math.max(0.05, particle.life));
      if (pt <= 0 || pt >= 1) continue;
      const dist = particle.speed * easeOutQuart(pt) * unit * 1.28 * scale;
      const x = Math.cos(particle.angle) * dist;
      const y = Math.sin(particle.angle) * dist;
      const barLen = unit * (8 + 14 * particle.size) * (1 - pt * 0.55);
      const barThick = Math.max(1.4, unit * (2.6 + 2 * particle.size) * (1 - pt * 0.4));
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(particle.angle);
      ctx.globalAlpha = (1 - pt) * 0.9 * intensity;
      ctx.fillStyle = pt < 0.25 ? '#ffffff' : (particle.variant === 0 ? item.color : item.accent);
      ctx.fillRect(-barLen / 2, -barThick / 2, barLen, barThick);
      ctx.restore();
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}
