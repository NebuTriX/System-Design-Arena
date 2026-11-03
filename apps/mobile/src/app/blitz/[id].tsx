// The free-form builder (Blitz): place parts, tap to wire them, and watch the
// diagram grow. Selecting a part and then adding another connects them, so a
// straight chain takes one tap per part; forks and queues take a second tap.
import {
  CLIENT_ID,
  ComponentKind,
  addNode,
  check,
  connect,
  disconnect,
  graphCost,
  newGraph,
  removeNode,
  setReplicas,
  setResilience,
  toDesign,
  MAX_REPLICAS,
  type Graph,
  type Issue,
  type Match,
  type SimResult,
} from '@arena/core';
import { buildReplay } from '@arena/replay';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { GraphView } from '@/components/graph-view';
import { MatchBrief } from '@/components/match-brief';
import { DragGhost, TrayItem, type DragPoint } from '@/components/tray-item';
import { Button, Card, Chip, Heading, Meter, Muted, Num, Screen, Stepper } from '@/components/ui';
import { matches, previews } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { editErrorText, failureReasonLabel, kindBlurb, kindLabel } from '@/lib/labels';
import { nodeName } from '@/lib/review';
import { recallMatch, rememberGraph } from '@/lib/session';

const TRAY: ComponentKind[] = [
  ComponentKind.CDN,
  ComponentKind.LOAD_BALANCER,
  ComponentKind.APP_SERVER,
  ComponentKind.CACHE,
  ComponentKind.SQL_DB,
  ComponentKind.NOSQL_DB,
  ComponentKind.QUEUE,
];

function issueText(i: Issue): string {
  switch (i.code) {
    case 'unreachable':
      return `${nodeName(i.nodeId)} is not connected to the clients, so it gets no traffic.`;
    case 'dead_end':
      return `${nodeName(i.nodeId)} takes requests but sends them nowhere.`;
    case 'queue_only':
      return `${nodeName(i.nodeId)} only sends to queues. Queues take writes, so reads have nowhere to go.`;
    case 'no_store':
      return 'No database or queue is reachable, so no request can finish.';
  }
}

export default function Builder() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const memory = recallMatch(id);
  const [match, setMatch] = useState<Match>();
  const [graph, setGraph] = useState<Graph>(memory?.graph ?? newGraph());
  const [selectedId, setSelectedId] = useState<string>(CLIENT_ID);
  const [linkFrom, setLinkFrom] = useState<string>();
  const [note, setNote] = useState<string>();
  const [preview, setPreview] = useState<SimResult>();
  const [busy, setBusy] = useState<'preview' | 'submit'>();
  const [error, setError] = useState<string>();
  const [drag, setDrag] = useState<{ kind: ComponentKind; point: DragPoint }>();
  const [hoverId, setHoverId] = useState<string>();
  const hover = useRef<{ id?: string; inside: boolean }>({ inside: false });
  const root = useRef<ComponentRef<typeof View>>(null);
  const [rootAt, setRootAt] = useState({ x: 0, y: 0 });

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
  const selected = graph.nodes.find((n) => n.id === selectedId);
  const priceOf = (kind: ComponentKind) => prices?.components.find((c) => c.kind === kind)?.perReplica ?? 0;

  const change = (next: Graph) => {
    setGraph(next);
    setPreview(undefined); // a preview describes the design it ran
    setNote(undefined);
  };

  /** Adds a part, wired after `parentId` when given. A tap passes the selected part; a drop passes the part it landed on. */
  function place(kind: ComponentKind, parentId?: string) {
    const r = addNode(graph, kind);
    if (!r.ok || !r.id) {
      setNote(editErrorText[r.ok ? 'unknown' : r.error]);
      return;
    }
    haptics.place();
    const wired = parentId ? connect(r.graph, parentId, r.id) : undefined;
    change(wired?.ok ? wired.graph : r.graph);
    setSelectedId(r.id);
    setLinkFrom(undefined);
  }

  const onDrag = (kind: ComponentKind, point?: DragPoint) => setDrag(point ? { kind, point } : undefined);
  const onHover = useCallback((id: string | undefined, inside: boolean) => {
    hover.current = { id, inside };
    setHoverId((prev) => (prev === id ? prev : id));
  }, []);
  function onDrop(kind: ComponentKind) {
    const { id: onto, inside } = hover.current;
    if (onto) place(kind, onto);
    else if (inside) place(kind); // dropped on empty diagram: a loose part to wire up
  }

  function pick(target: string) {
    if (!linkFrom) {
      setSelectedId(target);
      return;
    }
    const r = connect(graph, linkFrom, target);
    if (r.ok) {
      haptics.place();
      change(r.graph);
      setSelectedId(linkFrom);
    } else {
      setNote(editErrorText[r.error]);
    }
    setLinkFrom(undefined);
  }

  function remove(target: string) {
    const r = removeNode(graph, target);
    if (!r.ok) return;
    change(r.graph);
    setSelectedId(CLIENT_ID);
    setLinkFrom(undefined);
  }

  async function runPreview() {
    if (!sc || !match) return;
    setBusy('preview');
    setError(undefined);
    try {
      const r = await previews.preview({ seed: match.seed, scenario: sc, design: toDesign(graph) });
      setPreview(r.result);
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

  const pv = preview ? buildReplay(preview, toDesign(graph)) : undefined;
  const outgoing = graph.edges.filter((e) => e.from === selectedId);

  return (
    <Screen>
      <View
        ref={root}
        collapsable={false}
        className="flex-1"
        onLayout={() => root.current?.measureInWindow((x, y) => setRootAt({ x, y }))}>
      <View className="gap-1.5 border-b border-border bg-surface px-4 py-3">
        <View className="flex-row items-baseline justify-between">
          <Text className="font-sans-medium text-sm text-text-muted">Budget</Text>
          <Text className="font-mono-medium text-base text-text">
            <Text className={over ? 'text-fail' : 'text-text'}>{cost}</Text> / {budget || '–'}
          </Text>
        </View>
        <Meter value={cost} max={budget || 1} tone={over ? 'fail' : budget - cost <= 3 ? 'warn' : 'accent'} label={`Budget used ${cost} of ${budget}`} />
        {over && (
          <Text accessibilityLiveRegion="polite" className="font-sans-medium text-sm text-fail">
            ✕ {cost - budget} over budget. Remove something to play.
          </Text>
        )}
      </View>

      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        {memory?.bestScore !== undefined && (
          <Card className="flex-row items-baseline justify-between">
            <Muted>Score to beat</Muted>
            <Num className="text-xl">{memory.bestScore}</Num>
          </Card>
        )}

        <MatchBrief scenario={sc} failed={!!error} />

        <Card className="gap-3">
          <Heading>Your design</Heading>
          <GraphView
            graph={graph}
            selectedId={selectedId}
            linkFrom={linkFrom}
            hoverId={hoverId}
            dragPoint={drag?.point}
            onHover={onHover}
            onPick={pick}
          />
          <Muted>
            {linkFrom
              ? `Tap the part that ${nodeName(linkFrom).toLowerCase()} should send traffic to.`
              : 'Drag a part from below onto the part it should follow, or tap to add it after the selected one.'}
          </Muted>
          {note && (
            <Text accessibilityLiveRegion="polite" className="font-sans-medium text-sm text-warn">
              ▲ {note}
            </Text>
          )}
        </Card>

        <Card className="gap-3">
          <Heading>Add a part</Heading>
          <View className="flex-row flex-wrap gap-2">
            {TRAY.map((k) => (
              <TrayItem
                key={k}
                kind={k}
                label={kindLabel[k] ?? 'Part'}
                price={priceOf(k)}
                onTap={() => place(k, selected?.id)}
                onDrag={onDrag}
                onDrop={onDrop}
              />
            ))}
          </View>
        </Card>

        {selected && (
          <Card className="gap-3">
            <View className="gap-0.5">
              <Heading>{nodeName(selected.id)}</Heading>
              <Muted>{kindBlurb[selected.kind] ?? ''}</Muted>
            </View>
            {selected.kind !== ComponentKind.CLIENT && (
              <View className="flex-row items-center justify-between">
                <Muted>
                  Replicas · <Num className="text-sm">{priceOf(selected.kind)}</Num> each
                </Muted>
                <Stepper
                  label={`${nodeName(selected.id)} replicas`}
                  value={selected.replicas}
                  min={1}
                  max={MAX_REPLICAS}
                  onChange={(n) => {
                    haptics.place();
                    change(setReplicas(graph, selected.id, n));
                  }}
                />
              </View>
            )}
            <View className="gap-1.5">
              <Muted>Sends traffic to</Muted>
              {outgoing.length === 0 && <Muted>nothing yet</Muted>}
              <View className="flex-row flex-wrap gap-2">
                {outgoing.map((e) => (
                  <Chip
                    key={e.to}
                    label={`${nodeName(e.to)} ✕`}
                    selected
                    onPress={() => change(disconnect(graph, e.from, e.to))}
                  />
                ))}
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={linkFrom ? 'Cancel linking' : 'Connect to…'}
                variant="secondary"
                onPress={() => setLinkFrom(linkFrom ? undefined : selected.id)}
              />
              {selected.id !== CLIENT_ID && <Button label="Remove" variant="secondary" onPress={() => remove(selected.id)} />}
            </View>
          </Card>
        )}

        <Card className="gap-3">
          <Heading>Resilience</Heading>
          <View className="flex-row flex-wrap gap-2">
            <Chip
              label="Failover"
              price={prices?.failover}
              selected={graph.resilience.failover}
              onPress={() => change(setResilience(graph, { failover: !graph.resilience.failover }))}
            />
            <Chip
              label="Retry with backoff"
              price={prices?.retryBackoff}
              selected={graph.resilience.retryBackoff}
              onPress={() => change(setResilience(graph, { retryBackoff: !graph.resilience.retryBackoff }))}
            />
            <Chip
              label="Circuit breaker"
              price={prices?.circuitBreaker}
              selected={graph.resilience.circuitBreaker}
              onPress={() => change(setResilience(graph, { circuitBreaker: !graph.resilience.circuitBreaker }))}
            />
          </View>
        </Card>

        {issues.length > 0 && (
          <Card className="gap-1.5 border-warn">
            <Text className="font-sans-semibold text-warn">▲ Check your wiring</Text>
            {issues.map((i, k) => (
              <Muted key={k}>{issueText(i)}</Muted>
            ))}
          </Card>
        )}

        {pv && (
          <Card className="gap-1">
            <Heading>Preview · not ranked</Heading>
            <Muted>
              Score <Num className="text-sm">{pv.score}</Num> · availability{' '}
              <Num className="text-sm">{(pv.availabilityPermille / 10).toFixed(1)}%</Num>
            </Muted>
            <Muted>
              {pv.failure
                ? `✕ Failed at tick ${pv.failure.tick}: ${nodeName(pv.failure.nodeId)} ${failureReasonLabel[pv.failure.reason] ?? ''}`
                : '● Held for the whole run'}
            </Muted>
          </Card>
        )}

        {error && (
          <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
            ✕ {error}
          </Text>
        )}

        <View className="gap-2">
          <Button
            label={busy === 'preview' ? 'Running…' : 'Preview'}
            variant="secondary"
            onPress={runPreview}
            disabled={!sc || !!busy || blocked}
          />
          <Button
            label={busy === 'submit' ? 'Submitting…' : 'Submit for ranking'}
            onPress={submit}
            disabled={!sc || !!busy || blocked}
          />
        </View>
      </ScrollView>

      {drag && (
        <View
          pointerEvents="none"
          className="absolute"
          style={{ left: drag.point.x - rootAt.x - 56, top: drag.point.y - rootAt.y - 64 }}>
          <DragGhost kind={drag.kind} label={kindLabel[drag.kind] ?? 'Part'} />
        </View>
      )}
      </View>
    </Screen>
  );
}
