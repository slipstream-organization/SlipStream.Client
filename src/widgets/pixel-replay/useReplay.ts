import { useEffect, useState } from 'react';
import type { DriverInfo, DriverSamples, LapInfo, LoadProgress, LocationWindow, MeetingInfo, SessionInfo, TrajectoryProvider } from './data/types';
import { EmptyReplayError, ReplayModel } from './replay/model';

export type Async<T> = { status: 'loading'; progress?: LoadProgress } | { status: 'error'; error: unknown } | { status: 'ready'; data: T };

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/**
 * Runs `run` whenever `key` changes (null = idle). The state belongs to the key it was produced
 * for, so a new key reads as "loading" immediately — no synchronous setState in the effect, and a
 * slow old request can never overwrite a newer one (it is also aborted).
 */
function useAsync<T>(key: string | null, run: (signal: AbortSignal, progress: (p: LoadProgress) => void) => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const full = key === null ? null : `${key}#${attempt}`;
  const [st, setSt] = useState<{ key: string; s: Async<T> } | null>(null);
  useEffect(() => {
    if (full === null) return;
    const ac = new AbortController();
    run(ac.signal, (progress) => setSt({ key: full, s: { status: 'loading', progress } }))
      .then((data) => setSt({ key: full, s: { status: 'ready', data } }))
      .catch((error) => !isAbort(error) && setSt({ key: full, s: { status: 'error', error } }));
    return () => ac.abort();
    // `run` is the closure of the render that changed the key — exactly the inputs the key names
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full]);
  const state: Async<T> = st && st.key === full ? st.s : { status: 'loading' };
  return { state, retry: () => setAttempt((n) => n + 1) };
}

export interface PoleLap {
  meeting: MeetingInfo;
  session: SessionInfo;
  driver: DriverInfo;
  lap: LapInfo;
  model: ReplayModel;
}

/** How many seasons back to look for a finished qualifying at this circuit. */
const LOOK_BACK = 2;

/**
 * The pole lap of the latest finished qualifying at a circuit: the fastest timed lap of the
 * session, played on its own clock (0 = crossing the line).
 *
 * Positions of every car on track during that lap are loaded too (one field request per minute,
 * not one per driver). They are not shown — only used to place the track band.
 */
export function usePoleLap(provider: TrajectoryProvider, circuit: string | undefined, year: number, now: number) {
  return useAsync<PoleLap>(circuit ? `pole:${circuit}:${year}` : null, async (signal, progress) => {
    const step = (done: number, label: string) => progress({ done, total: 4, label });

    step(0, 'Пошук кваліфікації');
    let meeting: MeetingInfo | null = null;
    let session: SessionInfo | null = null;
    for (let y = year; y >= year - LOOK_BACK && !session; y--) {
      const meetings = await provider.meetings(y, signal);
      const m = meetings.find((x) => x.circuit === circuit && x.dateStart < now && !/testing/i.test(x.name));
      if (!m) continue;
      const sessions = await provider.sessions(m.key, signal);
      const q = sessions.find((s) => s.kind === 'Qualifying' && s.dateEnd < now);
      if (q) {
        meeting = m;
        session = q;
      }
    }
    if (!meeting || !session) throw new EmptyReplayError('Для цієї траси ще немає завершеної кваліфікації з даними.');

    step(1, 'Пілоти');
    const drivers = await provider.drivers(session.key, signal);
    step(2, 'Кола');
    const laps = await provider.laps(session.key, signal);
    const lap = poleLap(laps);
    const driver = lap && drivers.find((d) => d.number === lap.driver);
    if (!lap || !driver) throw new EmptyReplayError('OpenF1 ще не має часу кіл цієї кваліфікації.');
    step(3, 'Шини й піт-лейн');
    const stints = await provider.stints(session.key, signal);
    const pits = await provider.pits(session.key, signal);

    const from = lap.start! - 2000, to = lap.start! + lap.duration! * 1000 + 2000;
    const windows: LocationWindow[] = drivers.map((d) => ({ driver: d.number, from, to }));
    const samples = await provider.locations(session.key, windows, progress, signal);
    const own = samples.get(driver.number);
    if (!own || own.t.length < 20) throw new EmptyReplayError('OpenF1 не має позицій болида для цього кола.');
    // everyone on track during the lap (the pole sitter included) — only to place the track band
    const context = new Map<number, DriverSamples>(samples);

    // building the model and the track is synchronous work — yield once so the loader paints
    await new Promise((r) => setTimeout(r, 0));
    signal.throwIfAborted();
    const model = new ReplayModel({
      mode: 'lap',
      drivers: [driver],
      samples: new Map([[driver.number, own]]),
      laps,
      stints,
      pits,
      raceControl: [],
      lapOf: new Map([[driver.number, lap.lap]]),
      lapCount: 1,
      context,
      contextIncludesOwn: true,
    });
    return { meeting, session, driver, lap, model };
  });
}

/**
 * The fastest timed lap of the session that is not an out-lap. OpenF1 does not mark laps deleted
 * for track limits, so on rare occasions this is a deleted lap rather than the official pole.
 */
function poleLap(laps: LapInfo[]) {
  let best: LapInfo | null = null;
  for (const l of laps) {
    if (!l.duration || !l.start || l.pitOut || l.lap < 2) continue;
    if (!best || l.duration < best.duration!) best = l;
  }
  return best;
}

