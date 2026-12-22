import { lazy, Suspense } from 'react';
import type { PixelReplayProps } from './PixelReplay';
import { WheelLoader } from '../../shared/ui/WheelLoader';

// loaded only when the replay is shown
const Lazy = lazy(() => import('./PixelReplay'));

export type { PixelReplayProps };

export function PixelReplay(props: PixelReplayProps) {
  return (
    <Suspense fallback={<div className="card grid aspect-video w-full place-items-center"><WheelLoader size="md" label="Завантажуємо реплей…" /></div>}>
      <Lazy {...props} />
    </Suspense>
  );
}
