// Playback of a preview run on the builder's canvas. Shared by Blitz and Quick Build.
import { activeEvents, buildReplay, dropSeries, frameAt, peakLinkLoad, type Replay } from '@arena/replay';
import { useEffect, useMemo, useState } from 'react';

const PREVIEW_MS = 5000;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function usePlayback(replay: Replay | undefined) {
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const peak = useMemo(() => (replay ? peakLinkLoad(replay) : 0), [replay]);
  const last = replay ? replay.frames.length - 1 : 0;
  const frame = replay ? frameAt(replay, tick) : undefined;
  const drops = useMemo(() => (replay ? dropSeries(replay) : []), [replay]);
  const active = useMemo(() => (replay ? activeEvents(replay, tick) : []), [replay, tick]);
  const chaosIds = useMemo(() => new Set(active.flatMap((e) => (e.targetId ? [e.targetId] : []))), [active]);
  // Where playback rests when it ends: the failure, or the worst moment.
  const worst = useMemo(() => {
    if (!replay) return 0;
    if (replay.failure) return replay.failure.tick;
    let best = 0;
    drops.forEach((d, i) => {
      if (d > (drops[best] ?? 0)) best = i;
    });
    return best;
  }, [replay, drops]);

  useEffect(() => {
    if (!playing || !replay) return;
    const h = setInterval(
      () =>
        setTick((t) => {
          if (t >= last) {
            setPlaying(false);
            return worst;
          }
          return t + 1;
        }),
      Math.max(PREVIEW_MS / Math.max(last, 1), 16),
    );
    return () => clearInterval(h);
  }, [playing, replay, last, worst]);

  return {
    tick,
    playing,
    peak,
    last,
    frame,
    drops,
    active,
    chaosIds,
    failureId: replay?.failure?.tick === tick ? replay.failure.nodeId : undefined,
    /** Starts a fresh run from the top, or shows the failure at once under reduced motion. */
    start(result: Parameters<typeof buildReplay>[0] | undefined) {
      const reduce = reducedMotion();
      setTick(reduce && result ? (buildReplay(result).failure?.tick ?? 0) : 0);
      setPlaying(!reduce);
    },
    stop: () => setPlaying(false),
    toggle() {
      if (!playing && tick >= last) setTick(0);
      setPlaying((p) => !p);
    },
    jump(t: number) {
      setPlaying(false);
      setTick(t);
    },
  };
}

export type Playback = ReturnType<typeof usePlayback>;
