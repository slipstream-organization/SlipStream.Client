import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Clapperboard, Film, Gamepad2, Play, Target, Timer } from 'lucide-react';
import { api, isCompleted, raceStart } from '../../shared/api';
import { useData } from '../../shared/lib/useData';
import { driverDisplay } from '../../shared/api/standings';
import { HIGHLIGHTS } from '../../shared/mock/content';
import type { RaceEvent, RaceReport, RaceResultRow, RaceWeekendResult, SessionKind } from '../../shared/model/types';
import { FocusProvider } from '../../widgets/race-report/focus';
import { circuitTransition } from '../../widgets/season/model';
import { ReportHero } from '../../widgets/race-report/ReportHero';
import { ReportPodium } from '../../widgets/race-report/ReportPodium';
import { Classification } from '../../widgets/race-report/Classification';
import { DriverBadge, Flag, Segmented } from '../../shared/ui/atoms';
import { PageLoader } from '../../shared/ui/WheelLoader';
import { StateBlock } from '../../shared/ui/StateBlock';
import { Button } from '../../shared/ui/Button';
import { fadeUp, stagger } from '../../shared/ui/motion';
import { TrackOutline } from '../../shared/ui/TrackOutline';
import { CIRCUITS } from '../../shared/data/circuits';
import { PixelReplay } from '../../widgets/pixel-replay';
import { AiPreview } from '../../widgets/ai-preview/AiPreview';
import { LivePredictor } from '../../widgets/ai-preview/LivePredictor';
import { LiveTiming } from '../../widgets/live-timing/LiveTiming';
import { PoleChallengeButton } from '../../features/pole-challenge/PoleChallenge';
import { Countdown } from '../../widgets/countdown/Countdown';
import { cn, formatDateRange } from '../../shared/lib/utils';

export function RacePage() {
  const round = Number(useParams().round);
  const race = useData(() => api.race(round), [round]);
  const result = useData(() => api.result(round), [round]);
  const report = useData(() => api.raceReport(round), [round]);

  if (race.loading) return <PageLoader label="Завантажуємо етап…" />;
  if (!race.data) return <div className="py-40 text-center text-muted">Етап не знайдено</div>;

  const ev = race.data;
  const done = isCompleted(ev);

  // a finished race: the post-race report (variant B — the race in one picture); without a report
  // (not imported yet, or the request failed) the lap chart, tyres and stops are simply left out
  if (done && (result.loading || report.loading)) return <PageLoader label="Завантажуємо результати…" />;
  if (done && result.data) {
    return (
      <FocusProvider>
        <ReportHero ev={ev} result={result.data} report={report.data} />
        <div className="mx-auto mt-10 flex max-w-7xl flex-col gap-14 px-4 md:px-6">
          <CompletedWeekend ev={ev} result={result.data} report={report.data} />
        </div>
      </FocusProvider>
    );
  }
  if (done) {
    return (
      <div>
        <RaceHero ev={ev} />
        <div className="mx-auto mt-10 max-w-7xl px-4 md:px-6">
          {result.error ? (
            <StateBlock kind="error" title="Не вдалося завантажити результати" description="Перевірте з'єднання й повторіть спробу." action={<Button onClick={result.reload}>Спробувати ще раз</Button>} />
          ) : (
            <StateBlock title="Результатів ще немає" description="Етап завершився, але класифікацію ще не опубліковано. Зазирніть трохи пізніше." />
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      <RaceHero ev={ev} />
      <div className="mx-auto mt-10 flex max-w-7xl flex-col gap-10 px-4 md:px-6">
        <UpcomingWeekend ev={ev} />
      </div>
    </div>
  );
}

function RaceHero({ ev }: { ev: RaceEvent }) {
  const c = CIRCUITS[ev.circuitId];
  return (
    <section className="relative overflow-hidden border-b border-line bg-surface">
      <div className="pointer-events-none absolute -right-10 -top-10 h-[130%] w-[50%] opacity-[0.07]" style={circuitTransition(ev.round)}>
        <TrackOutline circuitId={ev.circuitId} className="h-full w-full text-ink" strokeWidth={6} />
      </div>
      <div className="relative mx-auto max-w-7xl px-4 py-10 md:px-6">
        <Link to="/races" className="mb-6 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted transition hover:text-accent-ink">
          <ArrowLeft className="h-4 w-4" /> Усі Гран-прі
        </Link>
        <motion.div variants={stagger(0.07)} initial="hidden" animate="show" className="grid items-end gap-8 md:grid-cols-[1fr_auto]">
          <div>
            <motion.div variants={fadeUp} className="text-xs font-bold uppercase tracking-[0.25em] text-accent-ink">
              Round {ev.round} · {formatDateRange(ev.startDate, ev.endDate)}
            </motion.div>
            <motion.div variants={fadeUp} className="mt-3 flex items-center gap-4">
              <Flag code={ev.countryCode} className="h-10 w-10" />
              <h1 className="display text-5xl md:text-7xl">{ev.country}</h1>
            </motion.div>
            <motion.p variants={fadeUp} className="mt-3 text-sm font-semibold uppercase text-muted">
              {ev.officialName}
            </motion.p>
            <motion.div variants={fadeUp} className="mt-6">
              <PoleChallengeButton ev={ev} />
            </motion.div>
          </div>
          <motion.div variants={fadeUp} className="grid grid-cols-3 gap-6 font-mono text-sm">
            <HeroStat label="Траса" value={c?.name.replace(' Circuit', '') ?? '—'} wide />
            <HeroStat label="Довжина" value={`${((c?.length ?? 0) / 1000).toFixed(3)} km`} />
            <HeroStat label="Кіл" value={String(ev.laps)} />
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}

function HeroStat({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cn(wide && 'max-w-[180px]')}>
      <div className="text-xs uppercase tracking-widest text-muted">{label}</div>
      <div className="mt-1 font-bold leading-tight">{value}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- media */

type Media = 'sim' | 'video' | 'highlights';

function MediaPanel({ ev, upcoming }: { ev: RaceEvent; upcoming?: boolean }) {
  const [media, setMedia] = useState<Media>('sim');
  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="display text-3xl">{upcoming ? 'Як виглядає коло' : 'Поул-коло'}</h2>
        <Segmented
          layoutKey="media"
          value={media}
          onChange={setMedia}
          options={[
            { value: 'sim', label: <><Gamepad2 className="h-3.5 w-3.5" /> Реплей</> },
            { value: 'video', label: <><Film className="h-3.5 w-3.5" /> Відео</> },
            { value: 'highlights', label: <><Clapperboard className="h-3.5 w-3.5" /> Хайлайти</> },
          ]}
        />
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={media} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.25 }}>
          {media === 'sim' && (
            <PixelReplay circuitId={ev.circuitId} />
          )}
          {media === 'video' && <VideoPlaceholder title={`${ev.country} GP — ${upcoming ? 'onboard preview' : 'pole lap onboard'}`} circuitId={ev.circuitId} />}
          {media === 'highlights' && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {HIGHLIGHTS.map((h, i) => (
                <motion.div key={h.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
                  <VideoPlaceholder title={h.title} circuitId={ev.circuitId} duration={h.duration} small />
                </motion.div>
              ))}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

function VideoPlaceholder({ title, circuitId, duration, small }: { title: string; circuitId: string; duration?: string; small?: boolean }) {
  return (
    <div className={cn('group relative grid w-full cursor-pointer place-items-center overflow-hidden rounded-xl bg-surface-2 text-ink', small ? 'aspect-video' : 'aspect-[4/5] sm:aspect-video')}>
      <TrackOutline circuitId={circuitId} className="absolute inset-0 m-auto h-[80%] w-[80%] text-ink/10 transition-transform duration-300 group-hover:scale-105" strokeWidth={3} />
      <div className="absolute inset-0 bg-gradient-to-t from-surface-2/90 via-transparent to-transparent" />
      <span className={cn('relative grid place-items-center rounded-full bg-f1-red shadow-[0_0_40px_color-mix(in_srgb,var(--c-accent)_60%,transparent)] transition-transform group-hover:scale-110', small ? 'h-12 w-12' : 'h-20 w-20')}>
        <Play className={cn('ml-1 fill-white', small ? 'h-5 w-5' : 'h-8 w-8')} />
      </span>
      <div className="absolute bottom-0 left-0 right-0 flex items-end justify-between p-4">
        <div>
          <div className={cn('font-bold', small ? 'text-sm' : 'text-lg')}>{title}</div>
          <div className="text-xs text-muted">Відео з’явиться після підключення API</div>
        </div>
        {duration && <span className="rounded bg-bg/80 px-1.5 py-0.5 font-mono text-xs">{duration}</span>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- completed */

type ResultTab = 'race' | 'sprint' | 'quali' | 'grid';

function CompletedWeekend({ ev, result, report }: { ev: RaceEvent; result: RaceWeekendResult; report?: RaceReport }) {
  const [tab, setTab] = useState<ResultTab>('race');
  const sprint = result.sprint?.length ? result.sprint : undefined;

  return (
    <>
      <ReportPodium result={result} />
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="display text-3xl">Класифікація</h2>
          <Segmented
            layoutKey="results"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'race', label: 'Гонка' },
              ...(sprint ? [{ value: 'sprint' as const, label: 'Спринт' }] : []),
              { value: 'quali', label: 'Кваліфікація' },
              { value: 'grid', label: 'Стартова решітка' },
            ]}
          />
        </div>
        <AnimatePresence mode="wait">
          <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {tab === 'race' && <Classification result={result} report={report} />}
            {tab === 'sprint' && sprint && <SprintTable rows={sprint} />}
            {tab === 'quali' &&
              (result.qualifying.length ? (
                <QualiTable result={result} />
              ) : (
                <StateBlock title="Кваліфікації немає" description="Джерело ще не опублікувало результати кваліфікації цього етапу." />
              ))}
            {tab === 'grid' && <StartingGrid result={result} />}
          </motion.div>
        </AnimatePresence>
      </section>
      <MediaPanel ev={ev} />
    </>
  );
}

function DriverCell({ code, teamId }: { code: string; teamId?: string }) {
  const d = driverDisplay({ id: code, teamId });
  return (
    <Link to={`/drivers/${code}`} className="group/drv flex items-center gap-3">
      <span className="h-8 w-1 rounded-full" style={{ background: d.color }} />
      <DriverBadge code={code} size={28} />
      <div className="leading-tight">
        <div className="font-bold transition-colors group-hover/drv:text-accent-ink">
          <span className="hidden sm:inline">{d.firstName} </span>
          <span className="uppercase">{d.lastName}</span>
        </div>
        <div className="text-xs text-muted">{d.teamName}</div>
      </div>
    </Link>
  );
}

const rowAnim = (i: number) => ({ initial: { opacity: 0, x: -12 }, animate: { opacity: 1, x: 0 }, transition: { delay: i * 0.025 } });

function QualiTable({ result }: { result: RaceWeekendResult }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[620px] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-muted">
            <th className="w-14 px-4 py-3">Поз</th>
            <th className="px-4 py-3">Пілот</th>
            <th className="px-4 py-3">Q1</th>
            <th className="px-4 py-3">Q2</th>
            <th className="px-4 py-3">Q3</th>
          </tr>
        </thead>
        <tbody>
          {result.qualifying.map((q, i) => (
            <motion.tr key={q.driverCode} {...rowAnim(i)} className={cn('border-b border-line/60 transition-colors last:border-0 hover:bg-surface-2', (i === 10 || i === 16) && 'border-t-2 border-t-f1-red/40')}>
              <td className="px-4 py-2.5 font-mono font-bold">{q.position}</td>
              <td className="px-4 py-2.5">
                <DriverCell code={q.driverCode} teamId={q.teamId} />
              </td>
              <td className="px-4 py-2.5 font-mono">{q.q1 ?? "—"}</td>
              <td className="px-4 py-2.5 font-mono">{q.q2 ?? '—'}</td>
              <td className={cn('px-4 py-2.5 font-mono', i === 0 && 'font-bold text-purple-500')}>{q.q3 ?? '—'}</td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SprintTable({ rows }: { rows: RaceResultRow[] }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[620px] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-muted">
            <th className="w-14 px-4 py-3">Поз</th>
            <th className="px-4 py-3">Пілот</th>
            <th className="px-4 py-3">Старт</th>
            <th className="px-4 py-3">Кіл</th>
            <th className="px-4 py-3">Час</th>
            <th className="px-4 py-3 text-right">Очки</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <motion.tr key={r.driverCode} {...rowAnim(i)} className={cn('border-b border-line/60 transition-colors last:border-0 hover:bg-surface-2', r.position === null && 'text-muted')}>
              <td className="px-4 py-2.5 font-mono font-bold">{r.position ?? '—'}</td>
              <td className="px-4 py-2.5">
                <DriverCell code={r.driverCode} teamId={r.teamId} />
              </td>
              <td className="px-4 py-2.5 font-mono">{r.grid > 0 ? r.grid : 'PL'}</td>
              <td className="px-4 py-2.5 font-mono">{r.laps}</td>
              <td className="px-4 py-2.5 font-mono">{r.time}</td>
              <td className="px-4 py-2.5 text-right font-mono font-bold">{r.points > 0 ? r.points : ''}</td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The actual race grid (penalties included) from the classification; qualifying order as a fallback. */
function gridSlots(result: RaceWeekendResult) {
  const lapOf = Object.fromEntries(result.qualifying.map((q) => [q.driverCode, q.q3 ?? q.q2 ?? q.q1]));
  const fromRace = result.race
    .filter((r) => r.grid > 0)
    .sort((a, b) => a.grid - b.grid)
    .map((r) => ({ code: r.driverCode, slot: r.grid, lap: lapOf[r.driverCode] }));
  if (fromRace.length) return fromRace;
  return result.qualifying.map((q) => ({ code: q.driverCode, slot: q.position, lap: q.q3 ?? q.q2 ?? q.q1 }));
}

function StartingGrid({ result }: { result: RaceWeekendResult }) {
  const slots = gridSlots(result);
  const pitLane = result.race.filter((r) => r.grid === 0 && r.status !== 'dns');
  return (
    <div className="card relative overflow-hidden bg-surface-2 p-6 text-ink md:p-10">
      <div className="mx-auto mb-6 h-3 max-w-md [background:repeating-conic-gradient(#fff_0_25%,#111_0_50%)_0_0/12px_12px]" />
      <div className="mx-auto grid max-w-md grid-cols-2 gap-x-10">
        {slots.map((s, i) => (
          <motion.div
            key={s.code}
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04 }}
            className={cn('relative mb-6 border-x-2 border-t-2 border-ink/80 px-3 pb-2 pt-2', i % 2 ? 'mt-10' : '')}
          >
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-muted">P{s.slot}</span>
              <DriverBadge code={s.code} size={26} />
              <span className="font-black">{s.code}</span>
            </div>
            <div className="mt-1 font-mono text-xs text-muted">{s.lap ?? '—'}</div>
          </motion.div>
        ))}
      </div>
      {pitLane.length > 0 && (
        <div className="mx-auto mt-2 max-w-md text-xs text-muted">
          Старт з піт-лейну: <span className="font-mono font-bold text-ink">{pitLane.map((r) => r.driverCode).join(', ')}</span>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- upcoming */

const SESSION_LABEL: Record<SessionKind, string> = {
  FP1: 'Практика 1',
  FP2: 'Практика 2',
  FP3: 'Практика 3',
  SQ: 'Спринт-кваліфікація',
  SPRINT: 'Спринт',
  QUALI: 'Кваліфікація',
  RACE: 'Гонка',
  TEST: 'Тести',
};

function UpcomingWeekend({ ev }: { ev: RaceEvent }) {
  const [now] = useState(() => Date.now());
  return (
    <>
      <section className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="relative overflow-hidden rounded-lg border border-line bg-surface p-6 text-ink md:p-8">
          <div className="pointer-events-none absolute -left-20 -top-20 h-80 w-80 rounded-full bg-f1-red/30 blur-[100px]" />
          <div className="relative">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.25em] text-muted">
              <Timer className="h-4 w-4" /> До старту гонки
            </div>
            <Countdown target={raceStart(ev)} />
            <Link to="/game" className="mt-8 inline-flex items-center gap-2 rounded-full bg-f1-red px-6 py-3 text-sm font-bold uppercase text-on-accent transition hover:bg-accent-hover">
              <Target className="h-4 w-4" /> Зробити bold prediction
            </Link>
          </div>
        </div>
        <div className="card p-5">
          <h3 className="display mb-4 text-xl">Розклад уікенду</h3>
          <ul className="space-y-1">
            {ev.sessions.map((s) => {
              const d = new Date(s.start);
              const past = d.getTime() < now;
              return (
                <li key={s.kind} className={cn('flex items-center justify-between rounded-lg px-3 py-2.5', s.kind === 'RACE' ? 'bg-f1-red/10' : 'hover:bg-surface-2', past && 'opacity-50')}>
                  <span className={cn('font-bold', s.kind === 'RACE' && 'text-accent-ink')}>{SESSION_LABEL[s.kind]}</span>
                  <span className="font-mono text-xs text-muted">{d.toLocaleString('uk-UA', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-muted">Час показано у вашому часовому поясі</p>
        </div>
      </section>
      <AiPreview round={ev.round} laps={ev.laps} />
      {/* while the race runs: live map + timing and the live prediction; before it (and after, in CompletedWeekend) — the pole-lap preview */}
      {isLive(ev, now) ? (
        <>
          <LiveTiming ev={ev} />
          <LivePredictor round={ev.round} />
        </>
      ) : (
        <MediaPanel ev={ev} upcoming />
      )}
    </>
  );
}

const isLive = (ev: RaceEvent, now: number) => {
  const start = raceStart(ev);
  return now >= start && now < start + 2 * 3600_000;
};
