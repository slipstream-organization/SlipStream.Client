/**
 * TrajectoryProvider over the public OpenF1 API (https://api.openf1.org/v1) — temporary, until our
 * Data service serves the same shapes. Everything OpenF1-specific lives in this file:
 *
 *  - units: OpenF1 x / y / z are in 1/10 m (checked: one Las Vegas lap sums to ≈ 62 000 units for
 *    6.2 km). They are converted to metres here, and y is flipped so +y points down the screen.
 *  - CORS: the API answers with `access-control-allow-origin: *`, so the browser calls it directly.
 *  - "no data" is a 404 with `{"detail":"No results found."}` — mapped to an empty list.
 *  - several values of one filter (`driver_number=1&driver_number=4`) are NOT supported — the API
 *    returns only one driver — so positions are fetched either per driver or for the whole field.
 *  - rate limits: requests go one at a time with a minimum gap; 429 and 5xx are retried with
 *    back-off (Retry-After when sent).
 */
import { cached } from './cache';
import type {
  Compound,
  DriverInfo,
  DriverSamples,
  LapInfo,
  LoadProgress,
  LocationWindow,
  MeetingInfo,
  PitStop,
  RaceControlEvent,
  SessionInfo,
  SessionKind,
  Stint,
  TrajectoryProvider,
} from './types';

const BASE = 'https://api.openf1.org/v1';
const MIN_GAP_MS = 400; // ≤ 2.5 requests a second
const MAX_ATTEMPTS = 6;
/** Position chunks are aligned to the session clock, so neighbouring laps reuse each other's chunks. */
const FIELD_CHUNK_MS = 60_000; // whole field: ≈ 22 × 240 samples ≈ 0.6 MB a chunk
const DRIVER_CHUNK_MS = 120_000; // one driver: ≈ 500 samples a chunk
/** Up to this many drivers are fetched one by one; more and a whole-field request is cheaper. */
const PER_DRIVER_LIMIT = 3;

const HOUR = 3_600_000;

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/* ------------------------------------------------------------------ request queue */

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const id = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(id);
        reject(signal.reason);
      },
      { once: true },
    );
  });

let chain: Promise<unknown> = Promise.resolve();
let lastRequest = 0;

/** Serialises every request of the page through one queue with a minimum gap and retries. */
function request<T>(url: string, signal?: AbortSignal): Promise<T> {
  const run = async (): Promise<T> => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      signal?.throwIfAborted();
      const wait = MIN_GAP_MS - (Date.now() - lastRequest);
      if (wait > 0) await sleep(wait, signal);
      lastRequest = Date.now();
      const res = await fetch(url, { signal });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 404) {
        // OpenF1: an empty result is a 404 with a "No results found." body
        const body = await res.json().catch(() => null);
        if (body && typeof body === 'object' && /no results/i.test(String((body as { detail?: string }).detail))) return [] as T;
        throw new HttpError(404, 'OpenF1: ресурс не знайдено');
      }
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt, signal);
        continue;
      }
      throw new HttpError(res.status, `OpenF1 відповів ${res.status}`);
    }
    throw new HttpError(429, 'OpenF1 обмежує частоту запитів — спробуйте трохи пізніше');
  };
  const p = chain.then(run, run);
  chain = p.catch(() => undefined);
  return p;
}

function url(endpoint: string, params: Record<string, string | number>) {
  // OpenF1 comparison filters are part of the key (`date>=…`) — encode the operator, not split it
  const qs = Object.entries(params).map(([k, v]) => {
    const m = /^(.*?)([<>]=?)$/.exec(k);
    return m ? `${m[1]}${encodeURIComponent(m[2])}${encodeURIComponent(String(v))}` : `${k}=${encodeURIComponent(String(v))}`;
  });
  return `${BASE}/${endpoint}?${qs.join('&')}`;
}

/* ------------------------------------------------------------------ raw shapes */

interface RawMeeting { meeting_key: number; meeting_name: string; circuit_short_name: string; country_name: string; year: number; date_start: string }
interface RawSession { session_key: number; meeting_key: number; session_name: string; session_type: string; date_start: string; date_end: string }
interface RawDriver { driver_number: number; name_acronym: string; full_name: string | null; first_name: string | null; last_name: string | null; team_name: string | null; team_colour: string | null }
interface RawLap { driver_number: number; lap_number: number; date_start: string | null; lap_duration: number | null; is_pit_out_lap: boolean | null }
interface RawStint { driver_number: number; lap_start: number | null; lap_end: number | null; compound: string | null }
interface RawPit { driver_number: number; lap_number: number; date: string; lane_duration?: number | null; pit_duration?: number | null }
interface RawRaceControl { date: string; category: string; flag: string | null; scope: string | null; sector: number | null; message: string }
interface RawLocation { date: string; driver_number: number; x: number; y: number }

const ms = (iso: string) => Date.parse(iso);

function sessionKind(type: string, name: string): SessionKind {
  if (name === 'Sprint Qualifying' || name === 'Sprint Shootout') return 'Sprint Qualifying';
  if (name === 'Sprint') return 'Sprint';
  if (type === 'Race') return 'Race';
  if (type === 'Qualifying') return 'Qualifying';
  return 'Practice';
}

const COMPOUNDS: Compound[] = ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'];

/* ------------------------------------------------------------------ provider */

type Chunk = Record<number, DriverSamples>;

export class OpenF1Provider implements TrajectoryProvider {
  /** session end times seen so far — finished sessions are cached forever, live ones briefly */
  private sessionEnd = new Map<number, number>();

  private ttlFor(sessionKey: number) {
    const end = this.sessionEnd.get(sessionKey);
    if (end === undefined) return 10 * 60_000;
    return Date.now() > end + 3 * HOUR ? Infinity : 60_000;
  }

  private get<T>(endpoint: string, params: Record<string, string | number>, ttl: number, signal?: AbortSignal) {
    const u = url(endpoint, params);
    return cached<T>(`openf1:${u}`, () => ttl, (sig) => request<T>(u, sig), signal);
  }

  async meetings(year: number, signal?: AbortSignal): Promise<MeetingInfo[]> {
    const raw = await this.get<RawMeeting[]>('meetings', { year }, 6 * HOUR, signal);
    return raw
      .map((m) => ({ key: m.meeting_key, name: m.meeting_name, circuit: m.circuit_short_name, country: m.country_name, year: m.year, dateStart: ms(m.date_start) }))
      .sort((a, b) => a.dateStart - b.dateStart);
  }

  async sessions(meetingKey: number, signal?: AbortSignal): Promise<SessionInfo[]> {
    const raw = await this.get<RawSession[]>('sessions', { meeting_key: meetingKey }, HOUR, signal);
    return raw
      .map((s) => {
        const info: SessionInfo = { key: s.session_key, meetingKey: s.meeting_key, name: s.session_name, kind: sessionKind(s.session_type, s.session_name), dateStart: ms(s.date_start), dateEnd: ms(s.date_end) };
        this.sessionEnd.set(info.key, info.dateEnd);
        return info;
      })
      .sort((a, b) => a.dateStart - b.dateStart);
  }

  async drivers(sessionKey: number, signal?: AbortSignal): Promise<DriverInfo[]> {
    const raw = await this.get<RawDriver[]>('drivers', { session_key: sessionKey }, this.ttlFor(sessionKey), signal);
    const seen = new Set<number>();
    return raw
      .filter((d) => !seen.has(d.driver_number) && seen.add(d.driver_number))
      .map((d) => ({
        number: d.driver_number,
        code: d.name_acronym || String(d.driver_number),
        name: d.first_name && d.last_name ? `${d.first_name} ${d.last_name.charAt(0)}${d.last_name.slice(1).toLowerCase()}` : (d.full_name ?? d.name_acronym),
        team: d.team_name ?? '',
        color: d.team_colour ? `#${d.team_colour}` : '#888888',
      }))
      .sort((a, b) => a.number - b.number);
  }

  async laps(sessionKey: number, signal?: AbortSignal): Promise<LapInfo[]> {
    const raw = await this.get<RawLap[]>('laps', { session_key: sessionKey }, this.ttlFor(sessionKey), signal);
    return raw.map((l) => ({ driver: l.driver_number, lap: l.lap_number, start: l.date_start ? ms(l.date_start) : null, duration: l.lap_duration, pitOut: !!l.is_pit_out_lap }));
  }

  async stints(sessionKey: number, signal?: AbortSignal): Promise<Stint[]> {
    const raw = await this.get<RawStint[]>('stints', { session_key: sessionKey }, this.ttlFor(sessionKey), signal);
    return raw
      .filter((s) => s.lap_start !== null)
      .map((s) => ({
        driver: s.driver_number,
        lapStart: s.lap_start!,
        lapEnd: s.lap_end ?? 999,
        compound: (COMPOUNDS.find((c) => c === s.compound?.toUpperCase()) ?? 'UNKNOWN') as Compound,
      }));
  }

  async pits(sessionKey: number, signal?: AbortSignal): Promise<PitStop[]> {
    const raw = await this.get<RawPit[]>('pit', { session_key: sessionKey }, this.ttlFor(sessionKey), signal);
    return raw.map((p) => ({ driver: p.driver_number, lap: p.lap_number, t: ms(p.date), laneDuration: p.lane_duration ?? p.pit_duration ?? null }));
  }

  async raceControl(sessionKey: number, signal?: AbortSignal): Promise<RaceControlEvent[]> {
    const raw = await this.get<RawRaceControl[]>('race_control', { session_key: sessionKey }, this.ttlFor(sessionKey), signal);
    return raw.map((r) => ({ t: ms(r.date), category: r.category, flag: r.flag, scope: r.scope, sector: r.sector, message: r.message })).sort((a, b) => a.t - b.t);
  }

  async locations(sessionKey: number, windows: LocationWindow[], onProgress?: (p: LoadProgress) => void, signal?: AbortSignal) {
    const drivers = [...new Set(windows.map((w) => w.driver))];
    const field = drivers.length > PER_DRIVER_LIMIT;
    const size = field ? FIELD_CHUNK_MS : DRIVER_CHUNK_MS;

    // the chunks to fetch: (driver | whole field) × aligned slots covering the windows
    const jobs = new Map<string, { driver: number | null; slot: number }>();
    for (const w of windows) {
      for (let slot = Math.floor(w.from / size) * size; slot < w.to; slot += size) {
        const driver = field ? null : w.driver;
        jobs.set(`${driver ?? 'all'}:${slot}`, { driver, slot });
      }
    }

    const ttl = this.ttlFor(sessionKey);
    const list = [...jobs.values()].sort((a, b) => a.slot - b.slot);
    const chunks: Chunk[] = [];
    let done = 0;
    onProgress?.({ done, total: list.length, label: 'Позиції болідів' });
    for (const job of list) {
      const params: Record<string, string | number> = { session_key: sessionKey };
      if (job.driver !== null) params.driver_number = job.driver;
      params['date>='] = new Date(job.slot).toISOString();
      params['date<'] = new Date(job.slot + size).toISOString();
      const u = url('location', params);
      const chunk = await cached<Chunk>(`openf1:${u}`, () => ttl, async (sig) => toChunk(await request<RawLocation[]>(u, sig)), signal);
      chunks.push(chunk);
      done += 1;
      onProgress?.({ done, total: list.length, label: 'Позиції болідів' });
    }

    // stitch the chunks per driver and cut each driver to its windows
    const out = new Map<number, DriverSamples>();
    for (const d of drivers) {
      const ranges = windows.filter((w) => w.driver === d);
      const parts = chunks.map((c) => c[d]).filter(Boolean);
      let n = 0;
      for (const p of parts) n += p.t.length;
      const t = new Float64Array(n), x = new Float32Array(n), y = new Float32Array(n);
      let k = 0;
      let last = -Infinity;
      for (const p of parts) {
        for (let i = 0; i < p.t.length; i++) {
          const ti = p.t[i];
          if (ti <= last) continue; // chunk overlap / duplicates
          if (!ranges.some((r) => ti >= r.from && ti <= r.to)) continue;
          t[k] = ti; x[k] = p.x[i]; y[k] = p.y[i];
          last = ti;
          k += 1;
        }
      }
      if (k > 0) out.set(d, { t: t.slice(0, k), x: x.slice(0, k), y: y.slice(0, k) });
    }
    return out;
  }
}

/** Raw rows → per-driver columnar samples in metres, y flipped for the screen. */
function toChunk(rows: RawLocation[]): Chunk {
  const by = new Map<number, RawLocation[]>();
  for (const r of rows) {
    // (0,0,0) rows appear when the car has no fix — they are not positions
    if (r.x === 0 && r.y === 0) continue;
    let list = by.get(r.driver_number);
    if (!list) by.set(r.driver_number, (list = []));
    list.push(r);
  }
  const chunk: Chunk = {};
  for (const [d, list] of by) {
    list.sort((a, b) => ms(a.date) - ms(b.date));
    const n = list.length;
    const s: DriverSamples = { t: new Float64Array(n), x: new Float32Array(n), y: new Float32Array(n) };
    for (let i = 0; i < n; i++) {
      s.t[i] = ms(list[i].date);
      s.x[i] = list[i].x / 10;
      s.y[i] = -list[i].y / 10;
    }
    chunk[d] = s;
  }
  return chunk;
}

/** OpenF1 circuit_short_name for the circuits in shared/data/circuits.json. */
export const OPENF1_CIRCUIT: Record<string, string> = {
  albert_park: 'Melbourne',
  bahrain: 'Sakhir',
  shanghai: 'Shanghai',
  catalunya: 'Catalunya',
  monaco: 'Monte Carlo',
  villeneuve: 'Montreal',
  red_bull_ring: 'Spielberg',
  silverstone: 'Silverstone',
  hungaroring: 'Hungaroring',
  spa: 'Spa-Francorchamps',
  monza: 'Monza',
  marina_bay: 'Singapore',
  suzuka: 'Suzuka',
  americas: 'Austin',
  rodriguez: 'Mexico City',
  interlagos: 'Interlagos',
  yas_marina: 'Yas Marina Circuit',
  zandvoort: 'Zandvoort',
  miami: 'Miami',
  losail: 'Lusail',
  madring: 'Madring',
  baku: 'Baku',
  vegas: 'Las Vegas',
  jeddah: 'Jeddah',
};

export const openF1 = new OpenF1Provider();
