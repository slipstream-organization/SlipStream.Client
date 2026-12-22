import type { Compound } from '../data/types';
import { COMPOUND_COLOR } from './palette';
import { shade, type Livery, type Section } from './liveries';

/**
 * Procedural top-down F1 car sprites — drawn from a pixel template and a livery config, no image
 * files. Nose points up in the template.
 *
 * Roles: W front wing · E endplate · N nose · B chassis · S sidepod · G engine cover / fin ·
 * C cockpit opening · H halo · M mirror · T tyre · k tyre compound band · F floor / suspension ·
 * R rear wing · L rain light. Rear tyres are wider and longer than the fronts.
 */
// 11 × 27 px: at the close camera (0.2 m/px) that is 2.2 × 5.4 m — an F1 car is ≈ 2.0 × 5.5 m.
const BIG = [
  '.EWWWWWWWE.',
  '.EWWWNWWWE.',
  'TT..NNN..TT',
  'Tk.FNNNF.kT',
  'Tk..NNN..kT',
  'TT..NNN..TT',
  '....NBN....',
  '..M.BBB.M..',
  '..MSBBBSM..',
  '.SSBBHBBSS.',
  '.SSBHHHBSS.',
  '.SSHCCCHSS.',
  '.SSHCCCHSS.',
  '.SSBCCCBSS.',
  '.SSBBGBBSS.',
  '.SSBBGBBSS.',
  '..SBBGBBS..',
  '...BBGBB...',
  '..FBBGBBF..',
  'TT.FBGBF.TT',
  'TTkFBBBFkTT',
  'TTkFBBBFkTT',
  'TT.FBBBF.TT',
  'TT..BBB..TT',
  '.ERRRRRRRE.',
  '.ERRRRRRRE.',
  '.....L.....',
];
const BIG_SECTIONS: Record<Section, [number, number]> = { nose: [0, 8], cockpit: [9, 13], sidepods: [8, 16], engine: [14, 23], rear: [24, 26] };

/** Far-camera sprite: 5 × 11 px = 2.5 × 5.5 m at 0.5 m/px. */
const SMALL = [
  '.WWW.',
  'T.N.T',
  'T.N.T',
  '.SHS.',
  'SSCSS',
  '.SBS.',
  '.SGS.',
  '..G..',
  'TTBTT',
  'TTBTT',
  '.RRR.',
];
const SMALL_SECTIONS: Record<Section, [number, number]> = { nose: [0, 2], cockpit: [3, 4], sidepods: [3, 6], engine: [5, 8], rear: [10, 10] };

export const FRAMES = 64; // 5.625° per frame — turning reads as smooth even on the close camera
export type SpriteSize = 'big' | 'small';

export interface SpriteSheet {
  /** frames side by side, each `cell` × `cell` px */
  atlas: HTMLCanvasElement;
  shadow: HTMLCanvasElement;
  cell: number;
  /** template length in px — for placing labels above the car */
  length: number;
}

const TYRE = '#1b1b1e';
const COCKPIT = '#0b0b0d';
const LIGHT = '#ff2a1a';
const OUTLINE = 0xd90a0a0c; // ABGR, ~85 % opaque near-black

function roleColor(role: string, l: Livery, compound: Compound): string | null {
  switch (role) {
    case 'W': return l.frontWing;
    case 'E': return l.endplates;
    case 'N': return l.nose;
    case 'B': return l.body;
    case 'S': return l.sidepods;
    case 'G': return l.engineCover;
    case 'C': return COCKPIT;
    case 'H': return l.halo;
    case 'M': return l.mirrors;
    case 'T': return TYRE;
    case 'k': return COMPOUND_COLOR[compound] ?? COMPOUND_COLOR.UNKNOWN;
    case 'F': return l.floor;
    case 'R': return l.rearWing;
    case 'L': return LIGHT;
    default: return null;
  }
}

const PAINTABLE = new Set(['B', 'S', 'N', 'G']);

/** Template → colour grid (hex or null) with the livery layers and simple edge lighting. */
function paint(template: string[], sections: Record<Section, [number, number]>, l: Livery, compound: Compound) {
  const h = template.length, w = template[0].length;
  const mid = (w - 1) / 2;
  const grid: (string | null)[][] = template.map((row) => [...row].map((r) => roleColor(r, l, compound)));
  // nose tip: the first nose pixel row
  if (l.noseTip) {
    const r = template.findIndex((row) => row.includes('N'));
    for (let x = 0; x < w; x++) if (template[r][x] === 'N') grid[r][x] = l.noseTip;
  }
  for (const layer of l.layers) {
    const [r0, r1] = sections[layer.section];
    for (let y = r0; y <= Math.min(r1, h - 1); y++) {
      if (layer.pattern === 'alternate' && (y - r0) % 2) continue;
      const row = template[y];
      let first = -1, last = -1;
      for (let x = 0; x < w; x++) if (PAINTABLE.has(row[x])) {
        if (first < 0) first = x;
        last = x;
      }
      for (let x = 0; x < w; x++) {
        if (!PAINTABLE.has(row[x])) continue;
        if (layer.side === 'left' && x > mid) continue;
        if (layer.side === 'right' && x < mid) continue;
        const cols = layer.cols ?? 'all';
        if (cols === 'centre' && Math.abs(x - mid) > 0.5) continue;
        if (cols === 'edges' && x !== first && x !== last) continue;
        grid[y][x] = layer.color;
      }
    }
  }
  // edge lighting: lit on the car's left flank, shaded on the right — gives the body volume
  const lit = grid.map((row) => row.slice());
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = grid[y][x];
      if (!c || !PAINTABLE.has(template[y][x])) continue;
      if (x === 0 || !grid[y][x - 1]) lit[y][x] = shade(c, 0.22);
      else if (x === w - 1 || !grid[y][x + 1]) lit[y][x] = shade(c, -0.25);
    }
  return lit;
}

function toPixels(grid: (string | null)[][]) {
  const h = grid.length, w = grid[0].length;
  const px = new Uint32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = grid[y][x];
      if (!c) continue;
      const v = parseInt(c.slice(1), 16);
      px[y * w + x] = (0xff000000 | ((v & 255) << 16) | (v & 0xff00) | ((v >> 16) & 255)) >>> 0;
    }
  return { px, w, h };
}

/** Scale2x (EPX): doubles a pixel image and rounds diagonal steps instead of making blocks. */
function scale2x(src: Uint32Array, w: number, h: number) {
  const out = new Uint32Array(w * 2 * h * 2);
  const at = (x: number, y: number) => src[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const P = at(x, y), A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
      let e0 = P, e1 = P, e2 = P, e3 = P;
      if (C === A && C !== D && A !== B) e0 = A;
      if (A === B && A !== C && B !== D) e1 = B;
      if (D === C && D !== B && C !== A) e2 = C;
      if (B === D && B !== A && D !== C) e3 = D;
      const o = y * 2 * w * 2 + x * 2;
      out[o] = e0;
      out[o + 1] = e1;
      out[o + w * 2] = e2;
      out[o + w * 2 + 1] = e3;
    }
  return out;
}

/**
 * 64 rotations, RotSprite-style: the sprite is upscaled 4× with Scale2x twice, rotated with
 * nearest-neighbour sampling at each destination pixel centre, and gets a 1 px dark outline so it
 * reads on any asphalt. Frame k is the car turned k × 5.625° clockwise from nose-up.
 */
export function buildSheet(l: Livery, compound: Compound, size: SpriteSize): SpriteSheet {
  const template = size === 'big' ? BIG : SMALL;
  const { px, w, h } = toPixels(paint(template, size === 'big' ? BIG_SECTIONS : SMALL_SECTIONS, l, compound));
  const up = scale2x(scale2x(px, w, h), w * 2, h * 2);
  const W4 = w * 4, H4 = h * 4;
  const cell = Math.ceil(Math.hypot(w, h)) + 3;
  const atlas = document.createElement('canvas');
  atlas.width = cell * FRAMES;
  atlas.height = cell;
  const shadow = document.createElement('canvas');
  shadow.width = cell * FRAMES;
  shadow.height = cell;
  const actx = atlas.getContext('2d')!;
  const sctx = shadow.getContext('2d')!;
  const img = actx.createImageData(cell * FRAMES, cell);
  const simg = sctx.createImageData(cell * FRAMES, cell);
  const out = new Uint32Array(img.data.buffer);
  const sout = new Uint32Array(simg.data.buffer);
  const stride = cell * FRAMES;

  for (let f = 0; f < FRAMES; f++) {
    const a = (f / FRAMES) * Math.PI * 2;
    const cos = Math.cos(a), sin = Math.sin(a);
    const frame = new Uint32Array(cell * cell);
    for (let y = 0; y < cell; y++)
      for (let x = 0; x < cell; x++) {
        // destination pixel centre relative to the cell centre, rotated back into the sprite
        const dx = x + 0.5 - cell / 2, dy = y + 0.5 - cell / 2;
        const sx = cos * dx + sin * dy + w / 2;
        const sy = -sin * dx + cos * dy + h / 2;
        const ux = Math.floor(sx * 4), uy = Math.floor(sy * 4);
        if (ux < 0 || uy < 0 || ux >= W4 || uy >= H4) continue;
        frame[y * cell + x] = up[uy * W4 + ux];
      }
    for (let y = 0; y < cell; y++)
      for (let x = 0; x < cell; x++) {
        const o = y * stride + f * cell + x;
        const v = frame[y * cell + x];
        if (v) {
          out[o] = v;
          sout[o] = 0xff000000;
          continue;
        }
        const n = (xx: number, yy: number) => xx >= 0 && yy >= 0 && xx < cell && yy < cell && frame[yy * cell + xx] !== 0;
        if (n(x - 1, y) || n(x + 1, y) || n(x, y - 1) || n(x, y + 1)) {
          out[o] = OUTLINE;
          sout[o] = 0xff000000;
        }
      }
  }
  actx.putImageData(img, 0, 0);
  sctx.putImageData(simg, 0, 0);
  return { atlas, shadow, cell, length: h };
}

/** Frame index for a heading (radians, 0 = +x / east, y down): nose-up is heading −π/2. */
export function frameFor(heading: number) {
  const a = heading + Math.PI / 2;
  const k = Math.round((a / (Math.PI * 2)) * FRAMES);
  return ((k % FRAMES) + FRAMES) % FRAMES;
}

/** Lazily built sheets per livery × compound × size. */
export class SpriteBank {
  private sheets = new Map<string, SpriteSheet>();
  get(l: Livery, compound: Compound, size: SpriteSize) {
    const key = `${l.id}:${compound}:${size}`;
    let s = this.sheets.get(key);
    if (!s) this.sheets.set(key, (s = buildSheet(l, compound, size)));
    return s;
  }
}
