// The footer under a builder's canvas while a preview plays: the drop strip and controls.
import { failureReasonLabel, nodeName } from '@arena/core';
import type { Replay } from '@arena/replay';

import { Button, Num } from '@/components/ui';
import type { Playback } from '@/lib/use-playback';

export function PreviewFooter({ replay, pb, onEdit }: { replay: Replay; pb: Playback; onEdit: () => void }) {
  return (
    <footer className="flex flex-col gap-2 border-t border-border bg-surface px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
        <span className="font-semibold">Preview · not ranked</span>
        <span className="text-text-muted">
          Score <Num className="text-text">{replay.score}</Num> · tick <Num className="text-text">{pb.tick}</Num>/{pb.last} ·{' '}
          {replay.failure
            ? `✕ Failed at tick ${replay.failure.tick}: ${nodeName(replay.failure.nodeId)} ${failureReasonLabel[replay.failure.reason] ?? ''}`
            : '● Held for the whole run'}
        </span>
      </div>
      <div className="flex h-8 items-end gap-px">
        {pb.drops.map((d, i) => (
          <button key={i} type="button" aria-label={`Jump to tick ${i}`} onClick={() => pb.jump(i)} className={`flex h-8 flex-1 items-end ${i === pb.tick ? 'bg-surface-2' : ''}`}>
            <span className={`w-full ${replay.failure?.tick === i ? 'bg-fail' : d > 0 ? 'bg-warn' : 'bg-flow'}`} style={{ height: `${Math.max(d * 100, 8)}%` }} />
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={pb.toggle}>
          {pb.playing ? 'Pause' : pb.tick >= pb.last ? 'Replay' : 'Play'}
        </Button>
        <Button variant="secondary" onClick={onEdit}>
          Edit design
        </Button>
      </div>
    </footer>
  );
}
