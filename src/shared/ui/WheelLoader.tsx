/* eslint-disable react-refresh/only-export-components */
import { useEffect, useId, useState, type CSSProperties } from 'react';
import { cn } from '../lib/utils';

/** Not shown at all when loading finishes sooner than this — no flash on fast loads. */
export const LOADER_SHOW_DELAY_MS = 300;
/** Once shown, the loader stays at least this long — no blink when data lands right after it appears. */
export const LOADER_MIN_VISIBLE_MS = 400;

export type Compound = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';
export type WheelLoaderSize = 'sm' | 'md' | 'lg';

/** Sidewall band colours. Soft is the site accent (F1 red), so the default sits in the palette. */
export const COMPOUND_BAND: Record<Compound, string> = {
  soft: 'var(--c-accent)',
  medium: '#f2c40c',
  hard: '#f4f4f1',
  inter: '#2fae4e',
  wet: '#1f73d1',
};

export interface WheelLoaderProps {
  size?: WheelLoaderSize;
  compound?: Compound;
  /** Visible text under the wheel; without it "Завантаження…" is read by screen readers only. */
  label?: string;
  /** Covers the viewport (page transitions, first load). */
  fullscreen?: boolean;
  /** Delay before the wheel becomes visible, ms. 0 = at once (buttons that already show their own state). */
  delay?: number;
  /** Purely visual: no role/status text. For a control that already announces itself (aria-busy button). */
  decorative?: boolean;
  className?: string;
}

/* Smoke puffs: start at the back of the contact patch, grow, rise, drift back and dissolve.
   Different lifetimes, paths and sizes so the trail never reads as one repeated frame. */
const PUFFS = [
  { d: 1.6, delay: 0, dx: -64, dy: -22, s: 2.3, o: 0.62, x: 0 },
  { d: 1.9, delay: -0.45, dx: -80, dy: -34, s: 2.7, o: 0.5, x: -3 },
  { d: 1.35, delay: -0.85, dx: -50, dy: -16, s: 2.0, o: 0.68, x: 2 },
  { d: 2.2, delay: -1.2, dx: -88, dy: -40, s: 3.1, o: 0.42, x: -5 },
  { d: 1.7, delay: -1.5, dx: -70, dy: -26, s: 2.5, o: 0.56, x: 1 },
  { d: 1.5, delay: -0.2, dx: -58, dy: -12, s: 1.9, o: 0.55, x: -2 },
  { d: 2.0, delay: -0.65, dx: -76, dy: -30, s: 2.8, o: 0.46, x: -1 },
  { d: 1.45, delay: -1.05, dx: -44, dy: -20, s: 2.1, o: 0.6, x: 3 },
];

// wheel geometry (viewBox units): an 18" F1 wheel — rim ≈ 63 % of the tyre's diameter, tall flat sidewall
const CX = 104, CY = 50, R_TYRE = 34, R_BAND = 28.6, R_RIM = 21.6, R_COVER = 20;
const GROUND = CY + R_TYRE; // 84

const PX: Record<WheelLoaderSize, number> = { sm: 18, md: 104, lg: 168 };

/**
 * The site's loader: an F1 wheel seen from the side, spinning on a strip of asphalt that runs back,
 * with soft smoke puffs trailing from the contact patch. SVG + CSS keyframes only — every animated
 * property is transform or opacity (styles: `.wheel-loader` in index.css).
 *
 * `sm` is the bare spinning wheel for buttons and table rows (no ground, no smoke — too small to
 * read). Under prefers-reduced-motion the wheel stands still, the smoke is gone and the whole
 * loader gently pulses in opacity.
 */
export function WheelLoader({ size = 'md', compound = 'soft', label, fullscreen, delay = LOADER_SHOW_DELAY_MS, decorative, className }: WheelLoaderProps) {
  const [shown, setShown] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return;
    const t = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(t);
  }, [delay]);

  const uid = useId().replace(/:/g, '');
  const bare = size === 'sm';
  const width = PX[size];
  const text = label ?? 'Завантаження…';

  const svg = (
    <svg
      aria-hidden
      focusable="false"
      className="wl-svg block shrink-0 overflow-visible"
      width={width}
      height={bare ? width : Math.round(width * 0.625)}
      viewBox={bare ? `${CX - R_TYRE - 1} ${CY - R_TYRE - 1} ${2 * R_TYRE + 2} ${2 * R_TYRE + 2}` : '0 0 160 100'}
      style={{ '--wl-band': COMPOUND_BAND[compound] } as CSSProperties}
    >
      <defs>
        <radialGradient id={`wl-puff-${uid}`}>
          <stop offset="0" stopColor="var(--wl-smoke)" stopOpacity="0.9" />
          <stop offset="0.55" stopColor="var(--wl-smoke)" stopOpacity="0.45" />
          <stop offset="1" stopColor="var(--wl-smoke)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`wl-fade-${uid}`} x1="0" x2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.35" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.92" stopColor="#fff" stopOpacity="1" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`wl-mask-${uid}`} maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="100">
          <rect x="0" y="0" width="160" height="100" fill={`url(#wl-fade-${uid})`} />
        </mask>
      </defs>

      {!bare && (
        <>
          {/* asphalt: a strip with lane marks running back under the wheel */}
          <g mask={`url(#wl-mask-${uid})`}>
            <rect x="0" y={GROUND} width="160" height="3" fill="var(--wl-asphalt)" />
            <g className="wl-ground">
              {Array.from({ length: 9 }, (_, i) => (
                <rect key={i} x={i * 24} y={GROUND + 6} width="12" height="1.5" rx="0.75" fill="var(--wl-mark)" />
              ))}
            </g>
          </g>
          <ellipse cx={CX} cy={GROUND + 0.5} rx="26" ry="2.2" fill="var(--c-shadow)" />
          {/* smoke, behind the wheel */}
          <g className="wl-smoke">
            {PUFFS.map((p, i) => (
              <circle
                key={i}
                className="wl-puff"
                cx={CX - 14 + p.x}
                cy={GROUND - 6}
                r="10"
                fill={`url(#wl-puff-${uid})`}
                style={{ '--d': `${p.d}s`, '--delay': `${p.delay}s`, '--dx': `${p.dx}px`, '--dy': `${p.dy}px`, '--s': p.s, '--o': p.o } as CSSProperties}
              />
            ))}
          </g>
        </>
      )}

      {/* tyre: slick, no tread pattern */}
      <circle cx={CX} cy={CY} r={R_TYRE} fill="var(--wl-tyre)" />
      <circle cx={CX} cy={CY} r={R_TYRE - 0.6} fill="none" stroke="var(--wl-tyre-edge)" strokeWidth="1.2" />
      <g className="wl-spin">
        {/* full-size invisible disc: keeps the group's box centred on the axle, so it spins without wobble */}
        <circle cx={CX} cy={CY} r={R_TYRE} fill="transparent" />
        {/* sidewall: compound band, moulding ticks (they show the spin) */}
        <circle cx={CX} cy={CY} r={R_BAND} fill="none" stroke="var(--wl-band)" strokeWidth="2.4" />
        {[0, 72, 144, 216, 288].map((a) => (
          <rect key={a} x={CX - 0.9} y={CY - R_TYRE + 2.6} width="1.8" height="2.4" rx="0.4" fill="var(--wl-sidewall-mark)" transform={`rotate(${a} ${CX} ${CY})`} />
        ))}
        {/* rim lip and wheel cover */}
        <circle cx={CX} cy={CY} r={R_RIM} fill="var(--wl-rim)" />
        <circle cx={CX} cy={CY} r={R_COVER} fill="var(--wl-cover)" />
        {/* aero detail on the cover: three swept slots — asymmetric, so the rotation reads */}
        {[0, 120, 240].map((a) => (
          <path
            key={a}
            d={`M ${CX + 7} ${CY - 15.5} A 16 16 0 0 1 ${CX + 15.2} ${CY - 6}`}
            fill="none"
            stroke="var(--wl-cover-slot)"
            strokeWidth="2.6"
            strokeLinecap="round"
            transform={`rotate(${a} ${CX} ${CY})`}
          />
        ))}
        <circle cx={CX} cy={CY} r="11" fill="none" stroke="var(--wl-cover-slot)" strokeWidth="0.8" opacity="0.6" />
        {/* centre nut with drive pegs */}
        {[0, 72, 144, 216, 288].map((a) => (
          <circle key={a} cx={CX} cy={CY - 7.6} r="1.2" fill="var(--wl-cover-slot)" transform={`rotate(${a} ${CX} ${CY})`} />
        ))}
        <circle cx={CX} cy={CY} r="5" fill="var(--wl-nut)" />
        <rect x={CX - 1} y={CY - 4.6} width="2" height="3" rx="0.6" fill="var(--wl-band)" />
      </g>
      {/* light from the top-left — stays put while the wheel turns */}
      <path d={`M ${CX - 26} ${CY - 18} A ${R_TYRE - 3} ${R_TYRE - 3} 0 0 1 ${CX + 6} ${CY - R_TYRE + 3.2}`} fill="none" stroke="var(--wl-glint)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );

  if (decorative) {
    return (
      <span aria-hidden className={cn('wheel-loader inline-flex transition-opacity duration-200', shown ? 'opacity-100' : 'opacity-0', className)}>
        {svg}
      </span>
    );
  }

  const body = (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'wheel-loader inline-flex flex-col items-center gap-3 transition-opacity duration-200',
        shown ? 'opacity-100' : 'opacity-0',
        !fullscreen && className,
      )}
    >
      {svg}
      {label && !bare ? <span className={cn('text-muted', size === 'lg' ? 'text-base' : 'text-sm')}>{label}</span> : <span className="sr-only">{text}</span>}
    </div>
  );

  if (fullscreen) {
    return <div className={cn('fixed inset-0 z-50 grid place-items-center bg-bg/90', className)}>{body}</div>;
  }
  return body;
}

/** A whole page's first data load: the large wheel centred in the content area (header stays usable). */
export function PageLoader({ label }: { label?: string }) {
  return (
    <div className="grid min-h-[60vh] place-items-center px-4">
      <WheelLoader size="lg" label={label} />
    </div>
  );
}

/**
 * Show/hide timing for a loader that replaces content:
 *  - loading shorter than LOADER_SHOW_DELAY_MS: returns `loading` (the WheelLoader stays invisible
 *    during its own delay, so nothing flashes);
 *  - once the loader has been visible, it is kept for at least LOADER_MIN_VISIBLE_MS.
 * Usage: `const busy = useLoaderGate(!data); if (busy) return <WheelLoader />;`
 */
export function useLoaderGate(loading: boolean) {
  const [shownAt, setShownAt] = useState<number | null>(null);
  useEffect(() => {
    if (loading) {
      if (shownAt !== null) return;
      const t = setTimeout(() => setShownAt(performance.now()), LOADER_SHOW_DELAY_MS);
      return () => clearTimeout(t);
    }
    if (shownAt === null) return;
    const left = Math.max(0, LOADER_MIN_VISIBLE_MS - (performance.now() - shownAt));
    const t = setTimeout(() => setShownAt(null), left);
    return () => clearTimeout(t);
  }, [loading, shownAt]);
  return loading || shownAt !== null;
}
