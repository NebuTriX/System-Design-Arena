// The run, replayed on the board: traffic down the wires, health on every part,
// chaos banners as events land, the moment it broke, and a strip of requests
// lost each second. Under reduced motion it jumps to the end.
import { useCallback, useEffect, useState } from 'react';
import type { SimResult, Slots } from '@arena/core';
import { Board } from './board';
import { Num } from './ui';

export const TICK_MS = 90;

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The current tick of a playback that runs once (or loops) at `ms` per tick. */
export function usePlayback(result: SimResult | undefined, { ms = TICK_MS, loop = false, hold = 0, onDone }: { ms?: number; loop?: boolean; hold?: number; onDone?: () => void } = {}) {
  const last = Math.max((result?.ticks.length ?? 1) - 1, 0);
  const [t, setT] = useState(() => (reducedMotion() ? last : 0));
  useEffect(() => setT(reducedMotion() ? last : 0), [result, last]);
  useEffect(() => {
    if (!result) return;
    if (t >= last) {
      if (loop && !reducedMotion()) {
        const id = window.setTimeout(() => setT(0), hold);
        return () => window.clearTimeout(id);
      }
      onDone?.();
      return;
    }
    // Hold briefly on the moment it broke so it lands.
    const breakHere = result.failure && t === result.failure.tick;
    const id = window.setTimeout(() => setT((x) => x + 1), breakHere ? ms * 8 : ms);
    return () => window.clearTimeout(id);
  }, [t, last, loop, hold, ms, result, onDone]);
  return t;
}

export function Replay({ slots, result, writePct, onDone }: { slots: Slots; result: SimResult; writePct?: number; onDone?: () => void }) {
  // Stay on the last second a moment, longer when it held, so the ending lands.
  const [ended, setEnded] = useState(false);
  const end = useCallback(() => setEnded(true), []);
  useEffect(() => {
    if (!ended || !onDone) return;
    const id = window.setTimeout(onDone, reducedMotion() ? 0 : result.failure ? 700 : 1600);
    return () => window.clearTimeout(id);
  }, [ended, onDone, result.failure]);
  const t = usePlayback(result, { onDone: end });
  const last = Math.max(result.ticks.length - 1, 0);
  const peak = Math.max(1, ...result.ticks.map((k) => k.dropped));
  return (
    <section aria-label="Replay" className="flex flex-col gap-2">
      <Board slots={slots} play={{ result, t }} writePct={writePct} />
      <div className="flex h-8 items-end gap-px" aria-label="Requests lost each second" role="img">
        {result.ticks.map((k, i) => (
          <div
            key={i}
            className={`flex-1 rounded-t-sm transition-colors duration-fast ${i <= t ? (k.dropped > 0 ? 'bg-fail' : 'bg-ok/60') : 'bg-border'}`}
            style={{ height: `${3 + Math.round((k.dropped / peak) * 28)}px` }}
          />
        ))}
      </div>
      <p className="text-xs text-text-muted">
        Second <Num>{t + 1}</Num> of <Num>{last + 1}</Num>
      </p>
    </section>
  );
}
