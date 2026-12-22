import { PIT_HALF, type Projection, type TrackGeometry } from '../replay/geometry';
import { abgr, type PixelPalette } from './palette';

/**
 * The static track layer, rendered once per zoom into 128-px tiles and cached (LRU).
 *
 * Every pixel is classified from its distance to the data-built centre line — asphalt, edge line,
 * kerb, gravel, fence, grandstand, grass, trees — and written straight into ImageData. No canvas
 * path drawing, so there is no anti-aliasing: edges are hard pixels at every zoom, which is what
 * makes it read as pixel art rather than a blurred vector map.
 *
 * Only tiles in and around the view are rendered, within a per-frame time budget, so a zoom change
 * never stalls a frame; a missing tile shows plain grass for a frame or two.
 */
export const TILE = 128;
const MAX_TILES = 360;

type Colors = { [K in keyof PixelPalette]: PixelPalette[K] extends string ? number : PixelPalette[K] extends string[] ? number[] : never };

export class TileCache {
  private tiles = new Map<string, HTMLCanvasElement>();
  /** tiles in view first, prefetch of the ring around it after */
  private queue: { key: string; mpp: number; tx: number; ty: number }[] = [];
  private idle: { key: string; mpp: number; tx: number; ty: number }[] = [];
  private queued = new Set<string>();
  private readonly c: Colors;
  /** bumps whenever a tile lands — the renderer redraws then even if nothing else moved */
  version = 0;

  private readonly g: TrackGeometry;

  constructor(g: TrackGeometry, palette: PixelPalette) {
    this.g = g;
    const c = {} as Record<string, number | number[]>;
    for (const [k, v] of Object.entries(palette)) {
      if (typeof v === 'string' && v.startsWith('#')) c[k] = abgr(v);
      else if (Array.isArray(v)) c[k] = v.map((x) => abgr(x));
    }
    this.c = c as Colors;
  }

  /** Cached tile or undefined (then it is queued; `visible` tiles jump ahead of the prefetch). */
  get(mpp: number, tx: number, ty: number, visible = true): HTMLCanvasElement | undefined {
    const key = `${mpp}:${tx}:${ty}`;
    const hit = this.tiles.get(key);
    if (hit) {
      // LRU: re-insert as most recent
      this.tiles.delete(key);
      this.tiles.set(key, hit);
      return hit;
    }
    if (!this.queued.has(key)) {
      this.queued.add(key);
      (visible ? this.queue : this.idle).push({ key, mpp, tx, ty });
    } else if (visible) {
      const k = this.idle.findIndex((j) => j.key === key);
      if (k >= 0) this.queue.push(...this.idle.splice(k, 1));
    }
    return undefined;
  }

  /** Render queued tiles until the budget is spent (always at least one). */
  pump(budgetMs: number) {
    const t0 = performance.now();
    while (this.queue.length || this.idle.length) {
      const job = (this.queue.length ? this.queue : this.idle).shift()!;
      if (this.tiles.has(job.key)) continue;
      this.queued.delete(job.key);
      this.tiles.set(job.key, this.render(job.mpp, job.tx, job.ty));
      this.version += 1;
      if (this.tiles.size > MAX_TILES) this.tiles.delete(this.tiles.keys().next().value!);
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  /** Forget the queue (camera jumped) — tiles that are no longer in view are not worth rendering. */
  dropQueue() {
    this.queue.length = 0;
    this.idle.length = 0;
    this.queued.clear();
  }

  private render(mpp: number, tx: number, ty: number) {
    const canvas = document.createElement('canvas');
    canvas.width = TILE;
    canvas.height = TILE;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(TILE, TILE);
    const px = new Uint32Array(img.data.buffer);
    const { g, c } = this;
    const fine = mpp < 1.5; // edge lines, kerbs and fence posts only exist where a metre is visible
    const L = g.length;

    // pass 1: exact nearest segment on a coarse lattice (every S px) — the expensive grid search
    const S = 4, CN = TILE / S + 1;
    const coarseSeg = new Int32Array(CN * CN);
    const coarsePit = new Float64Array(CN * CN);
    for (let cy = 0; cy < CN; cy++)
      for (let cx = 0; cx < CN; cx++) {
        const wx = (tx * TILE + cx * S) * mpp, wy = (ty * TILE + cy * S) * mpp;
        coarseSeg[cy * CN + cx] = g.project(wx, wy)?.i ?? -1;
        coarsePit[cy * CN + cx] = g.pits.length ? g.pitDistance(wx, wy) : Infinity;
      }
    const reach = S * mpp * 1.5; // how far a pixel can be from its lattice corners
    const cands = [0, 0, 0, 0];
    const p: Projection = { i: 0, u: 0, s: 0, d: 0, dist: 0 };
    // distance beyond the track edge per pixel, for the tree pass (Infinity = far from everything)
    const free = new Float32Array(TILE * TILE).fill(-1);

    for (let y = 0; y < TILE; y++) {
      const gy = ty * TILE + y;
      const wy = (gy + 0.5) * mpp;
      const cy = Math.floor(y / S);
      for (let x = 0; x < TILE; x++) {
        const gx = tx * TILE + x;
        const wx = (gx + 0.5) * mpp;
        const n = hash(gx, gy);
        let col: number;

        // pass 2: only the segments next to the corners' nearest ones (the nearest index varies smoothly)
        const cx = Math.floor(x / S);
        const k00 = cy * CN + cx, k10 = k00 + 1, k01 = k00 + CN, k11 = k01 + 1;
        let count = 0;
        for (const k of [k00, k10, k01, k11]) {
          const i = coarseSeg[k];
          if (i < 0) continue;
          let dup = false;
          for (let m = 0; m < count; m++) if (cands[m] === i) dup = true;
          if (!dup) cands[count++] = i;
        }
        const hit = g.nearestAround(cands, count, 2, wx, wy, p);
        const nearPit = Math.min(coarsePit[k00], coarsePit[k10], coarsePit[k01], coarsePit[k11]) < PIT_HALF + reach;
        const pitD = nearPit ? g.pitDistance(wx, wy) : Infinity;

        if (hit) {
          const half = g.half[p.i];
          const dist = p.dist;
          const side = p.d >= 0 ? 1 : -1;
          // overview: a clean map — asphalt at least 3 px wide with a 1 px edge line, no run-off detail
          const asphaltHalf = fine ? half : Math.max(half, mpp * 2);
          const lineW = fine ? Math.max(0.5, mpp * 0.9) : mpp;
          const kerbW = fine ? Math.max(1.3, mpp) : 0;
          const gravelW = fine && g.gravelSide[p.i] === side ? g.gravel[p.i] : 0;
          const fenceD = half + (gravelW > 0 ? kerbW + gravelW + 2 : 6);

          if (dist < asphaltHalf - lineW) {
            // start/finish line: chequered band at s ∈ [0, 2 m)
            const s = p.s;
            if (s < 2 || s > L - 0.0001) col = (Math.floor(s / 0.8) + Math.floor((p.d + 40) / 0.8)) & 1 ? c.labelBg : c.line;
            else col = n < 0.1 ? c.asphalt[1] : c.asphalt[0];
          } else if (dist < asphaltHalf) col = c.line;
          else if (pitD < PIT_HALF) col = pitD > PIT_HALF - Math.max(0.4, mpp * 0.9) && fine ? c.line : c.pit;
          else if (g.kerb[p.i] && dist < half + kerbW) col = Math.floor(p.s / 2.4) & 1 ? c.kerbRed : c.kerbWhite;
          else if (gravelW > 0 && dist < half + kerbW + gravelW) col = n < 0.35 ? c.gravel[1] : c.gravel[0];
          else if (fine && Math.abs(dist - fenceD) < Math.max(0.35, mpp * 0.5)) col = fine && p.s % 4 < 0.6 ? c.fencePost : c.fence;
          else if (fine && dist > half + 12 && dist < half + 25 && Math.abs(g.k[p.i]) < 1 / 500 && stand(p.s, side) && gravelW === 0) {
            col = standPixel(c, dist - half - 12, n);
          } else {
            col = grass(c, wx, wy, n, mpp);
            free[y * TILE + x] = dist - half;
          }
        } else if (pitD < PIT_HALF) col = c.pit;
        else {
          col = grass(c, wx, wy, n, mpp);
          free[y * TILE + x] = Infinity;
        }

        px[y * TILE + x] = col;
      }
    }
    if (mpp < 2) trees(px, free, c, tx, ty, mpp);
    ctx.putImageData(img, 0, 0);
    return canvas;
  }
}

/* ------------------------------------------------------------------ scenery */

/** Grandstand blocks along straights: deterministic from the distance along the lap and the side. */
function stand(s: number, side: number) {
  const block = Math.floor(s / 180);
  const along = s - block * 180;
  return hash(block, side * 7 + 3) < 0.45 && along > 20 && along < 115;
}

function standPixel(c: Colors, depth: number, n: number) {
  if (depth < 1.2 || depth > 11.5) return c.standRoof;
  const row = Math.floor(depth / 1.1);
  // seat rows read as stripes; spectators are sparse dots on them
  if (row % 3 === 2) return c.standRoof;
  if (n < 0.22) return c.crowd[n < 0.15 ? 0 : n < 0.19 ? 1 : 2];
  return row & 1 ? c.standSeat[0] : c.standSeat[1];
}

/**
 * Trees on a 14 m lattice (~40 % of cells hold one, radius 3–5 m), only on grass more than 30 m
 * from the track edge, and only where a canopy is a few pixels across — at overview scale they
 * would be noise. Drawn per tree over the finished grass: shadows first, then canopies lit from
 * the top-left.
 */
function trees(px: Uint32Array, free: Float32Array, c: Colors, tx: number, ty: number, mpp: number) {
  const cell = 14;
  const x0 = tx * TILE * mpp, y0 = ty * TILE * mpp, span = TILE * mpp;
  const list: [number, number, number][] = [];
  for (let gx = Math.floor((x0 - 8) / cell); gx <= Math.floor((x0 + span + 8) / cell); gx++)
    for (let gy = Math.floor((y0 - 8) / cell); gy <= Math.floor((y0 + span + 8) / cell); gy++) {
      if (hash(gx, gy * 31 + 7) > 0.4) continue;
      list.push([(gx + 0.2 + hash(gx * 3, gy) * 0.6) * cell, (gy + 0.2 + hash(gx, gy * 5) * 0.6) * cell, 3 + hash(gx * 7, gy * 11) * 2]);
    }
  for (const pass of [0, 1])
    for (const [ox, oy, r] of list) {
      const sx = pass === 0 ? ox + r * 0.35 : ox, sy = pass === 0 ? oy + r * 0.35 : oy;
      const ax = Math.max(0, Math.floor((sx - r - x0) / mpp)), bx = Math.min(TILE - 1, Math.ceil((sx + r - x0) / mpp));
      const ay = Math.max(0, Math.floor((sy - r - y0) / mpp)), by = Math.min(TILE - 1, Math.ceil((sy + r - y0) / mpp));
      for (let y = ay; y <= by; y++)
        for (let x = ax; x <= bx; x++) {
          const k = y * TILE + x;
          if (!(free[k] > 30)) continue;
          const dx = x0 + (x + 0.5) * mpp - sx, dy = y0 + (y + 0.5) * mpp - sy;
          if (dx * dx + dy * dy >= r * r) continue;
          if (pass === 0) px[k] = c.grassDark;
          else {
            const lit = (dx + dy) / r;
            px[k] = lit < -0.45 ? c.tree[2] : lit > 0.5 ? c.tree[0] : c.tree[1];
          }
        }
    }
}

/** Mowed grass in bands that stay several pixels wide at any zoom. */
function grass(c: Colors, wx: number, wy: number, n: number, mpp: number) {
  if (mpp < 2 && n < 0.06) return c.grass[2];
  const band = Math.max(10, mpp * 8); // mowing bands stay several pixels wide at any zoom
  return Math.floor((wx + wy * 0.25) / band) & 1 ? c.grass[0] : c.grass[1];
}

/** Integer hash → [0, 1). Stable per pixel, so scenery never shimmers between frames. */
export function hash(x: number, y: number) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
