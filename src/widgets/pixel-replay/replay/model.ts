import type { Compound, DriverInfo, DriverSamples, LapInfo, PitStop, RaceControlEvent, Stint } from '../data/types';
import { TrackGeometry } from './geometry';
import { Trajectory, newPose, type Pose } from './trajectory';

/**
 * Playback model. One clock drives every car.
 *
 *  - 'session': clock = session time. Every car is played at the same real moment, so order,
 *    gaps and overtakes are exactly what happened on track during the chosen lap(s).
 *  - 'lap': each car's own lap is aligned to its start line crossing (clock = time into the lap).
 *    Used to compare laps driven at different moments (e.g. each driver's fastest lap).
 *
 * The clock runs in seconds from 0 to `duration`.
 */
export type ClockMode = 'session' | 'lap';

export interface ReplayCar {
  driver: DriverInfo;
  traj: Trajectory;
  /** added to the clock to get this car's trajectory time */
  offset: number;
  /** lap numbers and their start times (trajectory time, s) for this car */
  laps: { lap: number; start: number }[];
  stints: Stint[];
  pitWindows: { from: number; to: number; lap: number }[];
  /** progress samples for ordering and gaps, in clock time */
  progT: Float64Array;
  progP: Float64Array;
}

export interface CarFrame {
  car: ReplayCar;
  visible: boolean;
  pose: Pose;
  heading: number; // radians, NaN = keep previous
  speed: number; // m/s
  accel: number; // m/s², along the path (negative = braking)
  progress: number;
  lap: number;
  inPit: boolean;
  compound: Compound;
}

export interface StandingRow {
  car: ReplayCar;
  position: number;
  /** seconds behind the leader at the same point of the track; 0 for the leader, null without data */
  gap: number | null;
  lap: number;
  inPit: boolean;
  visible: boolean;
  compound: Compound;
}

export interface FlagState {
  track: 'GREEN' | 'YELLOW' | 'RED' | 'CHEQUERED' | 'SC' | 'VSC' | null;
  sectors: { sector: number; flag: string }[];
  message: string | null;
}

export interface ReplayInput {
  mode: ClockMode;
  drivers: DriverInfo[];
  samples: Map<number, DriverSamples>;
  laps: LapInfo[];
  stints: Stint[];
  pits: PitStop[];
  raceControl: RaceControlEvent[];
  /** lap shown per driver (session mode: the same number for everyone) */
  lapOf: Map<number, number>;
  /** session mode: how many consecutive laps from the chosen one */
  lapCount: number;
  /**
   * Other cars on track at the same time — not played, only used to measure the circuit (where cars
   * actually drove gives the asphalt width) and to find the pit lane.
   */
  context?: Map<number, DriverSamples>;
  /** context also holds the played cars' samples (their other laps) — use them as they are */
  contextIncludesOwn?: boolean;
}

export class ReplayModel {
  readonly mode: ClockMode;
  readonly base: number; // epoch ms of clock 0 (session mode) / of the earliest lap start
  readonly duration: number;
  readonly cars: ReplayCar[];
  readonly geometry: TrackGeometry;
  readonly refCar: ReplayCar;
  private readonly events: RaceControlEvent[];
  private readonly scratchA = newPose();
  private readonly scratchC = newPose();

  constructor(input: ReplayInput) {
    this.mode = input.mode;
    const lapIndex = indexLaps(input.laps);

    // lap windows per driver (epoch ms)
    const windows: { d: DriverInfo; from: number; to: number; dur: number }[] = [];
    for (const d of input.drivers) {
      const first = input.lapOf.get(d.number);
      if (first === undefined) continue;
      const span = lapSpan(lapIndex, d.number, first, input.mode === 'session' ? input.lapCount : 1);
      if (span && input.samples.has(d.number)) windows.push({ d, ...span });
    }
    if (windows.length === 0) throw new EmptyReplayError('Для вибраних пілотів і кола немає позиційних даних.');

    const base = Math.min(...windows.map((w) => w.from));
    this.base = base;
    this.duration = input.mode === 'session' ? (Math.max(...windows.map((w) => w.to)) - base) / 1000 : Math.max(...windows.map((w) => w.to - w.from)) / 1000;

    this.cars = windows.map((w) => {
      const traj = new Trajectory(input.samples.get(w.d.number)!, base);
      const laps = (lapIndex.get(w.d.number) ?? []).filter((l) => l.start !== null).map((l) => ({ lap: l.lap, start: (l.start! - base) / 1000 }));
      const pitWindows = input.pits
        .filter((p) => p.driver === w.d.number)
        .map((p) => {
          const lane = p.laneDuration ?? 25;
          return { from: (p.t - base) / 1000 - lane, to: (p.t - base) / 1000 + lane, lap: p.lap };
        });
      return {
        driver: w.d,
        traj,
        offset: input.mode === 'lap' ? (w.from - base) / 1000 : 0,
        laps,
        stints: input.stints.filter((s) => s.driver === w.d.number),
        pitWindows,
        progT: new Float64Array(0),
        progP: new Float64Array(0),
      } satisfies ReplayCar;
    });

    // reference lap for the circuit: the fastest complete lap among the loaded ones
    const ranked = windows
      .map((w, k) => ({ w, car: this.cars[k] }))
      .filter(({ w, car }) => car.traj.start <= (w.from - base) / 1000 + 1 && car.traj.end >= (w.from + w.dur * 1000 - base) / 1000 - 1)
      .sort((a, b) => a.w.dur - b.w.dur);
    const ref = ranked[0] ?? { w: windows[0], car: this.cars[0] };
    this.refCar = ref.car;
    const refFrom = (ref.w.from - base) / 1000;
    const pitWindowsOf = (driver: number) =>
      input.pits
        .filter((p) => p.driver === driver)
        .map((p) => ({ from: (p.t - base) / 1000 - (p.laneDuration ?? 25), to: (p.t - base) / 1000 + (p.laneDuration ?? 25) }));
    const context = [...(input.context ?? new Map<number, DriverSamples>())]
      .filter(([num]) => input.contextIncludesOwn || !this.cars.some((c) => c.driver.number === num))
      .map(([num, smp]) => ({ traj: new Trajectory(smp, base), pitWindows: pitWindowsOf(num) }));
    this.geometry = new TrackGeometry(ref.car.traj, refFrom, refFrom + ref.w.dur, [...(input.contextIncludesOwn ? [] : this.cars.map((c) => ({ traj: c.traj, pitWindows: c.pitWindows }))), ...context]);

    for (const car of this.cars) computeProgress(car, this.geometry, this.mode);
    this.events = input.raceControl;
  }

  /** Fill one car's frame at clock time t. */
  frame(car: ReplayCar, t: number, out: CarFrame) {
    const tt = t + car.offset;
    out.car = car;
    out.visible = car.traj.at(tt, out.pose);
    if (!out.visible) return out;
    out.heading = car.traj.heading(tt, this.scratchA);
    out.speed = Math.hypot(out.pose.vx, out.pose.vy);
    out.accel = car.traj.at(tt - 0.25, this.scratchC) ? (out.speed - Math.hypot(this.scratchC.vx, this.scratchC.vy)) / 0.25 : 0;
    out.progress = valueAt(car.progT, car.progP, t);
    out.lap = lapAt(car, tt);
    out.inPit = car.pitWindows.some((w) => tt >= w.from && tt <= w.to) && this.offTrack(out.pose.x, out.pose.y);
    out.compound = compoundAt(car, out.lap);
    return out;
  }

  private offTrack(x: number, y: number) {
    const p = this.geometry.project(x, y);
    return !p || p.dist > this.geometry.half[p.i] + 1.5;
  }

  /** Order and gaps at clock t (gaps: time the leader needed to cover the same distance). */
  standings(t: number, frames: CarFrame[]): StandingRow[] {
    const rows = frames.map((f) => ({ f, p: f.visible ? f.progress : valueAt(f.car.progT, f.car.progP, t) }));
    rows.sort((a, b) => b.p - a.p);
    const leader = rows[0]?.f.car;
    return rows.map(({ f, p }, i) => {
      let gap: number | null = 0;
      if (i > 0 && leader) {
        const tl = timeAtProgress(leader.progT, leader.progP, p);
        gap = tl === null || !Number.isFinite(p) ? null : Math.max(0, t - tl);
      }
      return { car: f.car, position: i + 1, gap, lap: f.lap, inPit: f.inPit, visible: f.visible, compound: f.compound };
    });
  }

  /** Flags in force at clock t (session clock only — lap-aligned replays have no single moment). */
  flags(t: number): FlagState {
    const state: FlagState = { track: null, sectors: [], message: null };
    if (this.mode !== 'session') return state;
    const now = this.base + t * 1000;
    const sectors = new Map<number, string>();
    for (const e of this.events) {
      if (e.t > now) break;
      if (e.category === 'SafetyCar') {
        const m = e.message.toUpperCase();
        if (m.includes('DEPLOYED')) state.track = m.includes('VIRTUAL') ? 'VSC' : 'SC';
        else if (m.includes('ENDING') || m.includes('IN THIS LAP')) state.message = e.message;
      } else if (e.category === 'Flag') {
        const flag = e.flag ?? '';
        if (e.scope === 'Sector' && e.sector) {
          if (flag === 'CLEAR' || flag === 'GREEN') sectors.delete(e.sector);
          else sectors.set(e.sector, flag);
        } else if (e.scope === 'Track') {
          if (flag === 'GREEN' || flag === 'CLEAR') {
            state.track = 'GREEN';
            sectors.clear();
          } else if (flag === 'RED') state.track = 'RED';
          else if (flag === 'CHEQUERED') state.track = 'CHEQUERED';
          else if (flag.includes('YELLOW')) state.track = 'YELLOW';
        }
      }
      if (now - e.t < 8000 && e.category !== 'Other') state.message = e.message;
    }
    state.sectors = [...sectors].map(([sector, flag]) => ({ sector, flag }));
    return state;
  }

  newFrame(car: ReplayCar): CarFrame {
    return { car, visible: false, pose: newPose(), heading: NaN, speed: 0, accel: 0, progress: 0, lap: 0, inPit: false, compound: 'UNKNOWN' };
  }
}

export class EmptyReplayError extends Error {}

/* ------------------------------------------------------------------ helpers */

function indexLaps(laps: LapInfo[]) {
  const by = new Map<number, LapInfo[]>();
  for (const l of laps) {
    let list = by.get(l.driver);
    if (!list) by.set(l.driver, (list = []));
    list.push(l);
  }
  for (const list of by.values()) list.sort((a, b) => a.lap - b.lap);
  return by;
}

/** Epoch window of `count` laps from `first`, using line crossings from timing data. */
function lapSpan(index: Map<number, LapInfo[]>, driver: number, first: number, count: number) {
  const list = index.get(driver);
  if (!list) return null;
  const a = list.find((l) => l.lap === first);
  if (!a?.start) return null;
  const lastLap = list.find((l) => l.lap === first + count - 1) ?? a;
  const next = list.find((l) => l.lap === lastLap.lap + 1);
  const to = next?.start ?? (lastLap.start && lastLap.duration ? lastLap.start + lastLap.duration * 1000 : null);
  if (!to || to <= a.start) return null;
  return { from: a.start, to, dur: ((a.duration ?? (to - a.start) / 1000 / count) as number) };
}

function lapAt(car: ReplayCar, tt: number) {
  let lap = car.laps[0]?.lap ?? 0;
  for (const l of car.laps) {
    if (l.start <= tt) lap = l.lap;
    else break;
  }
  return lap;
}

function compoundAt(car: ReplayCar, lap: number): Compound {
  return car.stints.find((s) => lap >= s.lapStart && lap <= s.lapEnd)?.compound ?? 'UNKNOWN';
}

/**
 * Progress = lap number + fraction of the lap (distance along the centre line / length), sampled
 * every 0.2 s of the car's data. Near the line the projection is reconciled with the lap boundary
 * from timing, and the curve is kept monotonic so measurement noise cannot reorder cars.
 */
function computeProgress(car: ReplayCar, g: TrackGeometry, mode: ClockMode) {
  const pose = newPose();
  const ts: number[] = [], ps: number[] = [];
  let hint = 0;
  let best = -Infinity;
  const lapStartOf = (lap: number) => car.laps.find((l) => l.lap === lap)?.start;
  const firstLap = car.laps.find((l) => l.start >= car.offset - 0.5)?.lap ?? car.laps[0]?.lap ?? 0;
  for (let tt = car.traj.start; tt <= car.traj.end; tt += 0.2) {
    if (!car.traj.at(tt, pose)) continue;
    const p = g.projectNear(pose.x, pose.y, hint);
    if (!p) continue;
    hint = p.i;
    const lap = lapAt(car, tt);
    let frac = p.s / g.length;
    const start = lapStartOf(lap);
    const next = lapStartOf(lap + 1);
    if (start !== undefined && tt - start < 15 && frac > 0.7) frac -= 1; // just crossed the line
    if (next !== undefined && next - tt < 15 && frac < 0.3) frac += 1; // about to cross it
    let prog = (mode === 'lap' ? lap - firstLap : lap) + frac;
    if (prog < best) prog = best;
    best = prog;
    ts.push(tt - car.offset);
    ps.push(prog);
  }
  car.progT = Float64Array.from(ts);
  car.progP = Float64Array.from(ps);
}

function valueAt(t: Float64Array, v: Float64Array, x: number) {
  const n = t.length;
  if (n === 0) return -Infinity;
  if (x <= t[0]) return v[0];
  if (x >= t[n - 1]) return v[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= x) lo = mid;
    else hi = mid;
  }
  const u = (x - t[lo]) / (t[hi] - t[lo] || 1);
  return v[lo] + (v[hi] - v[lo]) * u;
}

/** Clock time at which a (monotonic) progress curve reached p; null outside the data. */
function timeAtProgress(t: Float64Array, v: Float64Array, p: number) {
  const n = v.length;
  if (n === 0 || p < v[0] || p > v[n - 1]) return null;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (v[mid] <= p) lo = mid;
    else hi = mid;
  }
  const u = (p - v[lo]) / (v[hi] - v[lo] || 1);
  return t[lo] + (t[hi] - t[lo]) * u;
}
