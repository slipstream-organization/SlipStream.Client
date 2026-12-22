import type { CarFrame, ReplayCar, ReplayModel } from '../replay/model';
import { newPose } from '../replay/trajectory';
import { liveryFor, type Livery } from './liveries';
import type { PixelPalette } from './palette';
import { SpriteBank, frameFor, type SpriteSize } from './sprites';
import { TILE, TileCache } from './tiles';

/**
 * Camera scales (metres per canvas pixel), chosen so the car is drawn at its real size:
 *  - close 0.2 m/px: the 27 px car sprite is 5.4 m long (an F1 car is ≈ 5.5 m), a 12–15 m track
 *    is 60–75 px wide, and 1 m of line is 5 px.
 *  - far 0.5 m/px: the 10 px sprite is 5 m; a whole corner fits the view.
 *  - overview: fitted to the circuit (≈ 3–8 m/px). A car would be a pixel or two there, so it is
 *    shown as a marker instead of a sprite — the only place the scale is not real.
 * OpenF1 positions are ≈ 4 Hz with metre-level noise: differences under ~1 m are not reliable.
 */
export const CAMERAS = [
  { id: 'close', mpp: 0.2, sprite: 'big', label: 'Близько' },
  { id: 'far', mpp: 0.5, sprite: 'small', label: 'Далі' },
  { id: 'overview', mpp: 0, sprite: null, label: 'Уся траса' },
] as const;
export type CameraId = (typeof CAMERAS)[number]['id'];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  kind: 'smoke' | 'spark';
}

/** Where the car ended up on the canvas this frame (canvas pixels) — for the HTML label. */
export interface CarScreen {
  visible: boolean;
  x: number;
  y: number;
  /** half the drawn car's extent, px — the label sits above it */
  r: number;
  speed: number; // m/s
}

const OVERVIEW_PAD = 60; // metres around the circuit in the overview
/** The camera looks ahead of the car by this much of its velocity, so the next corner is in view. */
const LOOKAHEAD_S = 0.3;

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private tiles: TileCache;
  private bank = new SpriteBank();
  private livery: Livery;
  private heading = NaN;
  private trail: { t: Float64Array; x: Float64Array; y: Float64Array } | null = null;
  private particles: Particle[] = [];
  private look = { x: 0, y: 0 };
  readonly frame: CarFrame;
  readonly screen: CarScreen = { visible: false, x: 0, y: 0, r: 0, speed: 0 };
  W = 384;
  H = 216;

  private canvas: HTMLCanvasElement;
  private model: ReplayModel;
  private car: ReplayCar;
  private palette: PixelPalette;
  reducedMotion: boolean;

  constructor(canvas: HTMLCanvasElement, model: ReplayModel, palette: PixelPalette, reducedMotion: boolean) {
    this.canvas = canvas;
    this.model = model;
    this.car = model.cars[0];
    this.palette = palette;
    this.reducedMotion = reducedMotion;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.tiles = new TileCache(model.geometry, palette);
    this.frame = model.newFrame(this.car);
    this.livery = liveryFor(this.car.driver.team, this.car.driver.color);
  }

  setPalette(p: PixelPalette) {
    if (p === this.palette) return;
    this.palette = p;
    this.tiles = new TileCache(this.model.geometry, p);
  }

  resize(W: number, H: number) {
    if (W === this.W && H === this.H) return;
    this.W = W;
    this.H = H;
    this.canvas.width = W;
    this.canvas.height = H;
    this.tiles.dropQueue();
  }

  /** Metres per pixel for a camera. */
  scale(camera: CameraId) {
    const c = CAMERAS.find((x) => x.id === camera)!;
    if (c.mpp) return c.mpp;
    const b = this.model.geometry.bbox;
    const fit = Math.max((b.maxX - b.minX + OVERVIEW_PAD * 2) / this.W, (b.maxY - b.minY + OVERVIEW_PAD * 2) / this.H);
    return Math.round(fit * 8) / 8; // quantised so a resize by a pixel or two reuses tiles
  }

  /**
   * Draw one frame.
   * @param clock replay clock, s
   * @param dtReal wall-clock seconds since the last frame (camera, heading smoothing)
   * @param dtClock replay seconds since the last frame (particles; 0 while paused)
   * @param snap jump the camera and heading (after a seek or camera change)
   */
  render(clock: number, camera: CameraId, dtReal: number, dtClock: number, snap: boolean) {
    const { ctx, model, palette: pal, W, H, frame: f } = this;
    const cam = CAMERAS.find((c) => c.id === camera)!;
    const mpp = this.scale(camera);
    const follow = cam.id !== 'overview';

    // 1. the car
    model.frame(this.car, clock, f);
    if (f.visible && !Number.isNaN(f.heading)) {
      if (Number.isNaN(this.heading) || snap) this.heading = f.heading;
      else {
        // the path tangent is already smooth; this only hides 1-frame quantisation steps
        const d = Math.atan2(Math.sin(f.heading - this.heading), Math.cos(f.heading - this.heading));
        this.heading += d * (1 - Math.exp(-dtReal / 0.04));
      }
    }

    // 2. camera. Car and track share one integer pixel origin, and the car's own pixel position is
    // rounded once: the car never jitters against the asphalt or the frame.
    let ox: number, oy: number;
    if (follow && f.visible) {
      const reach = Math.min(W, H) * 0.22 * mpp;
      let lx = f.pose.vx * LOOKAHEAD_S, ly = f.pose.vy * LOOKAHEAD_S;
      const len = Math.hypot(lx, ly);
      if (len > reach) {
        lx *= reach / len;
        ly *= reach / len;
      }
      if (snap || this.reducedMotion) this.look = { x: lx, y: ly };
      else {
        const k = 1 - Math.exp(-dtReal / 0.5);
        this.look.x += (lx - this.look.x) * k;
        this.look.y += (ly - this.look.y) * k;
      }
      ox = Math.round(f.pose.x / mpp) + Math.round(this.look.x / mpp) - (W >> 1);
      oy = Math.round(f.pose.y / mpp) + Math.round(this.look.y / mpp) - (H >> 1);
    } else {
      const b = model.geometry.bbox;
      ox = Math.round((b.minX + b.maxX) / 2 / mpp) - (W >> 1);
      oy = Math.round((b.minY + b.maxY) / 2 / mpp) - (H >> 1);
    }
    if (snap) this.tiles.dropQueue();
    const sx = (x: number) => Math.round(x / mpp) - ox;
    const sy = (y: number) => Math.round(y / mpp) - oy;

    // 3. static layer: tiles (plain grass where a tile is not ready yet)
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = pal.grass[1];
    ctx.fillRect(0, 0, W, H);
    const t0x = Math.floor(ox / TILE), t1x = Math.floor((ox + W) / TILE);
    const t0y = Math.floor(oy / TILE), t1y = Math.floor((oy + H) / TILE);
    for (let gy = t0y; gy <= t1y; gy++)
      for (let gx = t0x; gx <= t1x; gx++) {
        const tile = this.tiles.get(mpp, gx, gy);
        if (tile) ctx.drawImage(tile, gx * TILE - ox, gy * TILE - oy);
      }
    // warm the ring of tiles around the view
    for (let gy = t0y - 1; gy <= t1y + 1; gy++)
      for (let gx = t0x - 1; gx <= t1x + 1; gx++) if (gy < t0y || gy > t1y || gx < t0x || gx > t1x) this.tiles.get(mpp, gx, gy, false);
    this.tiles.pump(6);

    const scr = this.screen;
    scr.visible = f.visible;
    scr.speed = f.visible ? f.speed : 0;
    if (!f.visible) return scr;
    const x = sx(f.pose.x), y = sy(f.pose.y);
    scr.x = x;
    scr.y = y;

    if (cam.sprite) {
      // 4. particles under the car
      if (!this.reducedMotion) {
        if (dtClock > 0) this.spawn(f);
        this.stepParticles(dtClock, mpp, sx, sy);
      }
      // 5. the car at real size
      const sheet = this.bank.get(this.livery, f.compound, cam.sprite as SpriteSize);
      const k = frameFor(this.heading);
      const cx = x - (sheet.cell >> 1), cy = y - (sheet.cell >> 1);
      ctx.globalAlpha = f.pose.extrapolated ? 0.18 : 0.35;
      ctx.drawImage(sheet.shadow, k * sheet.cell, 0, sheet.cell, sheet.cell, cx + 1, cy + 2, sheet.cell, sheet.cell);
      ctx.globalAlpha = f.pose.extrapolated ? 0.55 : 1; // extrapolated past the data: faded, then hidden
      ctx.drawImage(sheet.atlas, k * sheet.cell, 0, sheet.cell, sheet.cell, cx, cy, sheet.cell, sheet.cell);
      ctx.globalAlpha = 1;
      scr.r = sheet.length >> 1;
    } else {
      // overview: the line driven so far, then a marker
      this.drawTrail(clock, sx, sy);
      ctx.fillStyle = pal.labelText;
      ctx.fillRect(x - 3, y - 3, 7, 7);
      ctx.fillStyle = this.car.driver.color;
      ctx.fillRect(x - 2, y - 2, 5, 5);
      scr.r = 4;
    }
    return scr;
  }

  /** The car's spline from the start of the lap to now, 1 px, in the team colour. */
  private drawTrail(clock: number, sx: (x: number) => number, sy: (y: number) => number) {
    if (!this.trail) this.trail = denseTrail(this.car, this.model.duration);
    const tr = this.trail;
    const { ctx } = this;
    ctx.fillStyle = this.car.driver.color;
    let px = NaN, py = NaN;
    for (let i = 0; i < tr.t.length && tr.t[i] <= clock; i++) {
      if (Number.isNaN(tr.x[i])) {
        px = NaN;
        continue;
      }
      const x = sx(tr.x[i]), y = sy(tr.y[i]);
      if (!Number.isNaN(px)) line(ctx, px, py, x, y, this.W, this.H, 1);
      px = x;
      py = y;
    }
  }

  private spawn(f: CarFrame) {
    const h = this.heading;
    const rx = f.pose.x - Math.cos(h) * 2.4, ry = f.pose.y - Math.sin(h) * 2.4;
    // tyre smoke under heavy braking — from the data's deceleration (≈ > 3 g)
    if (f.accel < -30 && f.speed > 25 && Math.random() < 0.5) {
      this.particles.push({ x: rx, y: ry, vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, life: 0, max: 0.6, kind: 'smoke' });
    }
    // floor sparks above ~310 km/h — decoration: OpenF1 has no ride-height data
    if (f.speed > 86 && Math.random() < 0.05) {
      for (let k = 0; k < 3; k++)
        this.particles.push({ x: rx, y: ry, vx: -Math.cos(h) * 20 + (Math.random() - 0.5) * 12, vy: -Math.sin(h) * 20 + (Math.random() - 0.5) * 12, life: 0, max: 0.18, kind: 'spark' });
    }
  }

  private stepParticles(dt: number, mpp: number, sx: (x: number) => number, sy: (y: number) => number) {
    const { ctx } = this;
    const out: Particle[] = [];
    for (const p of this.particles) {
      p.life += dt;
      if (p.life > p.max) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      out.push(p);
      const a = 1 - p.life / p.max;
      if (p.kind === 'smoke') {
        const r = Math.max(1, Math.round((0.8 + p.life * 3) / mpp));
        ctx.globalAlpha = 0.45 * a;
        ctx.fillStyle = '#d9dbdf';
        ctx.fillRect(sx(p.x) - (r >> 1), sy(p.y) - (r >> 1), r, r);
      } else {
        ctx.globalAlpha = a;
        ctx.fillStyle = p.life < p.max / 2 ? '#fff1a8' : '#ff9a1f';
        ctx.fillRect(sx(p.x), sy(p.y), 1, 1);
      }
    }
    ctx.globalAlpha = 1;
    this.particles = out.length > 300 ? out.slice(-300) : out;
  }
}

/** Positions every 50 ms over the replay (NaN where the car has no data). */
function denseTrail(car: ReplayCar, duration: number) {
  const n = Math.ceil(duration / 0.05) + 1;
  const t = new Float64Array(n), x = new Float64Array(n), y = new Float64Array(n);
  const pose = newPose();
  for (let i = 0; i < n; i++) {
    t[i] = i * 0.05;
    if (car.traj.at(t[i] + car.offset, pose) && !pose.extrapolated) {
      x[i] = pose.x;
      y[i] = pose.y;
    } else x[i] = y[i] = NaN;
  }
  return { t, x, y };
}

/** Bresenham line with square pixels of size `w` — no anti-aliasing. */
function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, W: number, H: number, w: number) {
  if ((x0 < -4 && x1 < -4) || (y0 < -4 && y1 < -4) || (x0 > W + 4 && x1 > W + 4) || (y0 > H + 4 && y1 > H + 4)) return;
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const stepX = x0 < x1 ? 1 : -1, stepY = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 4096; guard++) {
    ctx.fillRect(x0, y0, w, w);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += stepX;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += stepY;
    }
  }
}
