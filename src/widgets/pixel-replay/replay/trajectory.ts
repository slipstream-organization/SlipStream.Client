import type { DriverSamples } from '../data/types';

/** A gap between two samples longer than this is "no data", not something to interpolate across. */
export const GAP_S = 1.2;
/** After the last sample (or into a gap) the car is extrapolated this long, then hidden. */
export const EXTRAPOLATE_S = 2;

export interface Pose {
  x: number;
  y: number;
  vx: number; // m/s
  vy: number;
  /** true while the car is extrapolated past its data */
  extrapolated: boolean;
}

/** Sub-points of the path spline per measured sample. */
const SUB = 16;
/**
 * Width (σ) of the time smoothing of distance travelled, seconds. Tuned against OpenF1 car_data
 * (the real speedometer) on a 2026 pole lap: σ = 1 s gives 9 km/h RMS speed error and ≤ 3 g
 * frame-to-frame changes (0.35 s: 22 km/h; plain interpolation: speed swinging 1–266 m/s).
 */
const SIGMA_T = 1.0;

/**
 * One driver's real trajectory, sampled at ≈ 4 Hz, played back continuously.
 *
 * Where the car went and when it got there are smoothed separately, because the two carry
 * different noise:
 *  - path: the measured points, lightly averaged with their neighbours (1-4-1, < 0.3 m off the
 *    data in the slowest corners), joined by a centripetal Catmull-Rom spline. Nothing is snapped
 *    to the track: the path goes where the data goes.
 *  - timing: OpenF1 timestamps jitter by tens of milliseconds and positions sometimes repeat, so
 *    interpolating point to point makes a car surge and stall (at 80 m/s, 50 ms is 4 m). Distance
 *    along the path is therefore fitted against time with a local quadratic (σ = 1 s — exact
 *    for constant acceleration, so braking is not blurred) and played back through a monotone
 *    cubic: speed is continuous and the car never steps backwards.
 * The heading is the tangent of the path, so the car always points along its own line.
 * Times are seconds relative to the replay's base time.
 */
export class Trajectory {
  /** measured samples (de-duplicated), trajectory time */
  readonly t: Float64Array;
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** dense path spline and its arc length */
  private readonly px: Float64Array;
  private readonly py: Float64Array;
  private readonly pl: Float64Array;
  /** smoothed distance along the path at each sample, and its slope (speed) */
  private readonly s: Float64Array;
  private readonly m: Float64Array;
  private hint = 0;
  private pathHint = 0;

  constructor(raw: DriverSamples, baseMs: number) {
    // drop repeated positions — the feed sometimes re-sends the last fix with a new timestamp
    const keep: number[] = [];
    for (let i = 0; i < raw.t.length; i++) {
      const j = keep[keep.length - 1];
      if (j !== undefined && (raw.t[i] <= raw.t[j] || (raw.x[i] === raw.x[j] && raw.y[i] === raw.y[j]))) continue;
      keep.push(i);
    }
    const n = keep.length;
    this.t = new Float64Array(n);
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    keep.forEach((k, i) => {
      this.t[i] = (raw.t[k] - baseMs) / 1000;
      this.x[i] = raw.x[k];
      this.y[i] = raw.y[k];
    });

    // path: 1-4-1 average within a run of samples (not across data gaps)
    const qx = new Float64Array(n), qy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = i > 0 && this.t[i] - this.t[i - 1] <= GAP_S;
      const b = i < n - 1 && this.t[i + 1] - this.t[i] <= GAP_S;
      if (a && b) {
        qx[i] = (this.x[i - 1] + 4 * this.x[i] + this.x[i + 1]) / 6;
        qy[i] = (this.y[i - 1] + 4 * this.y[i] + this.y[i + 1]) / 6;
      } else {
        qx[i] = this.x[i];
        qy[i] = this.y[i];
      }
    }
    const D = Math.max(1, (n - 1) * SUB + 1);
    this.px = new Float64Array(D);
    this.py = new Float64Array(D);
    this.pl = new Float64Array(D);
    const sAt = new Float64Array(n);
    for (let i = 0; i < n - 1; i++) {
      const i0 = i > 0 ? i - 1 : i, i3 = i < n - 2 ? i + 2 : i + 1;
      for (let k = 0; k < SUB; k++) {
        const o = i * SUB + k;
        centripetal(qx[i0], qy[i0], qx[i], qy[i], qx[i + 1], qy[i + 1], qx[i3], qy[i3], k / SUB, this.px, this.py, o);
        if (o > 0) this.pl[o] = this.pl[o - 1] + Math.hypot(this.px[o] - this.px[o - 1], this.py[o] - this.py[o - 1]);
      }
      sAt[i] = this.pl[i * SUB];
    }
    if (n > 0) {
      const o = D - 1;
      this.px[o] = qx[n - 1];
      this.py[o] = qy[n - 1];
      if (o > 0) this.pl[o] = this.pl[o - 1] + Math.hypot(this.px[o] - this.px[o - 1], this.py[o] - this.py[o - 1]);
      sAt[n - 1] = this.pl[o];
    }

    // timing: local quadratic fit of distance against time, then monotone
    this.s = new Float64Array(n);
    for (let i = 0; i < n; i++) this.s[i] = localQuadratic(this.t, sAt, i);
    for (let i = 1; i < n; i++) {
      if (this.t[i] - this.t[i - 1] > GAP_S) {
        // a gap: distance jumps by what the path says, the fit restarts
        this.s[i] = Math.max(this.s[i], this.s[i - 1]);
        continue;
      }
      if (this.s[i] < this.s[i - 1]) this.s[i] = this.s[i - 1];
    }
    this.m = monotoneSlopes(this.t, this.s);
  }

  get length() {
    return this.t.length;
  }
  get start() {
    return this.t[0] ?? 0;
  }
  get end() {
    return this.t[this.t.length - 1] ?? 0;
  }

  /** Index i with t[i] ≤ time < t[i+1] (−1 before the data). Walks from the last hint, so playback is O(1). */
  private seek(time: number) {
    const t = this.t;
    let i = this.hint;
    if (i >= t.length - 1 || t[i] > time || t[i + 1] <= time) {
      if (Math.abs(i < t.length ? t[i] - time : Infinity) < 2) {
        while (i > 0 && t[i] > time) i--;
        while (i < t.length - 2 && t[i + 1] <= time) i++;
      } else {
        let lo = 0, hi = t.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (t[mid] <= time) lo = mid;
          else hi = mid;
        }
        i = lo;
      }
    }
    this.hint = i;
    return time < t[0] ? -1 : i;
  }

  /** Point on the dense path at arc length s, with the unit tangent there. */
  private pointAt(s: number, out: { x: number; y: number; tx: number; ty: number }) {
    const { pl, px, py } = this;
    const D = pl.length;
    let j = Math.min(this.pathHint, D - 2);
    if (j < 0) j = 0;
    while (j > 0 && pl[j] > s) j--;
    while (j < D - 2 && pl[j + 1] < s) j++;
    this.pathHint = j;
    const seg = pl[j + 1] - pl[j];
    const u = seg > 1e-9 ? Math.min(1, Math.max(0, (s - pl[j]) / seg)) : 0;
    out.x = px[j] + (px[j + 1] - px[j]) * u;
    out.y = py[j] + (py[j + 1] - py[j]) * u;
    // tangent as the chord over ±2 m of path — the heading follows the line, not the sub-metre wiggle
    const a = this.lerp(s - 2, j, this.ta), b = this.lerp(s + 2, j, this.tb);
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    out.tx = len > 1e-6 ? dx / len : 0;
    out.ty = len > 1e-6 ? dy / len : 0;
  }

  private readonly ta = { x: 0, y: 0 };
  private readonly tb = { x: 0, y: 0 };

  /** Point at arc length s (clamped to the path), searching from index `from`. */
  private lerp(s: number, from: number, out: { x: number; y: number }) {
    const { pl, px, py } = this;
    const last = pl.length - 1;
    let j = Math.min(from, Math.max(0, last - 1));
    while (j > 0 && pl[j] > s) j--;
    while (j < last - 1 && pl[j + 1] < s) j++;
    const seg = pl[j + 1] - pl[j];
    const u = last > 0 && seg > 1e-9 ? Math.min(1, Math.max(0, (s - pl[j]) / seg)) : 0;
    out.x = px[j] + ((px[j + 1] ?? px[j]) - px[j]) * u;
    out.y = py[j] + ((py[j + 1] ?? py[j]) - py[j]) * u;
    return out;
  }

  private readonly tmp = { x: 0, y: 0, tx: 0, ty: 0 };

  /** Pose at `time`; false when there is no data close enough (the car is then hidden). */
  at(time: number, out: Pose): boolean {
    const n = this.t.length;
    if (n < 2 || time < this.t[0]) return false;
    if (time >= this.t[n - 1]) return this.extrapolate(n - 1, time, out);
    const i = this.seek(time);
    if (i < 0) return false;
    const t0 = this.t[i], t1 = this.t[i + 1];
    const h = t1 - t0;
    if (h > GAP_S) return this.extrapolate(i, time, out);

    const u = (time - t0) / h;
    const u2 = u * u, u3 = u2 * u;
    const { s, m } = this;
    const dist = (2 * u3 - 3 * u2 + 1) * s[i] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * s[i + 1] + (u3 - u2) * h * m[i + 1];
    const speed = ((6 * u2 - 6 * u) / h) * s[i] + (3 * u2 - 4 * u + 1) * m[i] + ((-6 * u2 + 6 * u) / h) * s[i + 1] + (3 * u2 - 2 * u) * m[i + 1];
    const p = this.tmp;
    this.pointAt(dist, p);
    out.x = p.x;
    out.y = p.y;
    out.vx = p.tx * Math.max(0, speed);
    out.vy = p.ty * Math.max(0, speed);
    out.extrapolated = false;
    return true;
  }

  private extrapolate(i: number, time: number, out: Pose) {
    const dt = time - this.t[i];
    if (dt > EXTRAPOLATE_S) return false;
    const p = this.tmp;
    this.pointAt(this.s[i], p);
    out.vx = p.tx * this.m[i];
    out.vy = p.ty * this.m[i];
    out.x = p.x + out.vx * dt;
    out.y = p.y + out.vy * dt;
    out.extrapolated = dt > 0.05;
    return true;
  }

  /** Heading along the path at `time` (radians). NaN while the car is (almost) standing. */
  heading(time: number, a: Pose): number {
    if (!this.at(time, a)) return NaN;
    if (a.vx * a.vx + a.vy * a.vy < 1) return NaN;
    return Math.atan2(a.vy, a.vx);
  }
}

export const newPose = (): Pose => ({ x: 0, y: 0, vx: 0, vy: 0, extrapolated: false });

/** Centripetal Catmull-Rom (α = 0.5) between p1 and p2 — no loops or overshoot on uneven spacing. */
function centripetal(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, u: number, ox: Float64Array, oy: Float64Array, o: number) {
  const d01 = Math.max(1e-4, Math.sqrt(Math.hypot(x1 - x0, y1 - y0)));
  const d12 = Math.max(1e-4, Math.sqrt(Math.hypot(x2 - x1, y2 - y1)));
  const d23 = Math.max(1e-4, Math.sqrt(Math.hypot(x3 - x2, y3 - y2)));
  // tangents at p1 and p2 (Barry–Goldman, scaled to the p1→p2 parameter span)
  const m1x = d12 * ((x1 - x0) / d01 - (x2 - x0) / (d01 + d12) + (x2 - x1) / d12);
  const m1y = d12 * ((y1 - y0) / d01 - (y2 - y0) / (d01 + d12) + (y2 - y1) / d12);
  const m2x = d12 * ((x2 - x1) / d12 - (x3 - x1) / (d12 + d23) + (x3 - x2) / d23);
  const m2y = d12 * ((y2 - y1) / d12 - (y3 - y1) / (d12 + d23) + (y3 - y2) / d23);
  const u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
  ox[o] = h00 * x1 + h10 * m1x + h01 * x2 + h11 * m2x;
  oy[o] = h00 * y1 + h10 * m1y + h01 * y2 + h11 * m2y;
}

/** Gaussian-weighted quadratic fit of s against t around sample i, evaluated at t[i]; stays inside one run of data. */
function localQuadratic(t: Float64Array, s: Float64Array, i: number) {
  const n = t.length;
  let a = i, b = i;
  while (a > 0 && t[i] - t[a - 1] < 3 * SIGMA_T && t[a] - t[a - 1] <= GAP_S) a--;
  while (b < n - 1 && t[b + 1] - t[i] < 3 * SIGMA_T && t[b + 1] - t[b] <= GAP_S) b++;
  if (b - a < 2) return s[i];
  // normal equations for s − s[i] ≈ c0 + c1·d + c2·d², d = t − t[i] (centred: well conditioned)
  let S0 = 0, S1 = 0, S2 = 0, S3 = 0, S4 = 0, Y0 = 0, Y1 = 0, Y2 = 0;
  for (let j = a; j <= b; j++) {
    const d = t[j] - t[i];
    const w = Math.exp((-d * d) / (2 * SIGMA_T * SIGMA_T));
    const d2 = d * d;
    const ys = s[j] - s[i];
    S0 += w;
    S1 += w * d;
    S2 += w * d2;
    S3 += w * d2 * d;
    S4 += w * d2 * d2;
    Y0 += w * ys;
    Y1 += w * ys * d;
    Y2 += w * ys * d2;
  }
  // at the edge of a run a one-sided quadratic swings — use a straight line there
  if (i - a < 2 || b - i < 2) {
    const det = S0 * S2 - S1 * S1;
    return Math.abs(det) < 1e-12 ? s[i] : s[i] + (Y0 * S2 - S1 * Y1) / det;
  }
  // Cramer's rule for c0
  const det = S0 * (S2 * S4 - S3 * S3) - S1 * (S1 * S4 - S3 * S2) + S2 * (S1 * S3 - S2 * S2);
  if (Math.abs(det) < 1e-12) return s[i];
  return s[i] + (Y0 * (S2 * S4 - S3 * S3) - S1 * (Y1 * S4 - S3 * Y2) + S2 * (Y1 * S3 - S2 * Y2)) / det;
}

/** Fritsch–Carlson slopes: the cubic through (t, s) stays monotone, so the car never reverses. */
function monotoneSlopes(t: Float64Array, s: Float64Array) {
  const n = t.length;
  const m = new Float64Array(n);
  if (n < 2) return m;
  const d = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) d[i] = (s[i + 1] - s[i]) / Math.max(1e-6, t[i + 1] - t[i]);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (t[i] - t[i - 1] > GAP_S) m[i] = d[i];
    else if (t[i + 1] - t[i] > GAP_S) m[i] = d[i - 1];
    else if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else {
      // weighted harmonic mean (Fritsch–Butland) — no overshoot between samples
      const h0 = t[i] - t[i - 1], h1 = t[i + 1] - t[i];
      const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return m;
}
