import { lazy, Suspense } from 'react';
import type { LapSimulatorProps } from './LapSimulator';
import { WheelLoader } from '../../shared/ui/WheelLoader';

// three.js is heavy — load the simulator only when it is actually shown
const LazySimulator = lazy(() => import('./LapSimulator'));

export function LapSimulator(props: LapSimulatorProps) {
  return (
    <Suspense
      fallback={
        <div className="grid aspect-[4/5] w-full place-items-center rounded-xl bg-surface-2 sm:aspect-video">
          <WheelLoader size="md" label="Завантажуємо симулятор…" />
        </div>
      }
    >
      <LazySimulator {...props} />
    </Suspense>
  );
}
