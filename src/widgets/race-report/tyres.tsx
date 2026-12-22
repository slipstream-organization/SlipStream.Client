/* eslint-disable react-refresh/only-export-components */
import type { Stint, TyreCompound } from '../../shared/model/types';
import { cn } from '../../shared/lib/utils';

interface Tyre {
  name: string;
  letter: string;
  bg: string;
  fg: string;
}

/** Pirelli compound colours — a domain convention, the same in both themes. */
export const TYRE: Record<TyreCompound, Tyre> = {
  SOFT: { name: 'Soft', letter: 'S', bg: '#e10600', fg: '#ffffff' },
  MEDIUM: { name: 'Medium', letter: 'M', bg: '#f5c518', fg: '#111111' },
  HARD: { name: 'Hard', letter: 'H', bg: '#ececec', fg: '#111111' },
  INTERMEDIATE: { name: 'Intermediate', letter: 'I', bg: '#43b02a', fg: '#ffffff' },
  WET: { name: 'Wet', letter: 'W', bg: '#0067ad', fg: '#ffffff' },
};

const UNKNOWN_TYRE: Tyre = { name: 'Невідомий склад', letter: '?', bg: '#8a8d94', fg: '#ffffff' };

export const tyreOf = (compound: string): Tyre => TYRE[compound.toUpperCase() as TyreCompound] ?? UNKNOWN_TYRE;

/** One driver's stints as a bar across the race distance; each segment labelled with its compound. */
export function StintBar({ stints, laps, className, labels = true }: { stints: Stint[]; laps: number; className?: string; labels?: boolean }) {
  return (
    <div className={cn('relative h-5 w-full', className)} role="img" aria-label={stints.map((s) => `${tyreOf(s.compound).name}, кола ${s.fromLap}–${s.toLap}`).join('; ')}>
      {stints.map((s) => (
        <span
          key={s.fromLap}
          className="absolute inset-y-0 flex items-center justify-center overflow-hidden rounded-[2px] text-[0.75rem] font-bold leading-none shadow-[inset_0_0_0_1px_rgba(0,0,0,0.12)]"
          style={{
            left: `calc(${((s.fromLap - 1) / laps) * 100}% + 1px)`,
            width: `calc(${((s.toLap - s.fromLap + 1) / laps) * 100}% - 2px)`,
            background: tyreOf(s.compound).bg,
            color: tyreOf(s.compound).fg,
          }}
        >
          {labels && s.toLap - s.fromLap >= 3 ? tyreOf(s.compound).letter : ''}
        </span>
      ))}
    </div>
  );
}
