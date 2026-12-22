import { useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { motion } from 'motion/react';
import type { NeutralisationKind, RaceReport } from '../../shared/model/types';
import { driverDisplay, type DriverDisplay } from '../../shared/api/standings';
import { cn } from '../../shared/lib/utils';
import { dim, useFocus } from './focus';

/** Name and colour of every driver in the order, with the team they raced for (drivers the roster does not know included). */
function useDrivers(order: string[], teams: Record<string, string | undefined>) {
  return useMemo(() => {
    const info: Record<string, DriverDisplay> = {};
    // second driver of each team gets a dashed line, as on TV lap charts
    const dashed = new Set<string>();
    const seen = new Set<string>();
    for (const c of order) {
      const d = driverDisplay({ id: c, teamId: teams[c] });
      info[c] = d;
      const team = d.teamId ?? d.teamName;
      if (!team) continue;
      if (seen.has(team)) dashed.add(c);
      else seen.add(team);
    }
    return { info, dashed };
  }, [order, teams]);
}

/** Neutralisation bands differ by pattern and label, not only by colour: SC solid, VSC hatched, red flag red. */
const BAND: Record<NeutralisationKind, { label: string; title: string; style: CSSProperties }> = {
  sc: {
    label: 'SC',
    title: 'Safety Car',
    style: { background: 'color-mix(in srgb, var(--c-warning) 16%, transparent)' },
  },
  vsc: {
    label: 'VSC',
    title: 'Віртуальний Safety Car',
    style: {
      background:
        'repeating-linear-gradient(135deg, color-mix(in srgb, var(--c-warning) 22%, transparent) 0 4px, transparent 4px 9px)',
    },
  },
  red: {
    label: 'RED',
    title: 'Червоний прапор',
    style: { background: 'color-mix(in srgb, var(--c-accent) 18%, transparent)' },
  },
};

/**
 * Positions of every driver lap by lap — the race in one picture.
 * Lines in team colours, the winner (or the focused driver) bold; safety-car laps shaded.
 * Hover picks the driver under the pointer, click pins; the finish labels are buttons for keyboard use.
 */
export function LapChart({
  report,
  order,
  teams = {},
  retired = new Set<string>(),
  className,
}: {
  report: RaceReport;
  order: string[];
  teams?: Record<string, string | undefined>;
  /** classified as not finished (from the results' status); a lapped finisher is not retired */
  retired?: Set<string>;
  className?: string;
}) {
  const { active, pinned, hover, toggle } = useFocus();
  const { info, dashed } = useDrivers(order, teams);
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ lap: number; code: string; pos: number } | null>(null);
  const N = report.laps;
  const P = order.length;
  const winner = order[0];
  const lead = active ?? winner;

  const x = (lap: number) => (lap / N) * 1000;
  const y = (pos: number) => ((pos - 0.5) / P) * 1000;

  const paths = useMemo(
    () =>
      Object.fromEntries(
        order.map((c) => {
          const pos = report.positions[c];
          let d = '';
          let pen = false;
          pos.forEach((p, lap) => {
            if (p === null) return void (pen = false);
            d += `${pen ? 'L' : 'M'}${x(lap).toFixed(1)},${y(p).toFixed(1)}`;
            pen = true;
          });
          return [c, d];
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [report, order],
  );

  // where each line ends: the last lap the driver completed and the position there
  const finish = (c: string) => {
    const pos = report.positions[c];
    const last = pos.length - 1 - [...pos].reverse().findIndex((p) => p !== null);
    return { lap: last, pos: pos[last]!, retired: retired.has(c) };
  };

  // label rows on the right: finishers in on-track order (more laps first, then position), retirements after
  const rows = useMemo(() => {
    const end = (c: string) => {
      const pos = report.positions[c];
      const lap = pos.length - 1 - [...pos].reverse().findIndex((p) => p !== null);
      return { lap, pos: pos[lap] ?? Infinity };
    };
    const running = order.filter((c) => !retired.has(c)).sort((a, b) => end(b).lap - end(a).lap || end(a).pos - end(b).pos);
    const out = order.filter((c) => retired.has(c));
    return Object.fromEntries([...running, ...out].map((c, i) => [c, i + 1]));
  }, [report, order, retired]);

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = box.current!.getBoundingClientRect();
    const lap = Math.max(0, Math.min(N, Math.round(((e.clientX - r.left) / r.width) * N)));
    const pos = Math.max(1, Math.min(P, Math.ceil(((e.clientY - r.top) / r.height) * P)));
    const code = order.find((c) => report.positions[c][lap] === pos);
    if (!code) return;
    setCursor({ lap, code, pos });
    hover(code);
  };
  const onLeave = () => {
    setCursor(null);
    hover(null);
  };

  const ticks = Array.from({ length: Math.floor(N / 10) }, (_, i) => (i + 1) * 10);

  return (
    <figure className={cn('select-none', className)} aria-label={`Позиції пілотів по колах, ${N} кіл`}>
      <div className="grid grid-cols-[1fr_4.25rem] gap-x-2 sm:grid-cols-[2.25rem_1fr_4.75rem]">
        {/* grid order */}
        <div className="relative hidden sm:block" aria-hidden>
          {order.map((c) => (
            <span
              key={c}
              className="absolute right-0 -translate-y-1/2 text-[0.75rem] font-semibold tnum transition-opacity duration-150"
              style={{ top: `${(y(report.positions[c][0]!) / 10).toFixed(2)}%`, opacity: dim(active, c, 0.3) }}
            >
              {c}
            </span>
          ))}
        </div>

        {/* the chart */}
        <div
          ref={box}
          className="relative h-[300px] cursor-crosshair touch-none sm:h-[400px] lg:h-[460px]"
          onPointerMove={onMove}
          onPointerLeave={onLeave}
          onClick={() => cursor && toggle(cursor.code)}
        >
          {/* safety car / VSC bands */}
          {report.neutralisations.map((n) => (
            <div
              key={`${n.kind}-${n.fromLap}`}
              title={`${BAND[n.kind].title}, кола ${n.fromLap}–${n.toLap}`}
              className="absolute inset-y-0"
              style={{ ...BAND[n.kind].style, left: `${(x(n.fromLap - 1) / 10).toFixed(2)}%`, width: `${((x(n.toLap) - x(n.fromLap - 1)) / 10).toFixed(2)}%` }}
            >
              <span className={cn('absolute -top-6 left-1 text-xs font-semibold', n.kind === 'red' ? 'text-accent-ink' : 'text-muted')}>{BAND[n.kind].label}</span>
            </div>
          ))}
          {/* lap ticks */}
          {ticks.map((t) => (
            <div key={t} className="absolute inset-y-0 w-px bg-line" style={{ left: `${(x(t) / 10).toFixed(2)}%` }} aria-hidden />
          ))}

          <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            <defs>
              <clipPath id="lapchart-reveal">
                <motion.rect
                  x="-20"
                  y="-20"
                  width="1040"
                  height="1040"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1], delay: 0.1 }}
                  style={{ transformBox: 'fill-box', transformOrigin: 'left center' }}
                />
              </clipPath>
            </defs>
            <g clipPath="url(#lapchart-reveal)">
              {/* quiet lines first, the highlighted one last so it sits on top */}
              {[...order.filter((c) => c !== lead), lead].map((c) => {
                const on = c === lead;
                return (
                  <path
                    key={c}
                    d={paths[c]}
                    fill="none"
                    stroke={info[c].color}
                    strokeWidth={on ? 3.5 : 1.6}
                    strokeDasharray={dashed.has(c) && !on ? '7 4' : undefined}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    style={{ opacity: on ? 1 : active ? 0.12 : 0.45, transition: 'opacity 150ms ease-out' }}
                  />
                );
              })}
              {/* pit stops of the highlighted driver */}
              {report.pitStops
                .filter((p) => p.driverCode === lead)
                .map((p) => {
                  const pos = report.positions[lead][p.lap];
                  return pos ? <path key={p.lap} d={`M${x(p.lap)},${y(pos) - 14}V${y(pos) + 14}`} stroke="var(--c-ink)" strokeWidth={2} vectorEffect="non-scaling-stroke" /> : null;
                })}
            </g>
            {cursor && <path d={`M${x(cursor.lap)},0V1000`} stroke="var(--c-ink)" strokeOpacity={0.35} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
          </svg>

          {/* retirements */}
          {order
            .filter((c) => finish(c).retired)
            .map((c) => {
              const f = finish(c);
              return (
                <span
                  key={c}
                  aria-hidden
                  className="absolute -translate-x-1/2 -translate-y-1/2 text-sm font-bold leading-none text-accent-ink transition-opacity duration-150"
                  style={{ left: `${(x(f.lap) / 10).toFixed(2)}%`, top: `${(y(f.pos) / 10).toFixed(2)}%`, opacity: dim(active, c, 0.3) }}
                >
                  ×
                </span>
              );
            })}

          {/* readout */}
          {cursor && (
            <div aria-live="polite" className="pointer-events-none absolute right-0 top-0 rounded-sm bg-surface/90 px-2 py-1 text-sm tnum shadow-[0_0_0_1px_var(--c-line)]">
              Коло {cursor.lap} · <b>{info[cursor.code]?.lastName ?? cursor.code}</b> P{cursor.pos}
            </div>
          )}
        </div>

        {/* finish order — buttons: hover previews, click pins */}
        <div className="relative">
          {order.map((c) => {
            const f = finish(c);
            const d = info[c];
            const row = rows[c];
            return (
              <button
                key={c}
                type="button"
                aria-pressed={pinned === c}
                aria-label={`${d.firstName} ${d.lastName}, ${f.retired ? 'не фінішував' : `P${f.pos}`}`}
                onMouseEnter={() => hover(c)}
                onMouseLeave={() => hover(null)}
                onFocus={() => hover(c)}
                onBlur={() => hover(null)}
                onClick={() => toggle(c)}
                className={cn(
                  'absolute left-0 flex w-full -translate-y-1/2 items-center gap-1.5 rounded-sm px-1 text-left text-[0.75rem] font-semibold tnum transition-opacity duration-150',
                  pinned === c && 'bg-surface-2',
                )}
                style={{ top: `${(((row - 0.5) / P) * 100).toFixed(2)}%`, opacity: dim(active, c, 0.3) }}
              >
                <span aria-hidden className="h-3 w-1 shrink-0" style={{ background: d.color }} />
                <span>{c}</span>
                <span className="ml-auto text-muted">{f.retired ? 'DNF' : f.pos}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* lap axis */}
      <div className="grid grid-cols-[1fr_4.25rem] gap-x-2 sm:grid-cols-[2.25rem_1fr_4.75rem]">
        <span className="hidden sm:block" />
        <div className="relative mt-1 h-5 text-xs text-muted tnum" aria-hidden>
          <span className="absolute left-0">Старт</span>
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2" style={{ left: `${(x(t) / 10).toFixed(2)}%` }}>
              {t}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
