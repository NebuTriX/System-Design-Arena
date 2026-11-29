// The free-form builder (Blitz). The canvas fills the screen: place parts
// anywhere, drag from a part's right edge onto another part to link them, tap a
// part to change it. Preview plays the run right on the canvas, with traffic
// moving along the links, so you see where it bunches up and breaks.
import {
  CLIENT_ID,
  ComponentKind,
  TILE,
  addNode,
  check,
  connect,
  disconnect,
  graphCost,
  linkError,
  moveNode,
  newGraph,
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
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { DesignCanvas, type CanvasHandle } from '@/components/canvas/design-canvas';
import { LinkSheet, PartSheet, SystemSheet } from '@/components/canvas/sheets';
import { MatchBrief } from '@/components/match-brief';
import { MatchClock, OpponentChip } from '@/components/opponent';
import { DragGhost, TrayItem, type DragPoint } from '@/components/tray-item';
import { Button, Meter, Muted, Num, Screen } from '@/components/ui';
import { matches, previews } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { chaosLabel, editErrorText, failureReasonLabel, kindLabel } from '@/lib/labels';
import { nodeName } from '@/lib/review';
import { recallMatch, rememberGraph } from '@/lib/session';
import { useAutoSubmit, useCountdown } from '@/lib/use-countdown';

const TRAY: ComponentKind[] = [
  ComponentKind.CDN,
  ComponentKind.LOAD_BALANCER,
  ComponentKind.APP_SERVER,
  ComponentKind.CACHE,
  ComponentKind.SQL_DB,
  ComponentKind.NOSQL_DB,
  ComponentKind.QUEUE,
];

/** A preview plays in about five seconds, whatever the match length. */
const PREVIEW_MS = 5000;

type Sheet = { kind: 'part'; id: string } | { kind: 'link'; index: number } | { kind: 'system' } | { kind: 'match' };

function issueText(i: Issue): string {
  switch (i.code) {
    case 'unreachable':
      return `${nodeName(i.nodeId)} is not linked from the clients, so it gets no traffic.`;
    case 'dead_end':
      return `${nodeName(i.nodeId)} takes requests but sends them nowhere.`;
    case 'queue_only':
      return `${nodeName(i.nodeId)} only sends to queues. Queues take writes, so reads have nowhere to go.`;
    case 'undrained':
      return `${nodeName(i.nodeId)} has no database behind it, so the writes it takes are never stored.`;
    case 'no_store':
      return 'No database is reachable, so nothing can be stored.';
  }
}

export default function Builder() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const memory = recallMatch(id);
  const reduceMotion = useReducedMotion();
  const canvas = useRef<CanvasHandle>(null);
  const root = useRef<ComponentRef<typeof View>>(null);
  const [rootAt, setRootAt] = useState({ x: 0, y: 0 });
  const [match, setMatch] = useState<Match>();
  const [graph, setGraph] = useState<Graph>(() => place(memory?.graph ?? newGraph()));
  const [sheet, setSheet] = useState<Sheet>();
  // Where a tapped tray part goes: after the part added or picked last.
  const [anchor, setAnchor] = useState<string>(CLIENT_ID);
  const [note, setNote] = useState<string>();
  const [preview, setPreview] = useState<SimResult>();
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'submit'>();
  const [error, setError] = useState<string>();
  const [drag, setDrag] = useState<{ kind: ComponentKind; point: DragPoint; over?: string }>();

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
  const priceOf = (kind: ComponentKind) => prices?.components.find((c) => c.kind === kind)?.perReplica ?? 0;

  // The preview's replay, shown on the canvas.
  const replay = useMemo(() => (preview ? buildReplay(preview, toDesign(graph)) : undefined), [preview, graph]);
  const peak = useMemo(() => (replay ? peakLinkLoad(replay) : 0), [replay]);
  const last = replay ? replay.frames.length - 1 : 0;
  const frame = replay ? frameAt(replay, tick) : undefined;
  const drops = useMemo(() => (replay ? dropSeries(replay) : []), [replay]);
  const worst = useMemo(() => {
    if (!replay) return 0;
    if (replay.failure) return replay.failure.tick;
    let best = 0;
    drops.forEach((d, i) => {
      if (d > (drops[best] ?? 0)) best = i;
    });
    return best;
  }, [replay, drops]);
  const active = useMemo(() => (replay ? activeEvents(replay, tick) : []), [replay, tick]);
  const chaosIds = useMemo(() => new Set(active.flatMap((e) => (e.targetId ? [e.targetId] : []))), [active]);

  useEffect(() => {
    if (!playing || !replay) return;
    const step = Math.max(PREVIEW_MS / Math.max(last, 1), 16);
    const h = setInterval(() => {
      setTick((t) => {
        if (t >= last) {
          setPlaying(false);
          return worst;
        }
        return t + 1;
      });
    }, step);
    return () => clearInterval(h);
  }, [playing, replay, last, worst]);

  const change = (next: Graph) => {
    setGraph(place(next));
    setPreview(undefined); // a preview describes the design it ran
    setPlaying(false);
    setNote(undefined);
  };

  /** Adds a part at `at`, linked after `after` when that link is allowed. */
  function addPart(kind: ComponentKind, at: Point, after?: string) {
    const r = addNode(graph, kind, at);
    if (!r.ok || !r.id) {
      setNote(editErrorText[r.ok ? 'unknown' : r.error]);
      return;
    }
    haptics.place();
    const wired = after && !linkError(r.graph, after, r.id) ? connect(r.graph, after, r.id) : undefined;
    change(wired?.ok ? wired.graph : r.graph);
    setAnchor(r.id);
    setSheet(undefined);
  }

  /** A tap on a tray part adds it after the selected part, or the clients. */
  function tapPart(kind: ComponentKind) {
    const after = graph.nodes.some((n) => n.id === anchor) ? anchor : CLIENT_ID;
    addPart(kind, spotAfter(graph, after), after);
  }

  function onTrayDrag(kind: ComponentKind, point?: DragPoint) {
    if (!point) return setDrag(undefined);
    if (!drag) canvas.current?.measure();
    const p = canvas.current?.probe(point);
    setDrag({ kind, point, over: p?.nodeId });
  }

  function onTrayDrop(kind: ComponentKind, point: DragPoint) {
    const p = canvas.current?.probe(point);
    if (!p?.inside) return;
    if (p.nodeId) addPart(kind, spotAfter(graph, p.nodeId), p.nodeId);
    else addPart(kind, { x: p.at.x - TILE / 2, y: p.at.y - TILE / 2 });
  }

  function link(from: string, to: string) {
    const r = connect(graph, from, to);
    if (!r.ok) return setNote(editErrorText[r.error]);
    haptics.place();
    change(r.graph);
  }

  function toggle(key: keyof GraphResilience) {
    change(setResilience(graph, { [key]: !graph.resilience[key] }));
  }

  async function runPreview() {
    if (!sc || !match) return;
    setBusy('preview');
    setError(undefined);
    setSheet(undefined);
    try {
      const r = await previews.preview({ seed: match.seed, scenario: sc, design: toDesign(graph) });
      setPreview(r.result);
      // Play the run on the canvas, or go straight to its worst moment under reduced motion.
      setTick(0);
      setPlaying(!reduceMotion);
      if (reduceMotion && r.result) {
        const rp = buildReplay(r.result);
        setTick(rp.failure?.tick ?? 0);
      }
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
      router.replace({ pathname: '/result/[id]', params: { id: r.submission.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(undefined);
    }
  }

  // At zero whatever is on the canvas is submitted, unless this is a practice retry.
  const timeLeft = useCountdown(match?.deadline);
  useAutoSubmit(timeLeft, !blocked && !busy && memory === undefined, () => void submit());

  const selectedNode = sheet?.kind === 'part' ? graph.nodes.find((n) => n.id === sheet.id) : undefined;
  const selectedEdge = sheet?.kind === 'link' ? graph.edges[sheet.index] : undefined;
  const firstIssue = issues[0];

  return (
    <Screen>
      <Stack.Screen options={{ title: match?.scenarioInfo?.title ? `Blitz · ${match.scenarioInfo.title}` : 'Blitz' }} />
      <View
        ref={root}
        collapsable={false}
        className="flex-1"
        onLayout={() => root.current?.measureInWindow((x, y) => setRootAt({ x, y }))}>
        {/* Top strip: budget, the match's chaos, system settings. */}
        <View className="gap-2 border-b border-border bg-surface px-4 py-2.5">
          {match && (
            <View className="flex-row items-center justify-between gap-2">
              <OpponentChip opponent={match.opponent} />
              <MatchClock left={timeLeft} />
            </View>
          )}
          <View className="flex-row items-center gap-3">
            <View className="flex-1 gap-1">
              <View className="flex-row items-baseline justify-between">
                <Text className="font-sans-medium text-xs text-text-muted">Budget</Text>
                <Text className="font-mono-medium text-sm text-text">
                  <Text className={over ? 'text-fail' : 'text-text'}>{cost}</Text> / {budget || '–'}
                </Text>
              </View>
              <Meter value={cost} max={budget || 1} tone={over ? 'fail' : budget - cost <= 3 ? 'warn' : 'accent'} label={`Budget used ${cost} of ${budget}`} />
            </View>
            {memory?.bestScore !== undefined && (
              <View className="items-end">
                <Text className="font-sans text-xs text-text-muted">To beat</Text>
                <Num className="text-sm">{memory.bestScore}</Num>
              </View>
            )}
            <StripButton label="⚙ System" a11y="System settings: failover, retries, circuit breaker" onPress={() => setSheet({ kind: 'system' })} />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
            <StripButton label={`ⓘ ${match?.scenarioInfo?.title || 'Match'}`} a11y="About this match" onPress={() => setSheet({ kind: 'match' })} />
            {sc?.chaos.map((c) => (
              <View key={c} className={`flex-row items-center rounded-full border px-3 py-1 ${active.some((e) => e.kind === c) ? 'border-warn bg-surface-2' : 'border-border'}`}>
                <Text className="font-sans-medium text-xs text-warn">⚡ {chaosLabel[c] ?? 'Chaos'}</Text>
              </View>
            ))}
          </ScrollView>
        </View>

        {/* The canvas, with the sheet and messages over it. */}
        <View className="flex-1">
          <DesignCanvas
            ref={canvas}
            graph={graph}
            prices={prices}
            frame={frame}
            peak={peak}
            editable={!replay}
            selectedId={selectedNode?.id ?? (replay ? undefined : anchor)}
            selectedEdge={sheet?.kind === 'link' ? sheet.index : undefined}
            dropTargetId={drag?.over}
            chaosIds={chaosIds}
            failureId={replay?.failure?.tick === tick ? replay.failure.nodeId : undefined}
            onSelect={(nid) => {
              setSheet(nid ? { kind: 'part', id: nid } : undefined);
              if (nid) setAnchor(nid);
            }}
            onSelectEdge={(i) => setSheet(i === undefined ? undefined : { kind: 'link', index: i })}
            onMove={(nid, pos) => setGraph(moveNode(graph, nid, pos))}
            onLink={link}
            onRefuse={(e) => setNote(editErrorText[e])}
          />

          <View pointerEvents="box-none" className="absolute left-3 right-3 top-3 gap-2">
            {(note || error) && (
              <Text accessibilityLiveRegion="polite" className={`self-start rounded-xl border bg-surface-2 px-3 py-2 font-sans-medium text-sm ${error ? 'border-fail text-fail' : 'border-warn text-warn'}`}>
                {error ? `✕ ${error}` : `▲ ${note}`}
              </Text>
            )}
            {!replay && !note && firstIssue && graph.edges.length > 0 && (
              <Text className="self-start rounded-xl border border-border bg-surface-2 px-3 py-2 font-sans text-xs text-text-muted">
                ▲ {issueText(firstIssue)}
              </Text>
            )}
            {!replay && graph.edges.length === 0 && (
              <Text className="self-start rounded-xl border border-border bg-surface-2 px-3 py-2 font-sans text-xs text-text-muted">
                Drag a part onto the canvas, then drag from a part&apos;s right edge to another part to link them.
              </Text>
            )}
            {replay && active.length > 0 && (
              <Text accessibilityLiveRegion="polite" className="self-start rounded-xl border border-warn bg-surface-2 px-3 py-2 font-sans-semibold text-sm text-warn">
                ⚡ {active.map((e) => chaosLabel[e.kind] ?? 'Chaos').join(' · ')}
              </Text>
            )}
          </View>

          {sheet?.kind === 'part' && selectedNode && (
            <PartSheet
              graph={graph}
              node={selectedNode}
              prices={prices}
              live={frame?.nodes.find((n) => n.id === selectedNode.id)}
              onReplicas={
                replay
                  ? undefined
                  : (n) => {
                      haptics.place();
                      change(setReplicas(graph, selectedNode.id, n));
                    }
              }
              onConnect={replay ? undefined : (to) => link(selectedNode.id, to)}
              onDisconnect={replay ? undefined : (to) => change(disconnect(graph, selectedNode.id, to))}
              onRemove={
                replay
                  ? undefined
                  : () => {
                      const r = removeNode(graph, selectedNode.id);
                      if (r.ok) change(r.graph);
                      setSheet(undefined);
                    }
              }
              onClose={() => setSheet(undefined)}
            />
          )}
          {sheet?.kind === 'link' && selectedEdge && (
            <LinkSheet
              from={selectedEdge.from}
              to={selectedEdge.to}
              live={frame?.links[sheet.index]}
              onRemove={
                replay
                  ? undefined
                  : () => {
                      change(disconnect(graph, selectedEdge.from, selectedEdge.to));
                      setSheet(undefined);
                    }
              }
              onClose={() => setSheet(undefined)}
            />
          )}
          {sheet?.kind === 'system' && (
            <SystemSheet resilience={graph.resilience} prices={prices} onToggle={replay ? undefined : toggle} onClose={() => setSheet(undefined)} />
          )}
          {sheet?.kind === 'match' && (
            <View className="absolute bottom-0 left-0 right-0 p-3">
              <Pressable accessibilityRole="button" accessibilityLabel="Close match details" onPress={() => setSheet(undefined)}>
                <MatchBrief scenario={sc} info={match?.scenarioInfo} failed={!!error} />
              </Pressable>
            </View>
          )}
        </View>

        {/* Bottom dock: the preview's timeline, or the parts tray. */}
        <View className="gap-2 border-t border-border bg-surface px-3 pb-2 pt-2">
          {replay ? (
            <>
              <View className="flex-row items-baseline justify-between">
                <Text className="font-sans-semibold text-sm text-text">Preview · not ranked</Text>
                <Muted>
                  Score <Num className="text-sm">{replay.score}</Num> · tick <Num className="text-sm">{tick}</Num>/{last}
                </Muted>
              </View>
              <View className="h-8 flex-row items-end gap-px">
                {drops.map((d, i) => (
                  <Pressable
                    key={i}
                    accessibilityRole="button"
                    accessibilityLabel={`Jump to tick ${i}`}
                    onPress={() => {
                      setPlaying(false);
                      setTick(i);
                    }}
                    className={`h-8 flex-1 justify-end ${i === tick ? 'bg-surface-2' : ''}`}>
                    <View
                      className={`w-full ${replay.failure?.tick === i ? 'bg-fail' : d > 0 ? 'bg-warn' : 'bg-flow'}`}
                      style={{ height: `${Math.max(d * 100, 8)}%` }}
                    />
                  </Pressable>
                ))}
              </View>
              <Muted>
                {replay.failure
                  ? `✕ Failed at tick ${replay.failure.tick}: ${nodeName(replay.failure.nodeId)} ${failureReasonLabel[replay.failure.reason] ?? ''}`
                  : '● Held for the whole run'}
              </Muted>
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <Button
                    variant="secondary"
                    label={playing ? 'Pause' : tick >= last ? 'Replay' : 'Play'}
                    onPress={() => {
                      if (!playing && tick >= last) setTick(0);
                      setPlaying((p) => !p);
                    }}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    variant="secondary"
                    label="Edit"
                    onPress={() => {
                      setPreview(undefined);
                      setPlaying(false);
                    }}
                  />
                </View>
                <View className="flex-1">
                  <Button label={busy === 'submit' ? 'Submitting…' : 'Submit'} onPress={submit} disabled={!!busy || blocked} />
                </View>
              </View>
            </>
          ) : (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
                {TRAY.map((k) => (
                  <TrayItem
                    key={k}
                    kind={k}
                    label={kindLabel[k] ?? 'Part'}
                    price={priceOf(k)}
                    onTap={() => tapPart(k)}
                    onDrag={onTrayDrag}
                    onDrop={onTrayDrop}
                  />
                ))}
              </ScrollView>
              {over && (
                <Text accessibilityLiveRegion="polite" className="font-sans-medium text-sm text-fail">
                  ✕ {cost - budget} over budget. Remove something to play.
                </Text>
              )}
              <View className="flex-row gap-2">
                <View className="flex-1">
                  <Button label={busy === 'preview' ? 'Running…' : 'Preview'} variant="secondary" onPress={runPreview} disabled={!sc || !!busy || blocked} />
                </View>
                <View className="flex-1">
                  <Button label={busy === 'submit' ? 'Submitting…' : 'Submit'} onPress={submit} disabled={!sc || !!busy || blocked} />
                </View>
              </View>
            </>
          )}
        </View>

        {drag && (
          <View pointerEvents="none" className="absolute" style={{ left: drag.point.x - rootAt.x - 56, top: drag.point.y - rootAt.y - 64 }}>
            <DragGhost kind={drag.kind} label={kindLabel[drag.kind] ?? 'Part'} />
          </View>
        )}
      </View>
    </Screen>
  );
}

function StripButton({ label, a11y, onPress }: { label: string; a11y: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      className="min-h-9 items-center justify-center rounded-full border border-border bg-surface-2 px-3 active:opacity-80">
      <Text className="font-sans-medium text-xs text-text">{label}</Text>
    </Pressable>
  );
}
