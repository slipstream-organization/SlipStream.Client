import { Trajectory, newPose } from './trajectory';

/**
 * The circuit, built from the data only — nothing is drawn from a hand-made map.
 *
 *  1. reference line: the fastest loaded lap, sampled from its spline and resampled every 2 m.
 *     s = 0 is where that car crossed the line (the lap's start timestamp), so the start/finish
 *     line comes from timing, not from a guess.
 *  2. width and centre: the field's trajectories are projected across the reference line and the
 *     band where car centres went (cut at the first ≥ 2 m empty gap — pit lane, off-track — and
 *     1 % trimmed) plus half a car is the asphalt, never narrower than a nominal 12 m.
 *     LIMIT OF THE DATA: OpenF1 / F1 live-timing positions are mapped onto one line of the
 *     circuit. Measured on the 2026 Australian GP qualifying (20 cars, 7 minutes, ≈ 860 samples
 *     per point, hot and out-laps mixed), the whole field fits a 2.1 m band in corners (median).
 *     Real lines differ by several metres there, so where a car was ACROSS the track (apex,
 *     track-out) is not in this data — only where it was ALONG the lap, and when. The band
 *     therefore comes out at the nominal width almost everywhere.
 *  3. curvature of the centre line marks corners: kerbs where the radius is under ~200 m, gravel
 *     on the outside of slow corners. Run-off type is NOT in the data — gravel is game styling.
 *  4. pit lane: drawn only where a loaded car was actually seen in the pit window, off the track.
 */

const STEP = 2; // metres between centre-line points
const GRID = 48; // spatial hash cell, metres (3×3 cells always cover ≥ 48 m)
const MARGIN = 1.0; // half a car: the measured band is of car centres
const MIN_HALF = 6; // 12 m — nominal width where the data shows no real spread (see 2. above)
const MAX_HALF = 11; // 22 m — the widest start straights
/** Positions needed around a point (±8 m) to trust the measured edges there. */
const MIN_SAMPLES = 12;
/** Lateral gap that separates the track from the pit lane or an off-track excursion, metres. */
const CLUSTER_GAP = 2;
const SAMPLE_DT = 0.025;
export const PIT_HALF = 3.5;

export interface Projection {
  i: number; // segment index
  u: number; // 0..1 along the segment
  s: number; // metres from the line
  d: number; // signed lateral offset (+ = normal side)
  dist: number; // |d| or the distance to the segment end
}

export interface PitPolyline {
  x: Float64Array;
  y: Float64Array;
}

export interface CarData {
  traj: Trajectory;
  /** windows (trajectory time, s) when this car is known to be in the pit lane */
  pitWindows: { from: number; to: number }[];
}

export class TrackGeometry {
  readonly n: number;
  readonly length: number;
  readonly cx: Float64Array;
  readonly cy: Float64Array;
  readonly nx: Float64Array;
  readonly ny: Float64Array;
  readonly half: Float64Array;
  readonly k: Float64Array; // signed curvature, 1/m (+ = turning towards +normal)
  readonly kerb: Uint8Array;
  readonly gravel: Float64Array; // gravel width on the outside, metres (0 = none)
  readonly pits: PitPolyline[];
  readonly bbox: { minX: number; minY: number; maxX: number; maxY: number };
  /** share of the lap where the edges were measured (the rest is interpolated) */
  readonly coverage: number;
  private readonly grid = new Map<number, number[]>();
  private readonly pitGrid = new Map<number, number[]>(); // packed (poly << 16) | segment

  constructor(ref: Trajectory, lapFrom: number, lapTo: number, cars: CarData[]) {
    // 1. reference line
    const P = resampleLoop(denseLine(ref, lapFrom, lapTo), STEP);
    const n = P.x.length;
    if (n < 50) throw new Error('reference lap too short');
    this.n = n;
    this.length = n * STEP;
    smoothLoop(P.x, 2);
    smoothLoop(P.y, 2);
    const refN = normals(P.x, P.y);
    const refGrid = buildGrid(P.x, P.y);

    // 2. where the field actually drove, measured across the reference line
    const bins = sampleOffsets(cars, P.x, P.y, refN.nx, refN.ny, refGrid);
    const { lo, hi } = measureEdges(bins);
    const centre = new Float64Array(n);
    this.half = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      centre[i] = (lo[i] + hi[i]) / 2;
      this.half[i] = Math.min(MAX_HALF, Math.max(MIN_HALF, (hi[i] - lo[i]) / 2 + MARGIN));
    }
    // only a light smoothing (±4 m): the apex and the exit edge stay where the cars put them
    smoothLoop(centre, 2);
    smoothLoop(this.half, 2);
    this.coverage = bins.filter((b) => b.length >= MIN_SAMPLES).length / n;

    this.cx = new Float64Array(n);
    this.cy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.cx[i] = P.x[i] + refN.nx[i] * centre[i];
      this.cy[i] = P.y[i] + refN.ny[i] * centre[i];
    }
    const N = normals(this.cx, this.cy);
    this.nx = N.nx;
    this.ny = N.ny;

    // 3. curvature → kerbs and gravel
    this.k = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 6 + n) % n, b = (i + 6) % n;
      const ha = Math.atan2(this.cy[(a + 1) % n] - this.cy[a], this.cx[(a + 1) % n] - this.cx[a]);
      const hb = Math.atan2(this.cy[(b + 1) % n] - this.cy[b], this.cx[(b + 1) % n] - this.cx[b]);
      this.k[i] = wrap(hb - ha) / (12 * STEP);
    }
    smoothLoop(this.k, 5);
    this.kerb = new Uint8Array(n);
    this.gravel = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = 1 / Math.max(1e-6, Math.abs(this.k[i]));
      if (r < 200) for (let o = -6; o <= 8; o++) this.kerb[(i + o + n) % n] = 1;
      if (r < 130) {
        const w = Math.min(16, 6 + 900 / r / 6); // slower corner → wider trap
        for (let o = -5; o <= 30; o++) {
          const m = (i + o + n) % n;
          if (w > this.gravel[m]) this.gravel[m] = w;
        }
      }
    }
    // taper the trap along the track so its width never steps between two points
    smoothLoop(this.gravel, 8);
    for (let i = 0; i < n; i++) if (this.gravel[i] < 2) this.gravel[i] = 0;
    // gravel sits on the outside of the corner it belongs to: remember that side per point
    this.gravelSide = new Int8Array(n);
    let side = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        if (Math.abs(this.k[i]) > 1 / 130) side = this.k[i] > 0 ? -1 : 1;
        if (this.gravel[i] > 0) this.gravelSide[i] = side;
      }
    }

    // centre-line spatial hash
    for (let i = 0; i < n; i++) addSegment(this.grid, this.cx[i], this.cy[i], this.cx[(i + 1) % n], this.cy[(i + 1) % n], i);

    // 4. pit lane, only where a car was seen in it
    const pose = newPose();
    this.pits = [];
    for (const car of cars) {
      for (const w of car.pitWindows) {
        let xs: number[] = [], ys: number[] = [];
        const flush = () => {
          if (xs.length >= 20) this.pits.push({ x: Float64Array.from(xs), y: Float64Array.from(ys) });
          xs = [];
          ys = [];
        };
        for (let t = w.from; t <= w.to; t += 0.1) {
          if (!car.traj.at(t, pose) || pose.extrapolated) {
            flush();
            continue;
          }
          const p = this.project(pose.x, pose.y);
          if (!p || p.dist > this.half[p.i] + 2.5) {
            xs.push(pose.x);
            ys.push(pose.y);
          } else flush();
        }
        flush();
      }
    }
    this.pits.forEach((pl, k) => {
      for (let i = 0; i < pl.x.length - 1; i++) addSegment(this.pitGrid, pl.x[i], pl.y[i], pl.x[i + 1], pl.y[i + 1], (k << 16) | i);
    });

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, this.cx[i]);
      maxX = Math.max(maxX, this.cx[i]);
      minY = Math.min(minY, this.cy[i]);
      maxY = Math.max(maxY, this.cy[i]);
    }
    this.bbox = { minX, minY, maxX, maxY };
  }

  readonly gravelSide: Int8Array;

  /** Nearest point of the centre line within ~48 m (null further away). */
  project(x: number, y: number): Projection | null {
    return project(this.cx, this.cy, this.nx, this.ny, this.grid, x, y);
  }

  /**
   * Nearest point among the segments within ±r of each candidate index, written into `out`
   * without allocating — the inner loop of tile rendering. Returns false when there are no candidates.
   */
  nearestAround(cands: number[], count: number, r: number, x: number, y: number, out: Projection): boolean {
    const { cx, cy, nx, ny, n } = this;
    let best = Infinity;
    for (let c = 0; c < count; c++)
      for (let o = -r; o <= r; o++) {
        const i = (((cands[c] + o) % n) + n) % n;
        const j = i + 1 === n ? 0 : i + 1;
        const dx = cx[j] - cx[i], dy = cy[j] - cy[i];
        const l2 = dx * dx + dy * dy || 1;
        let u = ((x - cx[i]) * dx + (y - cy[i]) * dy) / l2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const ox = x - (cx[i] + dx * u), oy = y - (cy[i] + dy * u);
        const d2 = ox * ox + oy * oy;
        if (d2 >= best) continue;
        best = d2;
        out.i = i;
        out.u = u;
        out.s = (i + u) * STEP;
        out.d = ox * (nx[i] + (nx[j] - nx[i]) * u) + oy * (ny[i] + (ny[j] - ny[i]) * u);
      }
    if (best === Infinity) return false;
    out.dist = Math.sqrt(best);
    return true;
  }

  /** Projection searched only near a previous segment — continuous tracking along a lap. */
  projectNear(x: number, y: number, hint: number): Projection | null {
    const best = scanRange(this.cx, this.cy, this.nx, this.ny, x, y, hint - 40, hint + 40);
    return best && best.dist < 30 ? best : this.project(x, y);
  }

  /** Distance to the nearest pit-lane segment within 48 m (Infinity when none). */
  pitDistance(x: number, y: number): number {
    if (this.pits.length === 0) return Infinity;
    let best = Infinity;
    const gx = Math.floor(x / GRID), gy = Math.floor(y / GRID);
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) {
        const list = this.pitGrid.get(key(gx + a, gy + b));
        if (!list) continue;
        for (const packed of list) {
          const pl = this.pits[packed >> 16];
          const i = packed & 0xffff;
          const d = segDist(pl.x[i], pl.y[i], pl.x[i + 1], pl.y[i + 1], x, y);
          if (d < best) best = d;
        }
      }
    return best;
  }

  /** Segment indices whose cells touch the box — for tile rendering. */
  segmentsIn(minX: number, minY: number, maxX: number, maxY: number): number[] {
    const out = new Set<number>();
    for (let gx = Math.floor(minX / GRID); gx <= Math.floor(maxX / GRID); gx++)
      for (let gy = Math.floor(minY / GRID); gy <= Math.floor(maxY / GRID); gy++) {
        const list = this.grid.get(key(gx, gy));
        if (list) for (const i of list) out.add(i);
      }
    return [...out];
  }

  pitSegmentsIn(minX: number, minY: number, maxX: number, maxY: number): number[] {
    const out = new Set<number>();
    for (let gx = Math.floor(minX / GRID); gx <= Math.floor(maxX / GRID); gx++)
      for (let gy = Math.floor(minY / GRID); gy <= Math.floor(maxY / GRID); gy++) {
        const list = this.pitGrid.get(key(gx, gy));
        if (list) for (const i of list) out.add(i);
      }
    return [...out];
  }
}

/* ------------------------------------------------------------------ helpers */

const key = (gx: number, gy: number) => (gx + 32768) * 65536 + (gy + 32768);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function addSegment(grid: Map<number, number[]>, ax: number, ay: number, bx: number, by: number, id: number) {
  const x0 = Math.floor(Math.min(ax, bx) / GRID), x1 = Math.floor(Math.max(ax, bx) / GRID);
  const y0 = Math.floor(Math.min(ay, by) / GRID), y1 = Math.floor(Math.max(ay, by) / GRID);
  for (let gx = x0; gx <= x1; gx++)
    for (let gy = y0; gy <= y1; gy++) {
      const k = key(gx, gy);
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      list.push(id);
    }
}

function buildGrid(x: Float64Array, y: Float64Array) {
  const grid = new Map<number, number[]>();
  const n = x.length;
  for (let i = 0; i < n; i++) addSegment(grid, x[i], y[i], x[(i + 1) % n], y[(i + 1) % n], i);
  return grid;
}

export function segDist(ax: number, ay: number, bx: number, by: number, px: number, py: number) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  const u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(ax + dx * u - px, ay + dy * u - py);
}

function projectOn(cx: Float64Array, cy: Float64Array, nx: Float64Array, ny: Float64Array, i: number, x: number, y: number): Projection {
  const n = cx.length;
  const j = (i + 1) % n;
  const dx = cx[j] - cx[i], dy = cy[j] - cy[i];
  const l2 = dx * dx + dy * dy || 1;
  const u = Math.max(0, Math.min(1, ((x - cx[i]) * dx + (y - cy[i]) * dy) / l2));
  const px = cx[i] + dx * u, py = cy[i] + dy * u;
  const ox = x - px, oy = y - py;
  const nxi = nx[i] + (nx[j] - nx[i]) * u, nyi = ny[i] + (ny[j] - ny[i]) * u;
  return { i, u, s: (i + u) * STEP, d: ox * nxi + oy * nyi, dist: Math.hypot(ox, oy) };
}

function project(cx: Float64Array, cy: Float64Array, nx: Float64Array, ny: Float64Array, grid: Map<number, number[]>, x: number, y: number) {
  const gx = Math.floor(x / GRID), gy = Math.floor(y / GRID);
  let best: Projection | null = null;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const list = grid.get(key(gx + a, gy + b));
      if (!list) continue;
      for (const i of list) {
        const p = projectOn(cx, cy, nx, ny, i, x, y);
        if (!best || p.dist < best.dist) best = p;
      }
    }
  return best;
}

function scanRange(cx: Float64Array, cy: Float64Array, nx: Float64Array, ny: Float64Array, x: number, y: number, from: number, to: number) {
  const n = cx.length;
  let best: Projection | null = null;
  for (let o = from; o <= to; o++) {
    const p = projectOn(cx, cy, nx, ny, ((o % n) + n) % n, x, y);
    if (!best || p.dist < best.dist) best = p;
  }
  return best;
}

/** Points of the trajectory every 40 ms over [from, to] (data gaps are bridged by straight chords). */
function denseLine(traj: Trajectory, from: number, to: number) {
  const pose = newPose();
  const xs: number[] = [], ys: number[] = [];
  for (let t = from; t <= to + 1; t += 0.04) {
    if (traj.at(t, pose) && !pose.extrapolated) {
      xs.push(pose.x);
      ys.push(pose.y);
    }
  }
  // close the loop where the lap really meets its start: the timing boundary and the 4 Hz samples
  // can leave the end a few metres short or past the start, which would put a kink on the straight
  let cut = xs.length - 1, best = Infinity;
  for (let j = Math.floor(xs.length * 0.9); j < xs.length; j++) {
    const d = Math.hypot(xs[j] - xs[0], ys[j] - ys[0]);
    if (d < best) {
      best = d;
      cut = j;
    }
  }
  return { x: xs.slice(0, cut), y: ys.slice(0, cut) };
}

/** Closed polyline resampled at a fixed arc-length step. */
function resampleLoop(line: { x: number[]; y: number[] }, step: number) {
  const xs = [...line.x, line.x[0]], ys = [...line.y, line.y[0]];
  const outX: number[] = [], outY: number[] = [];
  let carry = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const dx = xs[i + 1] - xs[i], dy = ys[i + 1] - ys[i];
    const len = Math.hypot(dx, dy);
    let d = carry;
    while (d < len) {
      outX.push(xs[i] + (dx * d) / len);
      outY.push(ys[i] + (dy * d) / len);
      d += step;
    }
    carry = d - len;
  }
  return { x: Float64Array.from(outX), y: Float64Array.from(outY) };
}

function smoothLoop(a: Float64Array, r: number) {
  const n = a.length;
  const src = a.slice();
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let o = -r; o <= r; o++) sum += src[(i + o + n) % n];
    a[i] = sum / (2 * r + 1);
  }
}

function normals(x: Float64Array, y: Float64Array) {
  const n = x.length;
  const nx = new Float64Array(n), ny = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const tx = x[b] - x[a], ty = y[b] - y[a];
    const l = Math.hypot(tx, ty) || 1;
    nx[i] = -ty / l;
    ny[i] = tx / l;
  }
  return { nx, ny };
}

/**
 * Lateral offsets of every car across the reference line, per 2 m point. Trajectories are sampled
 * every 25 ms (≈ 2 m at top speed) so each lap touches every point; the projection searches near
 * the previous one, so this stays linear in the number of samples.
 */
function sampleOffsets(cars: CarData[], px: Float64Array, py: Float64Array, nx: Float64Array, ny: Float64Array, grid: Map<number, number[]>) {
  const n = px.length;
  const bins: number[][] = Array.from({ length: n }, () => []);
  const pose = newPose();
  for (const car of cars) {
    const { traj } = car;
    let hint = -1;
    for (let t = traj.start; t <= traj.end; t += SAMPLE_DT) {
      if (!traj.at(t, pose) || pose.extrapolated || car.pitWindows.some((w) => t >= w.from && t <= w.to)) {
        hint = -1;
        continue;
      }
      let p = hint >= 0 ? scanRange(px, py, nx, ny, pose.x, pose.y, hint - 12, hint + 12) : null;
      if (!p || p.dist > 20) p = project(px, py, nx, ny, grid, pose.x, pose.y);
      if (!p || Math.abs(p.d) > 25) {
        hint = -1;
        continue;
      }
      hint = p.i;
      bins[p.i].push(p.d);
    }
  }
  return bins;
}

/**
 * Track edges (car-centre band) per point from the offsets within ±8 m: the cluster around the
 * reference line, cut at the first empty gap ≥ CLUSTER_GAP on each side, 1 % trimmed. Points with
 * too few samples take the edges of the nearest measured points on both sides.
 */
function measureEdges(bins: number[][]) {
  const n = bins.length;
  const lo = new Float64Array(n), hi = new Float64Array(n);
  const known = new Uint8Array(n);
  const buf: number[] = [];
  for (let i = 0; i < n; i++) {
    buf.length = 0;
    for (let o = -4; o <= 4; o++) for (const d of bins[(i + o + n) % n]) buf.push(d);
    if (buf.length < MIN_SAMPLES) continue;
    buf.sort((a, b) => a - b);
    // start at the value nearest the reference line and grow outwards while the band is continuous
    let c = 0;
    for (let k = 1; k < buf.length; k++) if (Math.abs(buf[k]) < Math.abs(buf[c])) c = k;
    let a = c, b = c;
    while (a > 0 && buf[a] - buf[a - 1] < CLUSTER_GAP) a--;
    while (b < buf.length - 1 && buf[b + 1] - buf[b] < CLUSTER_GAP) b++;
    const trim = Math.floor((b - a + 1) * 0.01);
    lo[i] = Math.min(0, buf[a + trim]);
    hi[i] = Math.max(0, buf[b - trim]);
    known[i] = 1;
  }
  const first = known.indexOf(1);
  if (first < 0) {
    // nothing measured: a symmetric band around the reference line (said so in the UI note)
    lo.fill(-(MIN_HALF + 1 - MARGIN));
    hi.fill(MIN_HALF + 1 - MARGIN);
    return { lo, hi };
  }
  // fill the gaps linearly between measured neighbours (around the loop)
  let prev = first;
  for (let step = 1; step <= n; step++) {
    const i = (first + step) % n;
    if (!known[i]) continue;
    const gap = (i - prev + n) % n || n;
    for (let k = 1; k < gap; k++) {
      const m = (prev + k) % n, u = k / gap;
      lo[m] = lo[prev] + (lo[i] - lo[prev]) * u;
      hi[m] = hi[prev] + (hi[i] - hi[prev]) * u;
    }
    prev = i;
  }
  return { lo, hi };
}
