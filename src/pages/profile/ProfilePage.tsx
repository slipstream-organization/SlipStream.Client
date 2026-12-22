import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Activity, Award, Box, CheckCircle2, LogOut, Pencil, Play, Target, TrendingUp, X } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider';
import { UserAvatar } from '../../shared/ui/UserAvatar';
import { ProfileEditor } from '../../widgets/profile-editor/ProfileEditor';
import { Tag } from '../../shared/ui/Tag';
import { Dialog } from '../../shared/ui/Dialog';
import { api, isCompleted } from '../../shared/api';
import { useData } from '../../shared/lib/useData';
import type { UserLap, UserProfile } from '../../shared/mock/profile';
import { DRIVER_BY_CODE, RACES, SEASON, TEAM_BY_ID } from '../../shared/mock/season';
import type { Driver, Team, TeamId } from '../../shared/model/types';
import { Flag, SectionTitle, Segmented } from '../../shared/ui/atoms';
import { PageLoader } from '../../shared/ui/WheelLoader';
import { fadeUp, stagger } from '../../shared/ui/motion';
import { TrackOutline } from '../../shared/ui/TrackOutline';
import { CIRCUITS } from '../../shared/data/circuits';
import { LapSimulator } from '../../widgets/lap-simulator';
import { LapAnalysisPanel } from '../../widgets/lap-simulator/LapAnalysisPanel';
import { getLap, getProLap } from '../../widgets/lap-simulator/lapModel';
import { GHOST_POLE, GHOST_RECORD, MAIN_CAR } from '../../widgets/lap-simulator/ghosts';
import { REAL_LAPS, referenceGhosts } from '../../shared/mock/trackRecords';
import { generateWeekend } from '../../shared/mock/results';
import { cn, formatLapTime } from '../../shared/lib/utils';
import { useMyLaps } from '../../shared/lib/lapStore';

export function ProfilePage() {
  const { user } = useAuth();
  const { data: stats } = useData(api.me);
  const [editing, setEditing] = useState(false);
  if (!stats || !user) return <PageLoader label="Завантажуємо профіль…" />;

  const me: UserProfile = {
    ...stats,
    name: user.name,
    handle: user.handle,
    favouriteTeam: user.favouriteTeam ?? '',
    favouriteDriver: user.favouriteDriver ?? '',
  };

  return (
    <div className="mx-auto max-w-7xl px-4 pt-10 md:px-6">
      <ProfileHeader me={me} avatarUrl={user.avatarUrl} onEdit={() => setEditing(true)} />
      <AnimatePresence>{editing && <ProfileEditor user={user} onClose={() => setEditing(false)} />}</AnimatePresence>
      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-12">
          <PredictionStats me={me} />
          <MyLaps me={me} />
        </div>
        <Tasks me={me} />
      </div>
    </div>
  );
}

function ProfileHeader({ me, avatarUrl, onEdit }: { me: UserProfile; avatarUrl: string | null; onEdit: () => void }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const team: Team | undefined = TEAM_BY_ID[me.favouriteTeam as TeamId];
  const driver: Driver | undefined = DRIVER_BY_CODE[me.favouriteDriver];
  const accent = team?.color ?? 'var(--c-accent)';
  const pct = me.xp / me.xpNext;

  const signOut = async (everywhere: boolean) => {
    await logout(everywhere);
    navigate('/');
  };

  return (
    <motion.section variants={stagger(0.08)} initial="hidden" animate="show" className="relative overflow-hidden rounded-lg border border-line bg-surface p-6 text-ink md:p-10">
      <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(circle at 85% 20%, color-mix(in srgb, ${accent} 33%, transparent), transparent 50%)` }} />
      <div className="speed-stripes pointer-events-none absolute -left-10 bottom-6 h-2 w-1/3 opacity-60" />
      <div className="relative grid items-center gap-8 md:grid-cols-[auto_1fr_auto]">
        <motion.div variants={fadeUp} className="relative h-28 w-28 md:h-32 md:w-32">
          <svg viewBox="0 0 120 120" className="h-28 w-28 -rotate-90 md:h-32 md:w-32">
            <circle cx="60" cy="60" r="54" className="stroke-ink/10" strokeWidth="6" fill="none" />
            <motion.circle cx="60" cy="60" r="54" className="stroke-accent" strokeWidth="6" fill="none" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: pct }} transition={{ duration: 1.4, ease: 'easeOut', delay: 0.3 }} />
          </svg>
          <UserAvatar name={me.name} avatarUrl={avatarUrl} className="absolute inset-3 text-4xl" />
          <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-ink px-2 py-0.5 font-mono text-xs font-bold text-bg text-center">LVL {me.level}</div>
        </motion.div>

        <motion.div variants={fadeUp}>
          <div className="text-xs font-bold uppercase tracking-[0.25em] text-muted">@{me.handle}</div>
          <h1 className="display mt-1 text-5xl md:text-6xl">{me.name}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {team && (
              <span className="rounded-full px-3 py-1 font-bold text-black" style={{ background: team.color }}>
                {team.name}
              </span>
            )}
            {driver && (
              <span className="flex items-center gap-1.5 rounded-full bg-ink/10 px-3 py-1 font-bold">
                <Flag code={driver.country} className="h-4 w-4 ring-0" /> {driver.firstName} {driver.lastName}
              </span>
            )}
            {!team && !driver && (
              <button type="button" onClick={onEdit} className="rounded-full border border-dashed border-ink/30 px-3 py-1 font-bold text-muted hover:text-ink">
                Обрати команду і пілота
              </button>
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold uppercase tracking-wide">
            <button type="button" onClick={onEdit} className="flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-bg">
              <Pencil className="h-3.5 w-3.5" /> Редагувати
            </button>
            <button type="button" onClick={() => signOut(false)} className="flex items-center gap-1.5 rounded-full border border-ink/20 px-3 py-1.5 text-ink/80 hover:text-ink">
              <LogOut className="h-3.5 w-3.5" /> Вийти
            </button>
            <button type="button" onClick={() => signOut(true)} className="rounded-full border border-line px-3 py-1.5 text-muted hover:text-ink">
              Вийти на всіх пристроях
            </button>
          </div>
          <div className="mt-4 max-w-sm">
            <div className="mb-1 flex justify-between font-mono text-xs text-muted">
              <span>XP</span>
              <span>
                {me.xp} / {me.xpNext}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-ink/10">
              <motion.div className="h-full origin-left bg-f1-red" style={{ width: `${pct * 100}%` }} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 1.2, delay: 0.4 }} />
            </div>
          </div>
        </motion.div>

        <motion.div variants={fadeUp} className="grid grid-cols-3 gap-3 md:grid-cols-1 md:text-right">
          <BigStat label="Рейтинг" value={String(me.rating)} extra={<span className="text-positive">▲{me.ratingDelta}</span>} />
          <BigStat label="Ліга" value={me.tier} />
          <BigStat label="Глобально" value={`#${me.globalRank}`} extra={<span className="text-muted">з {me.totalPlayers.toLocaleString('uk-UA')}</span>} />
        </motion.div>
      </div>
    </motion.section>
  );
}

function BigStat({ label, value, extra }: { label: string; value: string; extra?: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-bold uppercase tracking-[0.2em] text-muted">{label}</div>
      <div className="display text-2xl md:text-3xl">{value}</div>
      {extra && <div className="font-mono text-xs">{extra}</div>}
    </div>
  );
}

function PredictionStats({ me }: { me: UserProfile }) {
  const max = Math.max(...me.predictionHistory.map((p) => p.points));
  const avg = Math.round(me.predictionHistory.reduce((a, p) => a + p.points, 0) / me.predictionHistory.length);
  return (
    <section>
      <SectionTitle
        kicker="Bold predictions"
        title="Мої прогнози"
        action={
          <Link to="/game" className="flex items-center gap-1.5 text-xs font-bold uppercase text-muted transition hover:text-accent-ink">
            <Target className="h-4 w-4" /> Зробити прогноз
          </Link>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi icon={<Award className="h-4 w-4" />} label="Місце в рейтингу" value={`#${me.predictionRank}`} />
        <Kpi icon={<TrendingUp className="h-4 w-4" />} label="Очки сезону" value={String(me.predictionPoints)} />
        <Kpi icon={<Target className="h-4 w-4" />} label="Точність" value={`${Math.round(me.accuracy * 100)}%`} />
        <Kpi icon={<CheckCircle2 className="h-4 w-4" />} label="Середнє за етап" value={String(avg)} />
      </div>
      <div className="card p-5">
        <div className="mb-4 text-xs font-bold uppercase tracking-wider text-muted">Очки за етап</div>
        <div className="flex h-40 items-end gap-1 sm:gap-1.5">
          {me.predictionHistory.map((p, i) => {
            const race = RACES.find((r) => r.round === p.round);
            const best = p.points === max;
            return (
              <div key={p.round} className="group relative flex h-full flex-1 flex-col justify-end">
                <span className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-ink px-1.5 py-0.5 font-mono text-xs text-bg opacity-0 transition group-hover:opacity-100">
                  {race?.country}: {p.points}
                </span>
                <motion.div
                  className={cn('w-full origin-bottom rounded-t', best ? 'bg-f1-red' : 'bg-ink/20 group-hover:bg-ink/40')}
                  style={{ height: `${(p.points / max) * 100}%` }}
                  initial={{ scaleY: 0 }}
                  whileInView={{ scaleY: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.7, delay: i * 0.03, ease: 'easeOut' }}
                />
                <span className="mt-1 text-center font-mono text-xs text-muted">{race?.countryCode.toUpperCase()}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Kpi({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted">
        <span className="text-accent-ink">{icon}</span>
        {label}
      </div>
      <div className="display mt-2 text-3xl">{value}</div>
    </div>
  );
}

const lapStyle = (lap: UserLap) => lap.round * 97 + 13; // stable "driving style" per lap

/** Pre-computes the user's laps in idle time so opening one is instant. */
function useWarmLaps(laps: UserLap[]) {
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 50));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const jobs = laps.flatMap((l) => {
      const c = CIRCUITS[l.circuitId];
      const real = REAL_LAPS[l.circuitId];
      return [
        () => getLap(c.points, l.lapTime, c.length, lapStyle(l)),
        ...(real ? [() => getProLap(c.points, real.pole.lapTime, c.length), () => getProLap(c.points, real.record.lapTime, c.length)] : []),
      ];
    });
    let id = 0;
    const next = () => {
      const job = jobs.shift();
      if (!job) return;
      job();
      id = idle(next);
    };
    id = idle(next);
    return () => cancel(id);
  }, [laps]);
}

function MyLaps({ me }: { me: UserProfile }) {
  const [open, setOpen] = useState<UserLap | null>(null);
  const laps = useMyLaps(me.laps);
  useWarmLaps(laps);
  return (
    <section>
      <SectionTitle kicker="Hot laps" title="Мої кола" />
      <motion.div variants={stagger(0.05)} initial="hidden" whileInView="show" viewport={{ once: true }} className="grid gap-3 sm:grid-cols-2">
        {laps.map((l) => {
          const race = RACES.find((r) => r.round === l.round)!;
          const realPole = REAL_LAPS[l.circuitId]?.pole;
          const poleTime = realPole?.lapTime ?? race.poleLapTime;
          const delta = l.lapTime - poleTime;
          const pct = (delta / poleTime) * 100;
          return (
            <motion.button
              variants={fadeUp}
              key={l.circuitId}
              type="button"
              onClick={() => setOpen(l)}
              aria-label={`Переглянути коло: ${CIRCUITS[l.circuitId].name}, ${formatLapTime(l.lapTime)}`}
              // three columns: circuit | data (may shrink, never overlaps) | play
              className="group card grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-4 p-4 text-left hover:border-rule"
            >
              <TrackOutline circuitId={l.circuitId} className="h-12 w-full text-muted group-hover:text-accent-ink" strokeWidth={2.5} />
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-2">
                  <Flag code={race.countryCode} className="h-4 w-4 shrink-0 ring-0" />
                  <span className="truncate font-semibold">{CIRCUITS[l.circuitId].name}</span>
                </div>
                <div className="digits mt-1 text-2xl font-bold leading-tight">{formatLapTime(l.lapTime)}</div>
                {(l.isNew || l.source) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {l.isNew && <Tag tone="purple">Особистий рекорд</Tag>}
                    {l.source && (
                      <span className="text-xs text-muted">
                        {l.source === 'steam' ? 'Steam' : 'exe'}
                        {l.attempts ? `, ${l.attempts} спроб` : ''}
                      </span>
                    )}
                  </div>
                )}
                <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span className="tnum text-muted">
                    Поул {realPole ? `${realPole.year} ${realPole.code}` : ''} <span className="digits">{formatLapTime(poleTime)}</span>
                  </span>
                  <span className={cn('digits font-semibold', pct < 3 ? 'text-sector-green' : 'text-sector-yellow')}>
                    {delta < 0 ? '−' : '+'}
                    {Math.abs(delta).toFixed(3)} ({pct.toFixed(1)}%)
                  </span>
                </div>
              </div>
              <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-2 group-hover:bg-accent group-hover:text-on-accent">
                <Play className="ml-0.5 h-4 w-4" aria-hidden />
              </span>
            </motion.button>
          );
        })}
      </motion.div>

      <AnimatePresence>
        {open && (
          <Dialog
            label="Перегляд кола"
            onClose={() => setOpen(null)}
            className="p-2 sm:p-4"
            // as wide as the screen allows while the 16:9 scene still fits in height
            panelStyle={{ maxWidth: 'min(1440px, calc((100dvh - 8rem) * 16 / 9))' }}
            panelClassName="flex max-h-[calc(100dvh-1rem)] flex-col overflow-hidden rounded-lg border-line bg-surface text-ink sm:max-h-[calc(100dvh-2rem)]"
          >
            <MyLapViewer lap={open} handle={me.handle} onClose={() => setOpen(null)} />
          </Dialog>
        )}
      </AnimatePresence>
    </section>
  );
}

function Tasks({ me }: { me: UserProfile }) {
  return (
    <aside>
      <div className="card sticky top-24 p-5">
        <h3 className="display mb-1 text-2xl">Завдання</h3>
        <p className="mb-5 text-xs text-muted">Виконуй — отримуй XP та підвищуй рейтинг</p>
        <motion.ul variants={stagger(0.06)} initial="hidden" animate="show" className="space-y-3">
          {me.tasks.map((t) => {
            const done = t.progress >= t.goal;
            return (
              <motion.li variants={fadeUp} key={t.id} className={cn('rounded-xl border p-4 transition', done ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-line hover:border-ink/20')}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-widest text-muted">{t.period}</div>
                    <div className="mt-0.5 font-bold">{t.title}</div>
                  </div>
                  <span className={cn('shrink-0 rounded-full px-2 py-0.5 font-mono text-xs font-bold', done ? 'bg-emerald-500 text-on-accent' : 'bg-f1-red/10 text-accent-ink')}>+{t.xp} XP</span>
                </div>
                <p className="mt-1 text-xs text-muted">{t.description}</p>
                <div className="mt-3 flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                    <motion.div className={cn('h-full origin-left rounded-full', done ? 'bg-emerald-500' : 'bg-f1-red')} style={{ width: `${Math.min(1, t.progress / t.goal) * 100}%` }} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 1, delay: 0.3 }} />
                  </div>
                  <span className="font-mono text-xs text-muted">
                    {t.progress}/{t.goal}
                  </span>
                </div>
              </motion.li>
            );
          })}
        </motion.ul>
      </div>
    </aside>
  );
}

type LapView = '3d' | 'analysis';

function MyLapViewer({ lap, handle, onClose }: { lap: UserLap; handle: string; onClose: () => void }) {
  const [view, setView] = useState<LapView>('3d');
  const race = RACES.find((r) => r.round === lap.round)!;
  const style = lapStyle(lap);
  // benchmark = the latest real pole at this venue; mock 2026 pole only if no real data exists
  const real = REAL_LAPS[lap.circuitId];
  const weekend = isCompleted(race) ? generateWeekend(race.round) : undefined;
  const ref = real
    ? { label: `Поул ${real.pole.year}`, code: real.pole.code, lapTime: real.pole.lapTime }
    : { label: `Поул ${SEASON}`, code: weekend?.qualifying[0].driverCode, lapTime: race.poleLapTime };
  const ghosts = real
    ? referenceGhosts(lap.circuitId, { pole: GHOST_POLE, record: GHOST_RECORD })
    : [{ label: ref.label, detail: ref.code, lapTime: ref.lapTime, color: GHOST_POLE }];

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-gradient-to-r from-f1-red/15 via-transparent to-transparent px-4 py-3 sm:px-5">
        <div className="mr-auto min-w-0 text-ink">
          <div className="truncate text-xs font-bold uppercase tracking-[0.2em] text-muted">Hot lap · {CIRCUITS[lap.circuitId].name}</div>
          <div className="display text-3xl">{formatLapTime(lap.lapTime)}</div>
        </div>
        <Segmented
          layoutKey="my-lap-view"
          value={view}
          onChange={setView}
          options={[
            { value: '3d', label: <><Box className="h-3.5 w-3.5" /> 3D-коло</> },
            { value: 'analysis', label: <><Activity className="h-3.5 w-3.5" /> Аналіз</> },
          ]}
        />
        <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full bg-ink/10 text-ink/80 transition hover:bg-f1-red hover:text-on-accent" aria-label="Закрити">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 sm:p-3">
      <AnimatePresence mode="wait">
        <motion.div key={view} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.2 }}>
          {view === '3d' ? (
            <LapSimulator
              circuitId={lap.circuitId}
              title={`${SEASON} ${CIRCUITS[lap.circuitId].location} · My hot lap`}
              runs={[
                { label: 'Твоє коло', detail: handle, lapTime: lap.lapTime, color: MAIN_CAR, style },
                ...ghosts,
              ]}
            />
          ) : (
            <LapAnalysisPanel
              circuitId={lap.circuitId}
              myLapTime={lap.lapTime}
              myStyle={style}
              refLapTime={ref.lapTime}
              refLabel={`${ref.label}${ref.code ? ` · ${ref.code}` : ''} · ${formatLapTime(ref.lapTime)}`}
            />
          )}
        </motion.div>
      </AnimatePresence>
      </div>
    </>
  );
}
