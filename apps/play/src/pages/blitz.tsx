// The free-form builder (Blitz) on web: parts on the left, the canvas in the
// middle, settings on the right. Same rules and words as the mobile builder.
import {
  CLIENT_ID,
  ComponentKind,
  addNode,
  chaosLabel,
  check,
  connect,
  disconnect,
  editErrorText,
  failureReasonLabel,
  graphCost,
  kindLabel,
  linkError,
  moveNode,
  newGraph,
  nodeName,
  place,
  removeNode,
  setReplicas,
  setResilience,
  spotAfter,
  toDesign,
  type Graph,
  type GraphResilience,
  type Issue,
  type Match,
  type Point,
  type SimResult,
} from '@arena/core';
import { activeEvents, buildReplay, dropSeries, frameAt, peakLinkLoad } from '@arena/replay';
import { Link, useNavigate } from '@tanstack/react-router';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { DesignCanvas, PART_MIME } from '@/canvas/design-canvas';
import { LinkPanel, MatchPanel, PartPanel, SystemPanel } from '@/canvas/panels';
import { MatchClock, OpponentChip } from '@/components/opponent';
import { PartIcon } from '@/components/part-icon';
import { Button, Meter, Num } from '@/components/ui';
import { matches, previews } from '@/lib/api';
import { recallGraph, rememberGraph } from '@/lib/session';
import { useCountdown } from '@/lib/use-countdown';

const TRAY: ComponentKind[] = [
  ComponentKind.CDN,
  ComponentKind.LOAD_BALANCER,
  ComponentKind.APP_SERVER,
  ComponentKind.CACHE,
  ComponentKind.SQL_DB,
  ComponentKind.NOSQL_DB,
  ComponentKind.QUEUE,
];

const PREVIEW_MS = 5000;

type Selection = { kind: 'part'; id: string } | { kind: 'link'; index: number } | { kind: 'system' };

function issueText(i: Issue): string {
  switch (i.code) {
    case 'unreachable':
      return `${nodeName(i.nodeId)} is not linked from the clients, so it gets no traffic.`;
    case 'dead_end':
      return `${nodeName(i.nodeId)} takes requests but sends them nowhere.`;
    case 'queue_only':
      return `${nodeName(i.nodeId)} only sends to queues. Queues take writes, so reads have nowhere to go.`;
    case 'no_store':
      return 'No database or queue is reachable, so no request can finish.';
  }
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function BlitzPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const [match, setMatch] = useState<Match>();
  const [graph, setGraph] = useState<Graph>(() => place(recallGraph(id) ?? newGraph()));
  const [sel, setSel] = useState<Selection>();
  const [anchor, setAnchor] = useState(CLIENT_ID);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<'preview' | 'submit'>();
  const [preview, setPreview] = useState<SimResult>();
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [palette, setPalette] = useState(false);

  useEffect(() => {
    let live = true;
    matches
      .getMatch({ id })
      .then((r) => live && setMatch(r.match))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [id]);

  const sc = match?.scenario;
  const prices = match?.prices;
  const budget = sc?.budget ?? 0;
  const cost = graphCost(graph, prices);
  const over = budget > 0 && cost > budget;
  const issues = useMemo(() => check(graph), [graph]);
  const blocked = over || issues.some((i) => i.code === 'no_store');
  const priceOf = (k: ComponentKind) => prices?.components.find((c) => c.kind === k)?.perReplica ?? 0;

  const replay = useMemo(() => (preview ? buildReplay(preview, toDesign(graph)) : undefined), [preview, graph]);
  const peak = useMemo(() => (replay ? peakLinkLoad(replay) : 0), [replay]);
  const last = replay ? replay.frames.length - 1 : 0;
  const frame = replay ? frameAt(replay, tick) : undefined;
  const drops = useMemo(() => (replay ? dropSeries(replay) : []), [replay]);
  const active = useMemo(() => (replay ? activeEvents(replay, tick) : []), [replay, tick]);
  const chaosIds = useMemo(() => new Set(active.flatMap((e) => (e.targetId ? [e.targetId] : []))), [active]);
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

  const change = (next: Graph) => {
    setGraph(place(next));
    setPreview(undefined);
    setPlaying(false);
    setNote(undefined);
  };

  function addPart(kind: ComponentKind, at: Point, after?: string) {
    const r = addNode(graph, kind, at);
    if (!r.ok || !r.id) return setNote(editErrorText[r.ok ? 'unknown' : r.error]);
    const wired = after && !linkError(r.graph, after, r.id) ? connect(r.graph, after, r.id) : undefined;
    change(wired?.ok ? wired.graph : r.graph);
    setAnchor(r.id);
    setSel(undefined);
  }

  const addAfterAnchor = (kind: ComponentKind) => {
    const after = graph.nodes.some((n) => n.id === anchor) ? anchor : CLIENT_ID;
    addPart(kind, spotAfter(graph, after), after);
  };

  function link(from: string, to: string) {
    const r = connect(graph, from, to);
    if (!r.ok) return setNote(editErrorText[r.error]);
    change(r.graph);
  }

  const selectedNode = sel?.kind === 'part' ? graph.nodes.find((n) => n.id === sel.id) : undefined;
  const selectedEdge = sel?.kind === 'link' ? graph.edges[sel.index] : undefined;

  function removeSelected() {
    if (replay) return;
    if (selectedNode && selectedNode.id !== CLIENT_ID) {
      const r = removeNode(graph, selectedNode.id);
      if (r.ok) change(r.graph);
      setSel(undefined);
    } else if (selectedEdge) {
      change(disconnect(graph, selectedEdge.from, selectedEdge.to));
      setSel(undefined);
    }
  }

  // Keyboard: ⌘K / Ctrl+K adds a part by name, Delete removes the selection, Escape deselects.
  const keys = useRef({ removeSelected, palette });
  useEffect(() => {
    keys.current = { removeSelected, palette };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (e.key === 'Escape') {
        if (keys.current.palette) setPalette(false);
        else setSel(undefined);
      } else if (!typing && (e.key === 'Delete' || e.key === 'Backspace')) {
        keys.current.removeSelected();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function runPreview() {
    if (!sc || !match) return;
    setBusy('preview');
    setError(undefined);
    setSel(undefined);
    try {
      const r = await previews.preview({ seed: match.seed, scenario: sc, design: toDesign(graph) });
      setPreview(r.result);
      const reduce = reducedMotion();
      setTick(reduce && r.result ? (buildReplay(r.result).failure?.tick ?? 0) : 0);
      setPlaying(!reduce);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function submit() {
    setBusy('submit');
    setError(undefined);
    try {
      const r = await matches.submitDesign({ matchId: id, design: toDesign(graph) });
      if (!r.submission) throw new Error('The server returned no submission.');
      rememberGraph(id, graph);
      await navigate({ to: '/result/$id', params: { id: r.submission.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(undefined);
    }
  }

  // When the clock runs out, whatever is on the canvas is submitted, once,
  // if it can be. Otherwise the player can still submit, unrated.
  const left = useCountdown(match?.deadline);
  const autoSubmitted = useRef(false);
  // Only a clock this page watched run out submits: opening an old match does not.
  const sawTimeLeft = useRef(false);
  const submitNow = useRef(submit);
  useEffect(() => {
    submitNow.current = submit;
    if (left !== undefined && left > 0) sawTimeLeft.current = true;
  });
  useEffect(() => {
    if (left !== 0 || !sawTimeLeft.current || autoSubmitted.current || busy || blocked || recallGraph(id)) return;
    autoSubmitted.current = true;
    void submitNow.current();
  }, [left, busy, blocked, id]);

  const firstIssue = graph.edges.length > 0 ? issues[0] : undefined;

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-2">
        <Link to="/" className="text-sm text-text-muted hover:text-text">
          ← Arena
        </Link>
        <h1 className="text-base font-semibold">
          Blitz{match?.scenarioInfo?.title && <span className="font-normal text-text-muted"> · {match.scenarioInfo.title}</span>}
        </h1>
        {match && <OpponentChip opponent={match.opponent} />}
        <MatchClock left={left} />
        <div className="flex w-48 flex-col gap-1">
          <div className="flex items-baseline justify-between text-xs text-text-muted">
            <span>Budget</span>
            <Num className="text-sm text-text">
              <span className={over ? 'text-fail' : ''}>{cost}</span> / {budget || '–'}
            </Num>
          </div>
          <Meter value={cost} max={budget || 1} tone={over ? 'fail' : budget - cost <= 3 ? 'warn' : 'accent'} label={`Budget used ${cost} of ${budget}`} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {sc?.chaos.map((c) => (
            <span key={c} className={`rounded-full border px-2.5 py-0.5 text-xs font-medium text-warn ${active.some((e) => e.kind === c) ? 'border-warn bg-surface-2' : 'border-border'}`}>
              ⚡ {chaosLabel[c] ?? 'Chaos'}
            </span>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" onClick={() => setSel({ kind: 'system' })}>
            ⚙ System
          </Button>
          <Button variant="secondary" onClick={runPreview} disabled={!sc || !!busy || blocked}>
            {busy === 'preview' ? 'Running…' : 'Preview'}
          </Button>
          <Button onClick={submit} disabled={!sc || !!busy || blocked}>
            {busy === 'submit' ? 'Submitting…' : 'Submit for ranking'}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside aria-label="Parts" className="flex w-52 shrink-0 flex-col gap-1.5 overflow-y-auto border-r border-border bg-surface p-3">
          <h2 className="px-1 text-xs font-medium uppercase tracking-wide text-text-muted">Parts</h2>
          {TRAY.map((k) => (
            <button
              key={k}
              type="button"
              draggable={!replay}
              disabled={!!replay}
              onDragStart={(e) => {
                e.dataTransfer.setData(PART_MIME, String(k));
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => addAfterAnchor(k)}
              title="Drag onto the canvas, or click to add after the selected part"
              className="flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-2 text-left text-sm hover:border-text-muted hover:bg-surface-2 focus-visible:shadow-glow focus-visible:outline-none disabled:opacity-40">
              <PartIcon kind={k} size={18} />
              <span className="flex-1 font-medium">{kindLabel[k]}</span>
              <Num className="text-xs text-text-muted">{priceOf(k)}</Num>
            </button>
          ))}
          <p className="mt-2 px-1 text-xs text-text-muted">
            <kbd className="font-mono text-text">⌘K</kbd> to add by name
          </p>
        </aside>

        <main className="relative min-w-0 flex-1">
          <ReactFlowProvider>
            <DesignCanvas
              graph={graph}
              prices={prices}
              frame={frame}
              peak={peak}
              editable={!replay}
              selectedId={selectedNode?.id ?? (replay ? undefined : anchor)}
              selectedEdge={sel?.kind === 'link' ? sel.index : undefined}
              chaosIds={chaosIds}
              failureId={replay?.failure?.tick === tick ? replay.failure.nodeId : undefined}
              onSelect={(nid) => {
                setSel(nid ? { kind: 'part', id: nid } : undefined);
                if (nid) setAnchor(nid);
              }}
              onSelectEdge={(i) => setSel(i === undefined || i < 0 ? undefined : { kind: 'link', index: i })}
              onMove={(nid, pos) => setGraph(moveNode(graph, nid, pos))}
              onLink={link}
              onRefuse={(e) => setNote(editErrorText[e])}
              onDropPart={(kind, at, onto) => (onto ? addPart(kind, spotAfter(graph, onto), onto) : addPart(kind, at))}
            />
          </ReactFlowProvider>
          <div className="pointer-events-none absolute left-3 top-3 flex max-w-md flex-col items-start gap-2">
            {(note || error) && (
              <p aria-live="polite" className={`rounded-lg border bg-surface-2 px-3 py-2 text-sm font-medium ${error ? 'border-fail text-fail' : 'border-warn text-warn'}`}>
                {error ? `✕ ${error}` : `▲ ${note}`}
              </p>
            )}
            {!replay && !note && firstIssue && <p className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs text-text-muted">▲ {issueText(firstIssue)}</p>}
            {!replay && graph.edges.length === 0 && (
              <p className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs text-text-muted">
                Drag a part onto the canvas, then drag from a part&apos;s right dot to another part to link them.
              </p>
            )}
            {replay && active.length > 0 && (
              <p aria-live="polite" className="rounded-lg border border-warn bg-surface-2 px-3 py-2 text-sm font-semibold text-warn">
                ⚡ {active.map((e) => chaosLabel[e.kind] ?? 'Chaos').join(' · ')}
              </p>
            )}
          </div>
        </main>

        <aside aria-label="Details" className="w-80 shrink-0 overflow-y-auto border-l border-border bg-surface">
          {selectedNode ? (
            <PartPanel
              graph={graph}
              node={selectedNode}
              prices={prices}
              live={frame?.nodes.find((n) => n.id === selectedNode.id)}
              onReplicas={replay ? undefined : (n) => change(setReplicas(graph, selectedNode.id, n))}
              onConnect={replay ? undefined : (to) => link(selectedNode.id, to)}
              onDisconnect={replay ? undefined : (to) => change(disconnect(graph, selectedNode.id, to))}
              onRemove={replay ? undefined : removeSelected}
              onClose={() => setSel(undefined)}
            />
          ) : selectedEdge && sel?.kind === 'link' ? (
            <LinkPanel
              from={selectedEdge.from}
              to={selectedEdge.to}
              live={frame?.links[sel.index]}
              onRemove={replay ? undefined : removeSelected}
              onClose={() => setSel(undefined)}
            />
          ) : sel?.kind === 'system' ? (
            <SystemPanel
              resilience={graph.resilience}
              prices={prices}
              onToggle={replay ? undefined : (k: keyof GraphResilience) => change(setResilience(graph, { [k]: !graph.resilience[k] }))}
              onClose={() => setSel(undefined)}
            />
          ) : (
            <MatchPanel scenario={sc} info={match?.scenarioInfo} />
          )}
        </aside>
      </div>

      {replay && (
        <footer className="flex flex-col gap-2 border-t border-border bg-surface px-4 py-3">
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-semibold">Preview · not ranked</span>
            <span className="text-text-muted">
              Score <Num className="text-text">{replay.score}</Num> · tick <Num className="text-text">{tick}</Num>/{last} ·{' '}
              {replay.failure
                ? `✕ Failed at tick ${replay.failure.tick}: ${nodeName(replay.failure.nodeId)} ${failureReasonLabel[replay.failure.reason] ?? ''}`
                : '● Held for the whole run'}
            </span>
          </div>
          <div className="flex h-8 items-end gap-px">
            {drops.map((d, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Jump to tick ${i}`}
                onClick={() => {
                  setPlaying(false);
                  setTick(i);
                }}
                className={`flex h-8 flex-1 items-end ${i === tick ? 'bg-surface-2' : ''}`}>
                <span className={`w-full ${replay.failure?.tick === i ? 'bg-fail' : d > 0 ? 'bg-warn' : 'bg-flow'}`} style={{ height: `${Math.max(d * 100, 8)}%` }} />
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                if (!playing && tick >= last) setTick(0);
                setPlaying((p) => !p);
              }}>
              {playing ? 'Pause' : tick >= last ? 'Replay' : 'Play'}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setPreview(undefined);
                setPlaying(false);
              }}>
              Edit design
            </Button>
          </div>
        </footer>
      )}

      {palette && (
        <CommandPalette
          onPick={(k) => {
            setPalette(false);
            addAfterAnchor(k);
          }}
          onClose={() => setPalette(false)}
        />
      )}
    </div>
  );
}

function CommandPalette({ onPick, onClose }: { onPick: (k: ComponentKind) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const hits = TRAY.filter((k) => (kindLabel[k] ?? '').toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div role="dialog" aria-label="Add a part" className="fixed inset-0 z-50 flex items-start justify-center pt-24" onClick={onClose}>
      <div aria-hidden className="absolute inset-0 bg-bg opacity-70" />
      <div className="relative w-96 overflow-hidden rounded-xl border border-border bg-surface shadow-glow" onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && hits[0]) onPick(hits[0]);
          }}
          placeholder="Add a part: cache, queue, load balancer…"
          aria-label="Part name"
          className="w-full border-b border-border bg-surface px-4 py-3 text-sm outline-none placeholder:text-text-muted"
        />
        <ul className="max-h-72 overflow-y-auto py-1">
          {hits.map((k, i) => (
            <li key={k}>
              <button type="button" onClick={() => onPick(k)} className={`flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-surface-2 ${i === 0 ? 'bg-surface-2' : ''}`}>
                <PartIcon kind={k} size={18} />
                {kindLabel[k]}
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="px-4 py-2 text-sm text-text-muted">No part by that name.</li>}
        </ul>
      </div>
    </div>
  );
}

