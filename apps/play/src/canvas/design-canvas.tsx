// The free-form design canvas on web, on React Flow. It follows the same rules
// as the mobile canvas (geometry, link rules and traffic styles all come from
// @arena/core): square tiles placed anywhere, links dragged from a part's right
// port to another part, traffic moving along the links in a replay.
import {
  IDLE_FLOW,
  NO_FLOW,
  TILE,
  check,
  curve,
  curveLength,
  curvePath,
  flowStyle,
  hasInput,
  hasOutput,
  healthDisplay,
  isDroppedParticle,
  kindShort,
  linkError,
  liveEdges,
  nodeAt,
  nodeCapacity,
  pointAt,
  type ComponentKind,
  type FlowStyle,
  type Graph,
  type GraphNode,
  type Point,
  type Prices,
} from '@arena/core';
import { color } from '@arena/config';
import type { ReplayFrame } from '@arena/replay';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  useUpdateNodeInternals,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import { memo, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';

import { PartIcon } from '@/components/part-icon';

export const PART_MIME = 'application/x-arena-part';

type Mark = 'selected' | 'target' | 'chaos' | 'failure' | 'issue' | undefined;

interface TileState {
  rps: number;
  isCapacity: boolean;
  health?: 'ok' | 'warn' | 'fail';
  utilPct?: number;
  dropped?: number;
}

type PartData = { node: GraphNode; state: TileState; mark: Mark };
type LinkData = { style: FlowStyle; stroke: string; sent?: number; reduceMotion: boolean };

function formatRps(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

const PartNode = memo(function PartNode({ data }: NodeProps<Node<PartData>>) {
  const { node, state, mark } = data;
  const health = hasInput(node.kind) ? state.health : undefined;
  const shown = health ? healthDisplay[health] : undefined;
  const border = {
    selected: 'border-accent',
    target: 'border-flow',
    chaos: 'border-warn',
    failure: 'border-fail',
    issue: 'border-warn',
  }[mark ?? 'selected'];
  const name = kindShort[node.kind] ?? node.id;
  const label = [
    name,
    node.replicas > 1 ? `${node.replicas} replicas` : '',
    state.isCapacity ? (state.rps ? `takes up to ${state.rps} requests a second` : '') : `${state.rps} requests a second`,
    shown ? `${shown.word}, ${state.utilPct ?? 0} percent load` : '',
    mark === 'issue' ? 'not wired properly' : '',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div
      aria-label={label}
      title={label}
      className={`relative flex flex-col items-center justify-center rounded-2xl border-2 bg-surface transition-colors duration-fast ${mark ? border : 'border-border hover:border-text-muted'}`}
      style={{ width: TILE, height: TILE }}>
      {hasInput(node.kind) && <Handle type="target" position={Position.Left} isConnectableStart={false} />}
      <PartIcon kind={node.kind} size={26} className={mark === 'selected' ? 'text-accent' : 'text-text'} />
      <div className="mt-0.5 max-w-full truncate px-1 text-xs font-semibold">
        {mark === 'issue' ? '▲ ' : ''}
        {name}
        {node.replicas > 1 && <span className="font-mono font-normal text-text-muted"> ×{node.replicas}</span>}
      </div>
      {state.rps > 0 && (
        <div className="font-mono text-[10px] text-text-muted">
          {state.isCapacity ? '≤' : ''}
          {formatRps(state.rps)}/s
        </div>
      )}
      {shown && (
        <div className="absolute -right-2 -top-2 rounded-full border border-border bg-surface-2 px-1.5">
          <span className={`font-mono text-[10px] font-medium ${shown.text}`}>
            {shown.symbol} {Math.min(state.utilPct ?? 0, 999)}%
          </span>
        </div>
      )}
      {mark === 'chaos' && <div className="absolute -left-2 -top-2 rounded-full border border-warn bg-surface-2 px-1 text-[10px] text-warn">⚡</div>}
      {shown && (
        <div className="absolute bottom-1.5 left-2 right-2 h-1 overflow-hidden rounded-full bg-border">
          <div className={`h-1 rounded-full ${shown.bar}`} style={{ width: `${Math.min(state.utilPct ?? 0, 100)}%` }} />
        </div>
      )}
      {hasOutput(node.kind) && <Handle type="source" position={Position.Right} />}
    </div>
  );
});

function TrafficEdge({ id, sourceX, sourceY, targetX, targetY, data, selected }: EdgeProps<Edge<LinkData>>) {
  const c = curve({ x: sourceX, y: sourceY }, { x: targetX, y: targetY });
  const path = curvePath({ ...c, p3: { x: targetX - 6, y: targetY } });
  const style = data?.style ?? NO_FLOW;
  const stroke = selected ? color('dark', 'accent') : (data?.stroke ?? color('dark', 'border'));
  const length = Math.max(curveLength(c), 1);
  const dur = style.speed > 0 ? length / style.speed : 0;
  const mid = pointAt(c, 0.5);
  return (
    <g>
      {/* A wide invisible stroke makes the link easy to click. */}
      <path d={path} stroke="transparent" strokeWidth={16} fill="none" className="react-flow__edge-interaction" />
      <path id={id} d={path} stroke={stroke} strokeOpacity={0.7} strokeWidth={style.width} fill="none" strokeDasharray={style === NO_FLOW ? '4 4' : undefined} />
      <polygon points={`${targetX},${targetY} ${targetX - 8},${targetY - 5} ${targetX - 8},${targetY + 5}`} fill={stroke} />
      {!data?.reduceMotion &&
        dur > 0 &&
        Array.from({ length: style.particles }, (_, i) => (
          <circle key={i} r={3} fill={isDroppedParticle(style, i) ? color('dark', 'fail') : color('dark', 'flow')}>
            <animateMotion dur={`${dur}s`} begin={`-${(i * dur) / style.particles}s`} repeatCount="indefinite" path={path} />
          </circle>
        ))}
      {data?.reduceMotion && data.sent !== undefined && (
        <text x={mid.x} y={mid.y - 6} textAnchor="middle" fontSize={10} fill={color('dark', 'text-muted')}>
          {formatRps(data.sent)}/s
        </text>
      )}
    </g>
  );
}

const nodeTypes = { part: PartNode };
const edgeTypes = { traffic: TrafficEdge };

function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!m) return;
    const on = () => setReduce(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduce;
}

export interface CanvasProps {
  graph: Graph;
  prices?: Prices;
  frame?: ReplayFrame;
  peak?: number;
  editable?: boolean;
  selectedId?: string;
  selectedEdge?: number;
  chaosIds?: ReadonlySet<string>;
  failureId?: string;
  onSelect?: (id: string | undefined) => void;
  onSelectEdge?: (index: number | undefined) => void;
  onMove?: (id: string, pos: Point) => void;
  onLink?: (from: string, to: string) => void;
  onRefuse?: (error: string) => void;
  /** A part dropped from the palette: where, and the part it landed on, if any. */
  onDropPart?: (kind: ComponentKind, at: Point, onto?: string) => void;
}

export function DesignCanvas(props: CanvasProps) {
  const { graph, prices, frame, peak = 0, editable = false } = props;
  const reduceMotion = usePrefersReducedMotion();
  const flow = useReactFlow();
  // Positions of parts mid-drag; the graph only changes when the drag ends.
  const [dragging, setDragging] = useState<Record<string, Point>>({});

  const issues = useMemo(() => (editable ? check(graph) : []), [editable, graph]);
  const flagged = useMemo(() => new Set(issues.flatMap((i) => ('nodeId' in i ? [i.nodeId] : []))), [issues]);
  const ticks = useMemo(() => new Map(frame?.nodes.map((n) => [n.id, n])), [frame]);
  const live = useMemo(() => liveEdges(graph), [graph]);

  const nodes = useMemo<Node<PartData>[]>(
    () =>
      graph.nodes.map((n) => {
        const t = ticks.get(n.id);
        const state: TileState =
          frame && t
            ? { rps: t.load, isCapacity: false, health: t.health, utilPct: t.utilPct, dropped: t.dropped }
            : { rps: nodeCapacity(graph, n, prices), isCapacity: true };
        const mark: Mark =
          props.failureId === n.id
            ? 'failure'
            : props.selectedId === n.id
              ? 'selected'
              : props.chaosIds?.has(n.id)
                ? 'chaos'
                : flagged.has(n.id)
                  ? 'issue'
                  : undefined;
        return {
          id: n.id,
          type: 'part',
          position: dragging[n.id] ?? n.pos ?? { x: 0, y: 0 },
          data: { node: n, state, mark },
          selected: props.selectedId === n.id,
          draggable: editable,
          connectable: editable,
          width: TILE,
          height: TILE,
          // Tiles are a fixed size; telling React Flow so keeps edges drawn when nodes are rebuilt from the graph.
          measured: { width: TILE, height: TILE },
        };
      }),
    [graph, ticks, frame, prices, props.failureId, props.selectedId, props.chaosIds, flagged, dragging, editable],
  );

  const edges = useMemo<Edge<LinkData>[]>(
    () =>
      graph.edges.map((e, i) => {
        let style = live[i] ? IDLE_FLOW : NO_FLOW;
        let stroke = live[i] ? color('dark', 'text-muted') : color('dark', 'border');
        let sent: number | undefined;
        if (frame) {
          const l = frame.links[i] ?? { sent: 0, shed: 0 };
          const t = ticks.get(e.to);
          const lost = l.sent + l.shed > 0 ? l.shed / (l.sent + l.shed) : 0;
          const droppedThere = t && t.load > 0 ? t.dropped / t.load : 0;
          style = flowStyle(l.sent, peak, lost + (1 - lost) * droppedThere);
          sent = l.sent;
          stroke =
            t?.health === 'fail'
              ? color('dark', 'fail')
              : t?.health === 'warn'
                ? color('dark', 'warn')
                : l.sent > 0
                  ? color('dark', 'flow')
                  : color('dark', 'border');
        }
        return {
          id: `${i}:${e.from}>${e.to}`,
          source: e.from,
          target: e.to,
          type: 'traffic',
          selected: props.selectedEdge === i,
          data: { style, stroke, sent, reduceMotion },
        };
      }),
    [graph, live, frame, ticks, peak, props.selectedEdge, reduceMotion],
  );

  // Nodes are rebuilt from the graph, so React Flow re-reads their handles after each change; without
  // this, edges lose their anchor points after a drag and stop drawing.
  const updateInternals = useUpdateNodeInternals();
  const ids = useMemo(() => graph.nodes.map((n) => n.id), [graph]);
  useEffect(() => {
    updateInternals(ids);
  }, [ids, updateInternals]);

  // Keep the whole design in view when a part is added off screen.
  const count = graph.nodes.length;
  const seen = useRef(count);
  useEffect(() => {
    if (count > seen.current) {
      const box = document.querySelector('.react-flow')?.getBoundingClientRect();
      const added = graph.nodes.at(-1)?.pos;
      if (box && added) {
        const tl = flow.flowToScreenPosition(added);
        const br = flow.flowToScreenPosition({ x: added.x + TILE, y: added.y + TILE });
        if (tl.x < box.left || tl.y < box.top || br.x > box.right || br.y > box.bottom) void flow.fitView({ duration: 200, padding: 0.2 });
      }
    }
    seen.current = count;
  }, [count, graph, flow]);

  const onNodesChange = (changes: NodeChange<Node<PartData>>[]) => {
    for (const c of changes) {
      if (c.type !== 'position' || !c.position) continue;
      const pos = c.position;
      if (c.dragging) setDragging((d) => ({ ...d, [c.id]: pos }));
    }
  };

  const onDrop = (e: DragEvent) => {
    const kind = Number(e.dataTransfer.getData(PART_MIME)) as ComponentKind;
    if (!kind) return;
    e.preventDefault();
    const at = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const onto = nodeAt(graph, at, 8)?.id;
    props.onDropPart?.(kind, { x: at.x - TILE / 2, y: at.y - TILE / 2 }, onto);
  };

  return (
    <ReactFlow<Node<PartData>, Edge<LinkData>>
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStop={(_, n) => {
        setDragging((d) => {
          const next = { ...d };
          delete next[n.id];
          return next;
        });
        props.onMove?.(n.id, n.position);
      }}
      onNodeClick={(_, n) => props.onSelect?.(n.id)}
      onEdgeClick={(_, e) => props.onSelectEdge?.(edges.findIndex((x) => x.id === e.id))}
      onPaneClick={() => props.onSelect?.(undefined)}
      isValidConnection={(c) => !!c.source && !!c.target && !linkError(graph, c.source, c.target)}
      onConnect={(c: Connection) => props.onLink?.(c.source, c.target)}
      onConnectEnd={(_, state) => {
        // A link dropped on a part the rules refuse: say why.
        const to = state.toNode?.id;
        const from = state.fromNode?.id;
        if (from && to && !state.isValid) {
          const err = linkError(graph, from, to);
          if (err) props.onRefuse?.(err);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(PART_MIME)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={onDrop}
      nodesDraggable={editable}
      nodesConnectable={editable}
      deleteKeyCode={null}
      snapToGrid
      snapGrid={[8, 8]}
      connectionRadius={40}
      fitView
      fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      minZoom={0.4}
      maxZoom={2}
      colorMode="dark">
      <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color={color('dark', 'border')} />
      <Controls showInteractive={false} position="bottom-right" />
    </ReactFlow>
  );
}
