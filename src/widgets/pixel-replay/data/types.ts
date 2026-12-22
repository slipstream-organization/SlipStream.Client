/**
 * Domain types of the replay. Nothing outside `data/openf1.ts` knows about OpenF1:
 * the rest of the widget works with these shapes only, so the provider can be swapped for our
 * own Data service without touching rendering or playback.
 *
 * Units: positions in metres (x right, y DOWN — already flipped for the screen),
 * times as epoch milliseconds.
 */

export interface MeetingInfo {
  key: number;
  name: string; // "Las Vegas Grand Prix"
  circuit: string; // provider's circuit short name, e.g. "Las Vegas"
  country: string;
  year: number;
  dateStart: number;
}

export type SessionKind = 'Race' | 'Qualifying' | 'Sprint' | 'Sprint Qualifying' | 'Practice';

export interface SessionInfo {
  key: number;
  meetingKey: number;
  name: string; // "Race", "Qualifying", "Practice 1"…
  kind: SessionKind;
  dateStart: number;
  dateEnd: number;
}

export interface DriverInfo {
  number: number;
  code: string; // "VER"
  name: string; // "Max Verstappen"
  team: string; // provider's team name, mapped to a livery by `liveryFor`
  color: string; // "#4781D7" — the provider's team colour (fallback livery only)
}

export interface LapInfo {
  driver: number;
  lap: number;
  /** epoch ms of crossing the line; null when the provider has no timing for it (often lap 1) */
  start: number | null;
  /** seconds; null for laps the provider did not time */
  duration: number | null;
  pitOut: boolean;
}

export type Compound = 'SOFT' | 'MEDIUM' | 'HARD' | 'INTERMEDIATE' | 'WET' | 'UNKNOWN';

export interface Stint {
  driver: number;
  lapStart: number;
  lapEnd: number;
  compound: Compound;
}

export interface PitStop {
  driver: number;
  lap: number;
  /** epoch ms — the provider's pit timestamp */
  t: number;
  /** seconds between pit entry and pit exit, when known */
  laneDuration: number | null;
}

export interface RaceControlEvent {
  t: number;
  category: string; // Flag | SafetyCar | SessionStatus | Other…
  flag: string | null; // GREEN | YELLOW | DOUBLE YELLOW | RED | CHEQUERED | CLEAR…
  scope: string | null; // Track | Sector | Driver
  sector: number | null;
  message: string;
}

/** Columnar samples of one driver, sorted by time. x/y in metres. */
export interface DriverSamples {
  t: Float64Array; // epoch ms
  x: Float32Array;
  y: Float32Array;
}

/** A time window of one driver's positions to load. */
export interface LocationWindow {
  driver: number;
  from: number; // epoch ms
  to: number;
}

export interface LoadProgress {
  done: number;
  total: number;
  /** what is being fetched right now, for the status line */
  label: string;
}

export interface TrajectoryProvider {
  meetings(year: number, signal?: AbortSignal): Promise<MeetingInfo[]>;
  sessions(meetingKey: number, signal?: AbortSignal): Promise<SessionInfo[]>;
  drivers(sessionKey: number, signal?: AbortSignal): Promise<DriverInfo[]>;
  laps(sessionKey: number, signal?: AbortSignal): Promise<LapInfo[]>;
  stints(sessionKey: number, signal?: AbortSignal): Promise<Stint[]>;
  pits(sessionKey: number, signal?: AbortSignal): Promise<PitStop[]>;
  raceControl(sessionKey: number, signal?: AbortSignal): Promise<RaceControlEvent[]>;
  /**
   * Positions for the given windows only — never a whole session. Results are cached
   * (memory + IndexedDB), so opening the same lap again makes no requests.
   */
  locations(
    sessionKey: number,
    windows: LocationWindow[],
    onProgress?: (p: LoadProgress) => void,
    signal?: AbortSignal,
  ): Promise<Map<number, DriverSamples>>;
}
