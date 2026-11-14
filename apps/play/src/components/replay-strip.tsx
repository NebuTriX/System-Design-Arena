// One design replaying on its canvas, with a drop timeline to scrub and play
// controls. Chaos banners and the failure moment show only when the result
// carries them, so the same strip shows evidence without giving it away.
import { chaosLabel, fromDesign, nodeName, place, type Design } from '@arena/core';
import { activeEvents, dropSeries, frameAt, peakLinkLoad, type Replay } from '@arena/replay';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';

import { DesignCanvas } from '@/canvas/design-canvas';
import { Button, Num } from '@/components/ui';

const TICK_MS = 120;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function ReplayStrip({ replay, design, className = '' }: { replay: Replay; design: Design; className?: string }) {
  const graph = useMemo(() => place(fromDesign(design)), [design]);
  const peak = useMemo(() => peakLinkLoad(replay), [replay]);
  const drops = useMemo(() => dropSeries(replay), [replay]);
  const last = replay.frames.length - 1;
  const [tick, setTick] = useState(0);
  // Undefined until the player presses play or pause: it then plays on its own,
  // unless they asked for reduced motion.
  const [chosen, setPlaying] = useState<boolean>();
  const playing = (chosen ?? !reducedMotion()) && tick < last;

  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => setTick((t) => Math.min(t + 1, last)), TICK_MS);
    return () => clearInterval(h);
  }, [playing, last]);

  const frame = frameAt(replay, tick);
  const active = activeEvents(replay, tick);
  const chaosIds = new Set(active.flatMap((e) => (e.targetId ? [e.targetId] : [])));
  const jump = (t: number) => {
    setPlaying(false);
    setTick(t);
  };

  return (
    <section className={`flex flex-col overflow-hidden rounded-2xl border border-border bg-surface ${className}`}>
      <div className="flex items-baseline justify-between gap-2 px-4 py-2 text-sm">
        <span>
          <Num>T+{tick}s</Num>
          <span className="text-text-muted">/{last}s</span>
        </span>
        <span className="text-text-muted">
          Offered <Num className="text-text">{frame?.offered ?? 0}</Num>/s · dropped <Num className="text-text">{frame?.dropped ?? 0}</Num> ·{' '}
          <Num className="text-text">{frame?.avgLatencyMs ?? 0}ms</Num>
        </span>
      </div>
      {active.length > 0 && (
        <div aria-live="polite" className="px-4 text-sm font-semibold text-warn">
          ⚡ {active.map((e) => `${chaosLabel[e.kind] ?? 'Chaos'}${e.targetId ? ` on the ${nodeName(e.targetId).toLowerCase()}` : ''}`).join(' · ')}
        </div>
      )}
      <div className="relative min-h-[360px] flex-1">
        <ReactFlowProvider>
          <DesignCanvas
            graph={graph}
            frame={frame}
            peak={peak}
            chaosIds={chaosIds}
            failureId={replay.failure?.tick === tick ? replay.failure.nodeId : undefined}
          />
        </ReactFlowProvider>
      </div>
      <div className="flex flex-col gap-2 border-t border-border p-3">
        <div className="flex h-8 items-end gap-px">
          {drops.map((d, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Jump to second ${i}`}
              onClick={() => jump(i)}
              className={`flex h-8 flex-1 items-end ${i === tick ? 'bg-surface-2' : ''}`}>
              <span className={`w-full ${replay.failure?.tick === i ? 'bg-fail' : d > 0 ? 'bg-warn' : 'bg-flow'}`} style={{ height: `${Math.max(d * 100, 8)}%` }} />
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              if (!playing && tick >= last) setTick(0);
              setPlaying(!playing);
            }}>
            {playing ? 'Pause' : tick >= last ? 'Replay' : 'Play'}
          </Button>
          {replay.failure && (
            <Button variant="secondary" onClick={() => jump(replay.failure!.tick)}>
              Failure moment
            </Button>
          )}
          <span className="ml-auto text-xs text-text-muted">
            <span className="text-flow">■</span> clean · <span className="text-warn">■</span> drops
            {replay.failure && (
              <>
                {' '}
                · <span className="text-fail">■</span> failure
              </>
            )}
          </span>
        </div>
      </div>
    </section>
  );
}
