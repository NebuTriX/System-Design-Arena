// The side panel beside the canvas: a part's settings, a selected link, the
// system-wide resilience settings, or the match brief when nothing is selected.
// Same content as the mobile bottom sheets.
import {
  CLIENT_ID,
  ComponentKind,
  MAX_REPLICAS,
  chaosBlurb,
  chaosLabel,
  hasOutput,
  healthDisplay,
  isBalanced,
  kindBlurb,
  kindLabel,
  linkError,
  nodeCapacity,
  nodeName,
  partSpec,
  shapeLabel,
  tierLabel,
  type Graph,
  type GraphNode,
  type GraphResilience,
  type Prices,
  type Scenario,
  type ScenarioInfo,
} from '@arena/core';
import type { ReplayLinkState, ReplayNodeState } from '@arena/replay';
import type { ReactNode } from 'react';

import { PartIcon } from '@/components/part-icon';
import { TrafficChart } from '@/components/traffic-chart';
import { Button, Num, Stat, Stepper, Toggle } from '@/components/ui';

function Panel({ title, icon, onClose, children }: { title: string; icon?: ReactNode; onClose?: () => void; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 p-4">
      <header className="flex items-center gap-2">
        {icon}
        <h2 className="flex-1 text-base font-semibold">{title}</h2>
        {onClose && (
          <button type="button" aria-label="Close" onClick={onClose} className="h-8 w-8 rounded-lg text-text-muted hover:bg-surface-2 hover:text-text">
            ✕
          </button>
        )}
      </header>
      {children}
    </section>
  );
}

const muted = 'text-sm text-text-muted';

export function PartPanel({
  graph,
  node,
  prices,
  live,
  onReplicas,
  onRemove,
  onConnect,
  onDisconnect,
  onClose,
}: {
  graph: Graph;
  node: GraphNode;
  prices?: Prices;
  live?: ReplayNodeState;
  onReplicas?: (n: number) => void;
  onRemove?: () => void;
  onConnect?: (to: string) => void;
  onDisconnect?: (to: string) => void;
  onClose: () => void;
}) {
  const spec = partSpec(prices, node.kind);
  const isClient = node.id === CLIENT_ID;
  const outgoing = graph.edges.filter((e) => e.from === node.id);
  const targets = graph.nodes.filter((n) => !linkError(graph, node.id, n.id));
  const unbalanced = node.kind === ComponentKind.APP_SERVER && node.replicas > 1 && !isBalanced(graph, node.id);
  const h = live ? healthDisplay[live.health] : undefined;

  return (
    <Panel title={nodeName(node.id)} icon={<PartIcon kind={node.kind} size={20} />} onClose={onClose}>
      <p className={muted}>{kindBlurb[node.kind] ?? kindLabel[node.kind] ?? ''}</p>

      {live && h && (
        <div aria-live="polite" className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2 text-sm">
          <span className={`font-semibold ${h.text}`}>
            {h.symbol} {h.word}
          </span>
          <span className="text-text-muted">
            <Num>{live.load}</Num>/s · <Num>{live.utilPct}%</Num>
            {live.dropped > 0 && (
              <>
                {' '}
                · <Num className="text-fail">{live.dropped}</Num> dropped
              </>
            )}
          </span>
        </div>
      )}

      {!isClient && spec && (
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Capacity" value={`${nodeCapacity(graph, node, prices)}/s`} />
          <Stat label="Latency" value={`${spec.latencyMs} ms`} />
          <Stat label="Cost" value={spec.cost * node.replicas} />
          {spec.hitPct > 0 && <Stat label="Read hits" value={`${spec.hitPct}%`} />}
        </div>
      )}

      {unbalanced && <p className="text-sm font-medium text-warn">▲ No load balancer in front, so each extra replica adds only 70% of a server.</p>}

      {!isClient && onReplicas && (
        <div className="flex items-center justify-between">
          <span className={muted}>
            Replicas · <Num>{spec?.cost ?? 0}</Num> each
          </span>
          <Stepper label={`${nodeName(node.id)} replicas`} value={node.replicas} min={1} max={MAX_REPLICAS} onChange={onReplicas} />
        </div>
      )}

      {onConnect && hasOutput(node.kind) && (
        <div className="flex flex-col gap-1.5">
          <span className={muted}>Sends traffic to</span>
          {outgoing.length === 0 && <span className={muted}>nothing yet</span>}
          <div className="flex flex-wrap gap-1.5">
            {outgoing.map((e) => (
              <Toggle key={e.to} label={`${nodeName(e.to)} ✕`} on onChange={() => onDisconnect?.(e.to)} />
            ))}
          </div>
          {targets.length > 0 && (
            <>
              <span className={muted}>Connect to</span>
              <div className="flex flex-wrap gap-1.5">
                {targets.map((t) => (
                  <Toggle key={t.id} label={`+ ${nodeName(t.id)}`} on={false} onChange={() => onConnect(t.id)} />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {!isClient && onRemove && (
        <Button variant="secondary" onClick={onRemove}>
          Remove part <kbd className="font-mono text-xs text-text-muted">Del</kbd>
        </Button>
      )}
    </Panel>
  );
}

export function LinkPanel({ from, to, live, onRemove, onClose }: { from: string; to: string; live?: ReplayLinkState; onRemove?: () => void; onClose: () => void }) {
  return (
    <Panel title={`${nodeName(from)} → ${nodeName(to)}`} onClose={onClose}>
      {live ? (
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Carried" value={`${live.sent}/s`} />
          {live.shed > 0 && <Stat label="Shed by breaker" value={`${live.shed}/s`} />}
        </div>
      ) : (
        <p className={muted}>Traffic flows this way once the design runs. Preview to see how much.</p>
      )}
      {onRemove && (
        <Button variant="secondary" onClick={onRemove}>
          Remove link <kbd className="font-mono text-xs text-text-muted">Del</kbd>
        </Button>
      )}
    </Panel>
  );
}

const RESILIENCE: { key: keyof GraphResilience; label: string; blurb: string; price: (p?: Prices) => number | undefined }[] = [
  { key: 'failover', label: 'Failover', blurb: 'Crashed servers come back in seconds. A database needs a replica to fail over to.', price: (p) => p?.failover },
  { key: 'retryBackoff', label: 'Retry with backoff', blurb: 'Re-sends half the dropped requests a moment later. Helps with blips, adds load in a storm.', price: (p) => p?.retryBackoff },
  { key: 'circuitBreaker', label: 'Circuit breaker', blurb: 'Stops calling a part that is failing, so callers fail fast instead of piling up.', price: (p) => p?.circuitBreaker },
];

export function SystemPanel({ resilience, prices, onToggle, onClose }: { resilience: GraphResilience; prices?: Prices; onToggle?: (k: keyof GraphResilience) => void; onClose: () => void }) {
  return (
    <Panel title="System settings" onClose={onClose}>
      <p className={muted}>These apply to the whole design.</p>
      {RESILIENCE.map((r) => (
        <div key={r.key} className="flex flex-col items-start gap-1">
          <Toggle label={r.label} price={r.price(prices)} on={resilience[r.key]} onChange={() => onToggle?.(r.key)} disabled={!onToggle} />
          <p className={muted}>{r.blurb}</p>
        </div>
      ))}
    </Panel>
  );
}

/** The match brief beside a builder; `howTo` replaces the free-form canvas help. */
export function MatchPanel({ scenario, info, howTo }: { scenario?: Scenario; info?: ScenarioInfo; howTo?: ReactNode }) {
  return (
    <Panel title={info?.title || 'This match'}>
      {info && (
        <>
          {tierLabel[info.tier] && (
            <span className="self-start rounded-full border border-border px-2 py-0.5 text-xs text-text-muted">{tierLabel[info.tier]}</span>
          )}
          <p className="text-sm leading-relaxed text-text">{info.brief}</p>
        </>
      )}
      {scenario ? (
        <>
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-sm font-semibold">{shapeLabel[scenario.shape]}</div>
            <TrafficChart scenario={scenario} className="my-2" />
            <p className={muted}>
              <Num className="text-text">{scenario.baseRps}</Num> → <Num className="text-text">{scenario.peakRps}</Num> requests/s over{' '}
              <Num className="text-text">{scenario.ticks}</Num> ticks, <Num className="text-text">{scenario.writePct}%</Num> writes
            </p>
          </div>
          {scenario.chaos.map((c) => (
            <div key={c} className="rounded-lg bg-surface-2 p-3">
              <div className="text-sm font-semibold text-warn">⚡ {chaosLabel[c] ?? 'Chaos'}</div>
              <p className={muted}>{chaosBlurb[c] ?? ''}</p>
            </div>
          ))}
        </>
      ) : (
        <p className={muted}>Loading…</p>
      )}
      {howTo ?? (
      <div className="rounded-lg border border-border p-3 text-sm text-text-muted">
        <p className="mb-1 font-semibold text-text">How to build</p>
        <p>Drag parts from the left onto the canvas. Drag from a part&apos;s right dot to another part to link them. Click a part to change it.</p>
        <p className="mt-2">
          <kbd className="font-mono text-xs text-text">⌘K</kbd> add a part · <kbd className="font-mono text-xs text-text">Del</kbd> remove ·{' '}
          <kbd className="font-mono text-xs text-text">Esc</kbd> deselect
        </p>
      </div>
      )}
    </Panel>
  );
}
