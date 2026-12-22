import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Pause, Play, RotateCcw } from 'lucide-react';
import { useTheme } from '../../app/providers/ThemeProvider';
import { SEASON } from '../../shared/mock/season';
import { Segmented } from '../../shared/ui/atoms';
import { StateBlock } from '../../shared/ui/StateBlock';
import { Button } from '../../shared/ui/Button';
import { cn, formatLapTime } from '../../shared/lib/utils';
import { HttpError, OPENF1_CIRCUIT, openF1 } from './data/openf1';
import type { LoadProgress, TrajectoryProvider } from './data/types';
import { EmptyReplayError } from './replay/model';
import { DAY, NIGHT } from './render/palette';
import { CAMERAS, Renderer, type CameraId } from './render/renderer';
import { usePoleLap } from './useReplay';

export interface PixelReplayProps {
  /** circuit id from shared/data/circuits.json */
  circuitId: string;
  /** season to look in first; earlier seasons are used when this circuit has no qualifying yet */
  year?: number;
  autoPlay?: boolean;
  className?: string;
  /** data source; OpenF1 until our Data service serves the same interface */
  provider?: TrajectoryProvider;
}

const RATES = [0.5, 1, 2];
/** Internal canvas width the integer scale aims for (see `fit`). */
const TARGET_W = 400;

const prefersReduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The pole lap of the latest qualifying at a circuit, as a top-down pixel replay. */
export default function PixelReplay({ circuitId, year = SEASON, autoPlay = true, className, provider = openF1 }: PixelReplayProps) {
  // sessions that ended before the widget opened are the ones with data
  const [now] = useState(() => Date.now());
  const pole = usePoleLap(provider, OPENF1_CIRCUIT[circuitId], year, now);
  const data = pole.state.status === 'ready' ? pole.state.data : null;
  const model = data?.model ?? null;

  /* ---------------------------------------------------------- playback */
  const [reduce] = useState(prefersReduced);
  const { theme } = useTheme();
  const palette = theme === 'dark' ? NIGHT : DAY;
  const [playing, setPlaying] = useState(autoPlay && !reduce);
  const [rate, setRate] = useState(1);
  const [camera, setCamera] = useState<CameraId>('close');

  const clock = useRef(0);
  const snap = useRef(true);
  const frameBox = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const seekRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ W: number; H: number; cssW: number; cssH: number } | null>(null);

  // the render loop reads the latest controls without restarting
  const state = useRef({ playing, rate, camera, palette, reduce });
  useEffect(() => {
    state.current = { playing, rate, camera, palette, reduce };
  });

  // integer scaling: the canvas is W × H pixels, each shown as exactly `scale` device pixels
  useEffect(() => {
    const el = frameBox.current;
    if (!el) return;
    const measure = () => {
      const dpr = window.devicePixelRatio || 1;
      const devW = Math.floor(el.clientWidth * dpr);
      const scale = Math.max(1, Math.round(devW / TARGET_W));
      const W = Math.floor(devW / scale);
      const H = Math.round(W * (el.clientWidth < 640 ? 0.75 : 0.5));
      setFit({ W, H, cssW: (W * scale) / dpr, cssH: (H * scale) / dpr });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    clock.current = 0;
    snap.current = true;
  }, [model]);

  // render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!model || !canvas || !fit) return;
    const r = new Renderer(canvas, model, state.current.palette, state.current.reduce);
    r.resize(fit.W, fit.H);
    const k = fit.cssW / fit.W; // css px per canvas px
    let raf = 0;
    let last = performance.now();
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.01 });
    io.observe(canvas);

    const tick = (nowMs: number) => {
      raf = requestAnimationFrame(tick);
      const dtReal = Math.min(0.1, (nowMs - last) / 1000);
      last = nowMs;
      if (!visible || document.hidden) return;
      const s = state.current;
      r.reducedMotion = s.reduce;
      r.setPalette(s.palette);
      let dtClock = 0;
      if (s.playing) {
        dtClock = dtReal * s.rate;
        clock.current = Math.min(model.duration, clock.current + dtClock);
        if (clock.current >= model.duration) setPlaying(false);
      }
      const car = r.render(clock.current, s.camera, dtReal, dtClock, snap.current);
      snap.current = false;
      // DOM readouts: plain writes, no React render per frame
      if (seekRef.current) seekRef.current.value = String(clock.current);
      if (timeRef.current) timeRef.current.textContent = formatLapTime(clock.current, 1);
      if (speedRef.current) speedRef.current.textContent = car.visible ? String(Math.round(car.speed * 3.6)) : '–';
      if (tagRef.current) {
        tagRef.current.style.visibility = car.visible ? 'visible' : 'hidden';
        tagRef.current.style.transform = `translate(${Math.round(car.x * k)}px, ${Math.round((car.y - car.r - 3) * k)}px) translate(-50%, -100%)`;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [model, fit]);

  const seek = useCallback(
    (t: number) => {
      if (!model) return;
      clock.current = Math.max(0, Math.min(model.duration, t));
      snap.current = true;
    },
    [model],
  );
  const togglePlay = useCallback(() => {
    if (model && clock.current >= model.duration - 0.05) seek(0);
    setPlaying((p) => !p);
  }, [model, seek]);
  const cycleRate = () => setRate((r) => RATES[(RATES.indexOf(r) + 1) % RATES.length]);
  const chooseCamera = (c: CameraId) => {
    setCamera(c);
    snap.current = true;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, button')) return;
    const key = e.key;
    if (key === ' ' || key === 'k') togglePlay();
    else if (key === 'ArrowLeft') seek(clock.current - 2);
    else if (key === 'ArrowRight') seek(clock.current + 2);
    else if (key === 'Home') seek(0);
    else if (key === '+' || key === '=') cycleRate();
    else if (key === 'c' || key === 'с') chooseCamera(CAMERAS[(CAMERAS.findIndex((c) => c.id === camera) + 1) % CAMERAS.length].id);
    else return;
    e.preventDefault();
  };

  const error = pole.state.status === 'error' ? pole.state.error : null;
  const progress = pole.state.status === 'loading' ? (pole.state.progress ?? null) : null;

  return (
    <div className={cn('card overflow-hidden', className)}>
      {/* who and how fast */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="h-9 w-1 shrink-0" style={{ background: data?.driver.color ?? 'var(--c-line)' }} />
          <div className="min-w-0">
            <div className="headline truncate text-lg">{data ? data.driver.name : 'Поул'}</div>
            <div className="text-sm text-muted">{data ? `Поул · ${data.meeting.name} ${data.meeting.year}` : 'Найшвидше коло кваліфікації'}</div>
          </div>
        </div>
        {data && (
          <div className="text-right">
            <div className="digits tnum text-2xl">{formatLapTime(data.lap.duration!)}</div>
            <div className="text-xs text-muted">час кола</div>
          </div>
        )}
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-label={
          data
            ? `Поул ${data.driver.name}, ${formatLapTime(data.lap.duration!)}, ${data.meeting.name} ${data.meeting.year}. Пробіл — пауза, стрілки — на 2 секунди, плюс — швидкість, C — камера.`
            : 'Реплей поулу'
        }
        onKeyDown={onKeyDown}
      >
        <div ref={frameBox} className="relative grid min-h-48 place-items-center overflow-hidden bg-f1-dark" style={{ height: fit ? fit.cssH : undefined }}>
          <canvas
            ref={canvasRef}
            width={fit?.W ?? 400}
            height={fit?.H ?? 200}
            aria-hidden
            className={cn('block [image-rendering:pixelated]', !model && 'invisible')}
            style={{ width: fit?.cssW, height: fit?.cssH }}
          />
          {model && data && fit && (
            <>
              {/* label over the car — site type, positioned from the render loop */}
              <div aria-hidden className="pointer-events-none absolute left-0 top-0" style={{ left: `calc(50% - ${fit.cssW / 2}px)`, top: `calc(50% - ${fit.cssH / 2}px)` }}>
                <div ref={tagRef} className="display-narrow absolute left-0 top-0 whitespace-nowrap bg-ink px-1.5 py-0.5 text-sm text-bg" style={{ borderLeft: `3px solid ${data.driver.color}` }}>
                  {data.driver.code}
                </div>
              </div>
              <div aria-hidden className="pointer-events-none absolute left-3 top-3 bg-f1-dark/80 px-2 py-1 text-f1-light">
                <span ref={speedRef} className="digits tnum text-xl">–</span>
                <span className="ml-1 text-xs">км/год</span>
              </div>
            </>
          )}
          {!model && (
            <div className="absolute inset-0 grid place-items-center p-4">
              {error ? (
                <StateBlock
                  kind={error instanceof EmptyReplayError ? 'empty' : 'error'}
                  title={error instanceof EmptyReplayError ? 'Поулу для цієї траси ще немає' : 'Не вдалося завантажити дані OpenF1'}
                  description={describeError(error)}
                  action={error instanceof EmptyReplayError ? undefined : <Button variant="secondary" onClick={pole.retry}>Спробувати ще раз</Button>}
                  className="max-w-md"
                />
              ) : (
                <LoadingPlate progress={progress} />
              )}
            </div>
          )}
        </div>

        {/* playback */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-2 py-1 sm:px-3">
          <IconBtn label={playing ? 'Поставити на паузу' : 'Відтворити'} kbd="Пробіл" onClick={togglePlay} disabled={!model}>
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </IconBtn>
          <IconBtn label="Почати спочатку" kbd="Home" onClick={() => seek(0)} disabled={!model}>
            <RotateCcw className="h-4 w-4" />
          </IconBtn>
          <label className="flex min-w-40 flex-1 items-center gap-2">
            <span className="sr-only">Перемотати коло</span>
            <input
              ref={seekRef}
              type="range"
              min={0}
              max={model?.duration ?? 1}
              step={0.1}
              defaultValue={0}
              disabled={!model}
              onChange={(e) => seek(Number(e.target.value))}
              className="h-11 w-full cursor-pointer accent-[var(--c-accent)]"
            />
            <span ref={timeRef} className="digits tnum w-16 text-right text-sm">
              0:00.0
            </span>
          </label>
          <div className="flex items-center gap-x-3">
            <IconBtn label="Змінити швидкість" kbd="+" onClick={cycleRate}>
              <span className="digits tnum text-sm">{rate}×</span>
            </IconBtn>
            <Segmented layoutKey="replay-cam" value={camera} onChange={chooseCamera} options={CAMERAS.map((c) => ({ value: c.id, label: c.label }))} />
            <IconBtn label="Розгорнути на весь екран" edge="end" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : frameBox.current?.requestFullscreen())}>
              <Maximize2 className="h-4 w-4" />
            </IconBtn>
          </div>
        </div>
      </div>

      <p className="border-t border-line px-4 py-2 text-xs text-muted">
        Позиції — OpenF1: точні вздовж кола (де і коли був болід), але прив’язані до однієї лінії траси — лінію в повороті (апекс, вихід) ці дані не показують. Ширина траси умовна, 12 м.
      </p>
    </div>
  );
}

function LoadingPlate({ progress }: { progress: LoadProgress | null }) {
  const share = progress && progress.total ? progress.done / progress.total : 0;
  return (
    <div role="status" aria-live="polite" className="w-64 text-center text-sm text-f1-light">
      <div>{progress ? `${progress.label}: ${progress.done} з ${progress.total}` : 'Завантаження даних OpenF1'}</div>
      <div className="mt-2 h-1.5 bg-white/15">
        <div className="h-full origin-left bg-accent transition-transform duration-200" style={{ transform: `scaleX(${share})` }} />
      </div>
    </div>
  );
}

/** Square icon button with a real tooltip (hover and keyboard focus) that repeats aria-label and the shortcut. */
function IconBtn({ children, label, kbd, edge = 'start', onClick, disabled }: { children: React.ReactNode; label: string; kbd?: string; edge?: 'start' | 'end'; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts={kbd === 'Пробіл' ? 'Space' : kbd}
      onClick={onClick}
      disabled={disabled}
      className="group relative grid h-11 w-11 shrink-0 place-items-center text-ink transition-colors hover:bg-surface-2 disabled:opacity-40"
    >
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute bottom-full z-20 mb-1 hidden items-center gap-1.5 whitespace-nowrap border border-line bg-surface px-2 py-1 text-xs text-ink group-focus-visible:flex [@media(hover:hover)]:group-hover:flex',
          edge === 'end' ? 'right-0' : 'left-0',
        )}
      >
        {label}
        {kbd && <kbd className="border border-line px-1 text-xs text-muted">{kbd}</kbd>}
      </span>
    </button>
  );
}

function describeError(e: unknown) {
  if (e instanceof EmptyReplayError) return e.message;
  if (e instanceof HttpError && e.status === 429) return e.message;
  if (e instanceof HttpError) return `${e.message}. Перевірте з’єднання й повторіть.`;
  if (e instanceof TypeError) return 'Немає з’єднання з api.openf1.org. Перевірте мережу й повторіть.';
  return 'Дані прийшли в неочікуваному форматі. Повторіть спробу.';
}
