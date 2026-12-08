// The board: the request path as sockets on a dark grid. Parts are dragged from
// the tray onto the board (anywhere on it; each part has one socket) and dragged
// off to take them away. Tap works too: tap a tray part to add it, tap a placed
// part to select it and remove one. While a run plays, the same board shows
// traffic flowing down the wires, health on every part and chaos as it lands.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ComponentKind,
  Health,
  IDLE_FLOW,
  NO_FLOW,
  buildDesign,
  chaosBlurb,
  chaosLabel,
  flowStyle,
  isDroppedParticle,
  particleT,
  type FlowStyle,
  type Prices,
  type SimResult,
  type Slots,
} from '@arena/core';
import {
  PATH,
  SHIELDS,
  TRAY,
  affordable,
  canDrop,
  cost,
  drop,
  filled,
  lift,
  partIn,
  partKind,
  partName,
  partPrice,
  partShort,
  socketName,
  socketOf,
  type Part,
  type Socket,
} from './board-model';
import { Num, PartIcon } from './ui';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function buzz(ms: number) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Not every webview allows it.
  }
}

// ---------------------------------------------------------------- geometry

type Row = 'users' | 'cdn' | 'lb' | 'app' | 'cache' | 'db';
const ROWS: Row[] = ['users', 'cdn', 'lb', 'app', 'cache', 'db'];

interface Geo {
  tile: number;
  row: number;
  top: number;
  height: number;
}

/**
 * `banner` is room kept above the path for chaos banners while a run plays.
 * `fit` is the most height the board may take; rows (and tiles) shrink to fit it.
 */
function geo(compact: boolean, banner: number, fit?: number): Geo {
  const pad = compact ? 24 : 34;
  let row = compact ? 46 : 70;
  if (fit) row = compact ? Math.max(30, Math.min(46, Math.floor((fit - banner - pad * 2) / (ROWS.length - 1)))) : Math.max(40, Math.min(76, Math.floor((fit - banner - pad * 2) / (ROWS.length - 1))));
  const tile = compact ? Math.min(34, row - 8) : Math.min(48, row - 10);
  const top = pad + banner;
  return { tile, row, top, height: top + pad + row * (ROWS.length - 1) };
}

/** Where a row's tiles sit: replicas spread side by side, shrinking to fit half the board. */
interface Stack {
  /** Tile size. */
  s: number;
  /** Width of the whole row of tiles. */
  w: number;
  x0: number;
  /** Centre of each tile. */
  xs: number[];
}

function stackOf(g: Geo, compact: boolean, width: number, cx: number, n: number): Stack {
  const count = Math.max(n, 1);
  const gap = compact ? 3 : 5;
  const fit = Math.floor((width * 0.5 - (count - 1) * gap) / count);
  const s = count === 1 ? g.tile : Math.max(compact ? 16 : 26, Math.min(g.tile, fit));
  const w = count * s + (count - 1) * gap;
  const x0 = cx - w / 2;
  return { s, w, x0, xs: Array.from({ length: count }, (_, i) => x0 + s / 2 + i * (s + gap)) };
}

/** A wire between two rows: a stub down from each source tile, a bar across, a stub down to each target tile. */
interface Wire {
  key: string;
  from: number[];
  to: number[];
  y1: number;
  y2: number;
  mid: number;
  span: [number, number];
  style: FlowStyle;
  /** Requests a second drawn on this wire while playing. */
  rate?: number;
  dashed?: boolean;
}

function wirePath(w: Wire): string {
  return [
    ...w.from.map((x) => `M${x} ${w.y1}V${w.mid}`),
    w.span[1] > w.span[0] ? `M${w.span[0]} ${w.mid}H${w.span[1]}` : '',
    ...w.to.map((x) => `M${x} ${w.mid}V${w.y2}`),
  ].join('');
}

/** A point `p` (0..1) along the route from source x `sx` to target x `dx`. */
function along(p: number, sx: number, dx: number, y1: number, mid: number, y2: number): [number, number] {
  const a = mid - y1;
  const b = Math.abs(dx - sx);
  const c = y2 - mid;
  let d = p * (a + b + c);
  if (d <= a) return [sx, y1 + d];
  d -= a;
  if (d <= b) return [sx + Math.sign(dx - sx) * d, mid];
  return [dx, mid + d - b];
}

/** 1234 -> "1.2k". */
function rateText(n: number): string {
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return `${Math.round(n)}`;
}

/** How a node reads in a sentence. */
export const nodeWords: Record<string, string> = { client: 'users', cdn: 'the CDN', lb: 'the load balancer', app: 'the app servers', cache: 'the cache', db: 'the database' };

const rowOfNode = (id: string): Row => (id === 'client' ? 'users' : (id as Row));
const rowY = (g: Geo, r: Row) => g.top + ROWS.indexOf(r) * g.row;
// Shields spread evenly from the CDN row to just above the database row, so
// each has room for its name underneath and the last name stays on the board.
const shieldY = (g: Geo, i: number) => {
  const first = rowY(g, 'cdn');
  const last = rowY(g, 'db') - 16;
  return first + (i * (last - first)) / 2;
};

/** What each shield does, in a few words. */
export const shieldWhat: Record<string, string> = {
  failover: 'a standby takes over when a part fails',
  retryBackoff: 'failed calls are tried again, spaced out',
  circuitBreaker: 'stops calling a failing part, so callers fail fast',
};

// ---------------------------------------------------------------- drag controller

export interface Drag {
  part: Part;
  from: 'tray' | 'board';
  socket?: Socket;
  x: number;
  y: number;
  overBoard: boolean;
}

export interface DragController {
  boardRef: React.RefObject<HTMLDivElement | null>;
  drag: Drag | undefined;
  selected: Socket | undefined;
  setSelected: (s: Socket | undefined) => void;
  /** The socket that just took a part, and a key that changes on every drop so the pop replays. */
  landed: { socket: Socket; key: number } | undefined;
  note: string;
  begin: (e: ReactPointerEvent, part: Part, from: 'tray' | 'board', socket?: Socket) => void;
  place: (part: Part) => void;
  remove: (socket: Socket) => void;
}

export function useDragController(slots: Slots, onChange: (s: Slots) => void, disabled: boolean): DragController {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<Drag>();
  const [selected, setSelected] = useState<Socket>();
  const [landed, setLanded] = useState<{ socket: Socket; key: number }>();
  const [note, setNote] = useState('');
  const latest = useRef({ slots, onChange, disabled });
  latest.current = { slots, onChange, disabled };

  const place = useCallback((part: Part) => {
    const { slots: s, onChange: set, disabled: off } = latest.current;
    if (off) return;
    const out = drop(s, part);
    if (!out.ok) {
      setNote(out.reason === 'full' ? `That’s as many ${partShort[part]} as fit.` : `${partName[part]} is already on the board.`);
      buzz(30);
      return;
    }
    set(out.slots);
    setSelected(undefined);
    setLanded({ socket: socketOf(part), key: Date.now() });
    setNote(shieldWhat[part] ? `${partName[part]} on: ${shieldWhat[part]}.` : `${partName[part]} ${out.verb === 'swapped' ? 'swapped in' : 'added'}.`);
    buzz(12);
  }, []);

  const remove = useCallback((socket: Socket) => {
    const { slots: s, onChange: set, disabled: off } = latest.current;
    if (off) return;
    const next = lift(s, socket);
    if (!next) {
      setNote(socket === 'app' || socket === 'db' ? 'You need at least one.' : '');
      return;
    }
    set(next);
    setNote(`${partName[partIn(s, socket)]} removed.`);
    if (filled(next, socket) === 0) setSelected(undefined);
    buzz(8);
  }, []);

  const begin = useCallback(
    (e: ReactPointerEvent, part: Part, from: 'tray' | 'board', socket?: Socket) => {
      if (latest.current.disabled || e.button !== 0) return;
      const sx = e.clientX;
      const sy = e.clientY;
      let moved = false;
      const inBoard = (x: number, y: number) => {
        const r = boardRef.current?.getBoundingClientRect();
        return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      };
      const move = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        if (!moved) buzz(6);
        moved = true;
        setDrag({ part, from, socket, x: ev.clientX, y: ev.clientY, overBoard: inBoard(ev.clientX, ev.clientY) });
      };
      const end = (ev: PointerEvent, cancelled: boolean) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        setDrag(undefined);
        if (cancelled) return;
        const over = inBoard(ev.clientX, ev.clientY);
        if (!moved) {
          if (from === 'tray') place(part);
          else setSelected((cur) => (cur === socket ? undefined : socket));
          return;
        }
        if (from === 'tray' && over) place(part);
        if (from === 'board' && !over && socket) remove(socket);
      };
      const up = (ev: PointerEvent) => end(ev, false);
      const cancel = (ev: PointerEvent) => end(ev, true);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
    },
    [place, remove],
  );

  return { boardRef, drag, selected, setSelected, landed, note, begin, place, remove };
}

// ---------------------------------------------------------------- icons

const SHIELD_PATHS: Record<'failover' | 'retryBackoff' | 'circuitBreaker', string[]> = {
  failover: ['M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z', 'M9 10h6l-2-2M15 14H9l2 2'],
  retryBackoff: ['M19 12a7 7 0 1 1-2-4.9', 'M19 4v4h-4'],
  circuitBreaker: ['M3 12h5', 'M16 12h5', 'M8 12l7-5'],
};

export function PartGlyph({ part, size = 24, className = '' }: { part: Part; size?: number; className?: string }) {
  const kind = partKind[part];
  if (kind !== undefined) return <PartIcon kind={kind} size={size} className={className} />;
  const circles = part === 'circuitBreaker' ? [8, 16] : [];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      {SHIELD_PATHS[part as keyof typeof SHIELD_PATHS].map((d, i) => (
        <path key={i} d={d} />
      ))}
      {circles.map((cx) => (
        <circle key={cx} cx={cx} cy={12} r={1.6} />
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------- particles clock

/** Seconds since mount, updated every frame while `on`. Frozen at 0 under reduced motion. */
function useSeconds(on: boolean): number {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!on || reducedMotion()) return;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      setS((now - start) / 1000);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [on]);
  return s;
}

// ---------------------------------------------------------------- the board

type Tone = 'idle' | 'ok' | 'warn' | 'fail';

const toneOf = (h: Health | undefined): Tone => (h === Health.FAIL ? 'fail' : h === Health.WARN ? 'warn' : 'ok');

const TILE_LOOK: Record<Tone, string> = {
  idle: 'border-border text-flow tile-glow-flow',
  ok: 'border-flow/50 text-flow tile-glow-flow',
  warn: 'border-warn text-warn tile-glow-warn',
  fail: 'border-fail text-fail tile-glow-fail',
};

export interface Play {
  result: SimResult;
  /** Current tick. */
  t: number;
}

export interface BoardProps {
  slots: Slots;
  prices?: Prices;
  /** Drag and drop; omitted when the board is only for watching. */
  ctl?: DragController;
  play?: Play;
  compact?: boolean;
  /** Text for the users row when not playing, e.g. "250 → 1300/s". */
  usersNote?: ReactNode;
  /** The day's share of writes (0..100); writes skip the cache. */
  writePct?: number;
  /** The most height the board may take; rows shrink to fit. */
  fit?: number;
  className?: string;
}

export function Board({ slots, prices, ctl, play, compact = false, usersNote, writePct, fit, className = '' }: BoardProps) {
  const g = geo(compact, play ? (compact ? 28 : 52) : 0, fit);
  const wrap = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(343);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width));
    ro.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);

  const design = useMemo(() => buildDesign(slots), [slots]);
  const cx = compact ? width / 2 : width / 2 + 6;
  const railX = width - (compact ? 24 : 34);
  const seconds = useSeconds(true);

  const tick = play ? play.result.ticks[Math.min(play.t, play.result.ticks.length - 1)] : undefined;
  const failed = play?.result.failure && play.t >= play.result.failure.tick ? play.result.failure : undefined;
  const active = play ? play.result.events.filter((e) => play.t >= e.startTick && play.t < e.startTick + e.duration) : [];
  const peak = useMemo(() => (play ? Math.max(1, ...play.result.ticks.flatMap((k) => k.links.map((l) => l.sent))) : 1), [play?.result]);
  const lost = useMemo(() => (play ? play.result.ticks.slice(0, play.t + 1).reduce((a, k) => a + k.dropped, 0) : 0), [play?.result, play?.t]);

  const nodeTone = (id: string): Tone => {
    if (!tick) return 'idle';
    return toneOf(tick.nodes.find((n) => n.id === id)?.health);
  };

  const dragging = ctl?.drag;
  const target = dragging && dragging.from === 'tray' ? socketOf(dragging.part) : undefined;
  const targetOk = dragging ? canDrop(slots, dragging.part) : false;

  const stackFor = (id: string) => stackOf(g, compact, width, cx, id === 'client' ? 1 : filled(slots, id as Socket));

  // Writes go past the cache straight to the database, drawn as a dashed bypass beside it.
  const hasCache = slots.cache && writePct !== 0;
  const share = writePct === undefined ? undefined : writePct / 100;
  const bx = cx + g.tile / 2 + (compact ? 12 : 18);
  const lossAt = (id: string) => {
    const n = tick?.nodes.find((k) => k.id === id);
    return n && n.load > 0 ? n.dropped / n.load : 0;
  };
  let writes = 0;

  // Wires, one per design edge, with their traffic style.
  const wires: Wire[] = design.edges.map((e, i) => {
    const a = stackFor(e.from);
    const b = stackFor(e.to);
    const y1 = rowY(g, rowOfNode(e.from)) + a.s / 2 + 2;
    const y2 = rowY(g, rowOfNode(e.to)) - b.s / 2 - 2;
    const xs = [...a.xs, ...b.xs];
    if (hasCache && (e.to === 'cache' || e.from === 'cache')) xs.push(bx);
    let style: FlowStyle = IDLE_FLOW;
    let rate: number | undefined;
    if (tick) {
      const link = tick.links[i];
      const sent = link?.sent ?? 0;
      const loss = sent > 0 ? Math.min(1, ((link?.shed ?? 0) + sent * lossAt(e.to)) / sent) : 0;
      rate = sent;
      if (hasCache && share !== undefined) {
        if (e.to === 'cache') writes = Math.round(sent * share);
        if (e.from === 'cache') rate = Math.max(0, sent - writes);
      }
      style = flowStyle(rate, peak, loss);
    }
    // The bar (and the rate label) sits just above the target row, so a wire that skips an empty row keeps clear of it.
    const mid = Math.max(y1, Math.min(y2, rowY(g, rowOfNode(e.to)) - g.row / 2));
    return { key: `${e.from}-${e.to}`, from: a.xs, to: b.xs, y1, y2, mid, span: [Math.min(...xs), Math.max(...xs)], style, rate };
  });
  const into = wires.find((w) => w.key.endsWith('-cache'));
  const out = wires.find((w) => w.key.startsWith('cache-'));
  const bypass: Wire | undefined =
    hasCache && into && out
      ? {
          key: 'writes',
          from: [bx],
          to: [bx],
          y1: into.mid,
          y2: out.mid,
          mid: into.mid,
          span: [bx, bx],
          style: !tick ? IDLE_FLOW : share === undefined ? NO_FLOW : flowStyle(writes, peak, lossAt('db')),
          rate: tick && share !== undefined ? writes : undefined,
          dashed: true,
        }
      : undefined;
  const drawn = bypass ? [...wires, bypass] : wires;

  const shake = !!failed && !reducedMotion();
  // The run reached its last second without going down.
  const heldAll = !!play && !play.result.failure && play.t >= play.result.ticks.length - 1;

  return (
    <div
      ref={(el) => {
        wrap.current = el;
        if (ctl) ctl.boardRef.current = el;
      }}
      className={`board-grid relative isolate w-full select-none overflow-hidden rounded-2xl border ${heldAll ? 'board-held border-ok' : target ? 'border-accent/60' : 'border-border'} transition-shadow duration-base ${className}`}
      style={{ height: g.height }}
      onClick={(e) => {
        if (e.target === e.currentTarget) ctl?.setSelected(undefined);
      }}>
      <div key={failed ? 'down' : 'up'} className={`absolute inset-0 ${shake ? 'anim-shake' : ''}`}>
        {/* wires and particles */}
        <svg className="pointer-events-none absolute inset-0" width={width} height={g.height} aria-hidden>
          {drawn.map((w) => {
            const len = Math.max(w.y2 - w.y1, 1);
            const hot = w.style.dropped > 0;
            const d = wirePath(w);
            const tone = hot ? 'stroke-fail' : 'stroke-flow';
            return (
              <g key={w.key}>
                <path d={d} fill="none" strokeWidth={w.style.width + 4} strokeLinecap="round" strokeLinejoin="round" className={tone} opacity={0.08} />
                <path
                  d={d}
                  fill="none"
                  strokeWidth={Math.max(1.5, w.style.width * 0.6)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={w.dashed ? '3 4' : undefined}
                  className={tone}
                  opacity={w.dashed ? 0.55 : 0.35}
                />
                {Array.from({ length: w.style.particles }, (_, i) => {
                  const p = particleT(seconds, w.style, len, i);
                  const bad = isDroppedParticle(w.style, i);
                  const [x, y] = along(p, w.from[i % w.from.length]!, w.to[i % w.to.length]!, w.y1, w.mid, w.y2);
                  return (
                    <circle
                      key={i}
                      cx={x + (bad ? Math.sin(p * 9 + i) * 5 * p : 0)}
                      cy={y}
                      r={(compact ? 1.8 : 2.2) + w.style.width * 0.25}
                      className={bad ? 'fill-fail' : 'fill-flow'}
                      opacity={bad ? 1 - p * 0.6 : 0.95}
                    />
                  );
                })}
              </g>
            );
          })}
        </svg>

        {/* requests a second on each wire while playing */}
        {!compact && tick
          ? wires.map((w) =>
              w.rate !== undefined ? (
                <span
                  key={`rate-${w.key}`}
                  className={`pointer-events-none absolute font-mono text-[11px] leading-none ${w.style.dropped > 0 ? 'text-fail' : 'text-text-muted'}`}
                  style={{ right: `calc(100% - ${w.span[0] - 6}px)`, top: w.mid - 6 }}>
                  {rateText(w.rate)}/s
                </span>
              ) : null,
            )
          : null}
        {bypass ? (
          <span
            className="pointer-events-none absolute text-[11px] leading-tight text-text-muted"
            style={{ left: bx + 5, top: rowY(g, 'cache') - (compact ? 6 : 12) }}>
            writes
            {!compact ? (
              <>
                <br />
                <Num>{bypass.rate !== undefined ? `${rateText(bypass.rate)}/s` : writePct !== undefined ? `${writePct}%` : 'skip it'}</Num>
              </>
            ) : null}
          </span>
        ) : null}

        {/* users */}
        <Slot g={g} x={cx} y={rowY(g, 'users')}>
          <div className={`flex h-full w-full items-center justify-center rounded-full border bg-surface-2 ${TILE_LOOK[tick ? 'ok' : 'idle']}`}>
            <PartIcon kind={ComponentKind.CLIENT} size={compact ? 18 : 22} />
          </div>
        </Slot>
        <Label g={g} x={cx - g.tile / 2} y={rowY(g, 'users')} compact={compact} title="Users" sub={tick ? <><Num>{tick.offered}</Num>/s</> : usersNote} />

        {/* the path */}
        {PATH.map((socket) => {
          const row = socket as Row;
          const n = filled(slots, socket);
          const part = partIn(slots, socket);
          const isTarget = target === socket;
          const y = rowY(g, row);
          if (n === 0) {
            // An empty socket sits beside the wire as a small "+" chip, so the wire reads as one clean line.
            const chip = compact ? 16 : 24;
            const lit = isTarget && targetOk;
            return (
              <div key={socket}>
                <div
                  aria-hidden
                  className={`absolute z-[1] flex items-center justify-center rounded-full border border-dashed bg-bg font-semibold leading-none transition-colors duration-fast ${
                    lit ? 'socket-target border-accent text-accent' : 'border-border text-text-muted'
                  } ${compact ? 'text-[11px]' : 'text-sm'}`}
                  style={{ left: cx + (compact ? 8 : 10), top: y - chip / 2, width: chip, height: chip }}>
                  +
                </div>
                <Label g={g} x={cx - (compact ? 6 : 8)} y={y} compact={compact} title={socketName[socket]} sub={compact ? undefined : `drop a ${partShort[socket as Part]}`} muted />
              </div>
            );
          }
          const tone = nodeTone(socket);
          const hits = active.filter((e) => e.targetId === socket);
          const culprit = failed?.nodeId === socket;
          const st = stackFor(socket);
          const stackW = st.w;
          const x0 = st.x0;
          const icon = compact ? (st.s >= 30 ? 18 : 12) : st.s >= 40 ? 24 : st.s >= 30 ? 18 : 14;
          const nt = tick?.nodes.find((k) => k.id === socket);
          const sel = ctl?.selected === socket;
          const popKey = ctl?.landed?.socket === socket ? ctl.landed.key : 0;
          return (
            <div key={socket}>
              {Array.from({ length: n }, (_, i) => (
                <div
                  key={`${i}-${part}-${i === n - 1 ? popKey : 0}`}
                  className={`absolute ${i === n - 1 && popKey ? 'anim-pop' : ''}`}
                  style={{ left: st.xs[i]! - st.s / 2, top: y - st.s / 2, width: st.s, height: st.s, zIndex: 2 + i }}>
                  <button
                    type="button"
                    tabIndex={i === n - 1 && ctl ? 0 : -1}
                    aria-label={i === n - 1 ? `${partName[part]}${n > 1 ? `, ${n} of them` : ''}. Drag off the board or select to remove one.` : undefined}
                    aria-pressed={ctl ? sel : undefined}
                    disabled={!ctl}
                    onPointerDown={ctl ? (e) => ctl.begin(e, part, 'board', socket) : undefined}
                    onClick={(e) => {
                      if (e.detail === 0 && ctl) ctl.setSelected(sel ? undefined : socket);
                    }}
                    style={{ touchAction: 'none', ['--slop' as string]: `${Math.max(0, (44 - st.s) / 2)}px` }}
                    className={`hit-slop flex h-full w-full items-center justify-center rounded-xl border bg-surface-2 transition-[box-shadow,border-color,color] duration-base focus-visible:shadow-glow focus-visible:outline-none disabled:cursor-default ${TILE_LOOK[tone]} ${
                      sel ? 'socket-target' : ''
                    } ${tone === 'fail' && !reducedMotion() ? 'anim-throb' : ''}`}>
                    <PartGlyph part={part} size={icon} />
                  </button>
                </div>
              ))}
              {hits.length > 0 ? (
                <span className="anim-pop absolute z-20 text-base text-warn" style={{ left: x0 - 14, top: y - st.s / 2 - 10 }} aria-hidden>
                  ⚡
                </span>
              ) : null}
              {culprit ? (
                <span className="anim-pop absolute z-20 rounded-full bg-fail px-1.5 text-[11px] font-bold text-text" style={{ left: x0 + stackW - 8, top: y + st.s / 2 - 12 }}>
                  ✕
                </span>
              ) : null}
              <Label
                g={g}
                x={x0}
                y={y}
                compact={compact}
                title={n > 1 ? `${partShort[part]} ×${n}` : partName[part]}
                tone={tone === 'idle' ? undefined : tone}
                sub={
                  nt ? (
                    nt.health === Health.FAIL ? (
                      '✕ down'
                    ) : (
                      <>
                        <Num>{nt.utilPct}%</Num> busy
                      </>
                    )
                  ) : compact ? undefined : (
                    <>
                      cost <Num>{partPrice(part, prices) * n}</Num>
                    </>
                  )
                }
              />
              {sel && ctl ? (
                <button
                  type="button"
                  className="anim-rise absolute z-30 flex h-8 items-center gap-1 rounded-lg border border-fail/60 bg-surface px-2.5 text-xs font-semibold text-fail"
                  style={{ left: Math.min(x0 + stackW + 10, width - 84), top: y - 16 }}
                  onClick={() => ctl.remove(socket)}>
                  {socket === 'app' || socket === 'db' ? (n > 1 ? '− One' : 'Keep 1') : '✕ Remove'}
                </button>
              ) : null}
            </div>
          );
        })}

        {/* resilience rail */}
        {!compact || SHIELDS.some((s) => filled(slots, s) > 0) ? (
          <>
            <p
              className="absolute text-[11px] font-semibold uppercase tracking-wider text-text-muted"
              style={{ left: railX - 32, top: shieldY(g, 0) - (compact ? 15 : 20) - 18, width: 64, textAlign: 'center' }}>
              Shields
            </p>
            {SHIELDS.map((socket, i) => {
              const on = filled(slots, socket) > 0;
              const part = socket as Part;
              const y = shieldY(g, i);
              const r = compact ? 15 : 22;
              const isTarget = target === socket;
              const sel = ctl?.selected === socket;
              const popKey = ctl?.landed?.socket === socket ? ctl.landed.key : 0;
              return (
                <div key={socket} className="absolute" style={{ left: railX - r, top: y - r, width: r * 2, height: r * 2 }}>
                  {on ? (
                    <button
                      key={popKey}
                      type="button"
                      aria-label={`${partName[part]} is on. Drag off the board or select to remove.`}
                      aria-pressed={ctl ? sel : undefined}
                      disabled={!ctl}
                      onPointerDown={ctl ? (e) => ctl.begin(e, part, 'board', socket) : undefined}
                      onClick={(e) => {
                        if (e.detail === 0 && ctl) ctl.setSelected(sel ? undefined : socket);
                      }}
                      style={{ touchAction: 'none' }}
                      className={`flex h-full w-full items-center justify-center rounded-full border border-accent bg-surface-2 text-accent ${popKey ? 'anim-pop' : ''} ${sel ? 'socket-target' : ''}`}>
                      <PartGlyph part={part} size={compact ? 14 : 18} />
                    </button>
                  ) : (
                    <div
                      title={partName[part]}
                      className={`flex h-full w-full items-center justify-center rounded-full border-2 border-dashed ${isTarget && targetOk ? 'socket-target border-accent text-accent' : 'border-border text-border'}`}>
                      <PartGlyph part={part} size={compact ? 12 : 14} />
                    </div>
                  )}
                  {sel && ctl ? (
                    <button
                      type="button"
                      className="anim-rise absolute right-full top-1 z-30 mr-2 flex h-8 items-center whitespace-nowrap rounded-lg border border-fail/60 bg-surface px-2.5 text-xs font-semibold text-fail"
                      onClick={() => ctl.remove(socket)}>
                      ✕ Remove
                    </button>
                  ) : null}
                  {!compact ? (
                    <p
                      className={`pointer-events-none absolute left-1/2 top-full mt-0.5 w-16 -translate-x-1/2 text-center text-[11px] leading-tight ${on ? 'text-accent' : 'text-text-muted'}`}>
                      {partShort[part]}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </>
        ) : null}
      </div>

      {/* chaos and failure banners */}
      {play ? (
        <div className="pointer-events-none absolute inset-x-2 top-2 z-40 flex flex-col gap-1" aria-live="polite">
          {active.map((e) => (
            <div key={`${e.kind}-${e.startTick}`} className="anim-banner rounded-lg border border-warn/70 bg-surface/95 px-2.5 py-1.5 text-xs shadow-lg">
              <span className="font-semibold text-warn">⚡ {chaosLabel[e.kind] ?? 'Chaos'}</span>
              {e.targetId ? <span className="text-text"> hits {nodeWords[e.targetId] ?? e.targetId}</span> : null}
              {!compact ? <p className="truncate text-text-muted">{chaosBlurb[e.kind] ?? ''}</p> : null}
            </div>
          ))}
          {heldAll ? (
            <div className="anim-banner rounded-lg border border-ok bg-surface/95 px-2.5 py-1.5 text-xs font-semibold text-ok shadow-lg">
              ✓ Held all <Num>{play!.result.ticks.length}</Num> seconds
            </div>
          ) : null}
          {failed && active.length === 0 ? (
            <div className="anim-banner rounded-lg border border-fail bg-surface/95 px-2.5 py-1.5 text-xs font-semibold text-fail shadow-lg">
              ✕ Down at second <Num>{failed.tick + 1}</Num>: {nodeWords[failed.nodeId] ?? failed.nodeId} gave out
            </div>
          ) : null}
        </div>
      ) : null}
      {play ? (
        <p className="absolute bottom-2 right-3 z-40 text-[11px] text-text-muted">
          lost <Num className={lost > 0 ? 'text-fail' : 'text-text'}>{lost.toLocaleString()}</Num>
        </p>
      ) : null}
      {dragging && dragging.from === 'board' && !dragging.overBoard ? (
        <p className="absolute inset-x-0 bottom-2 z-40 text-center text-xs font-semibold text-fail">Let go to remove</p>
      ) : null}
    </div>
  );
}

function Slot({ g, x, y, children }: { g: Geo; x: number; y: number; children: ReactNode }) {
  return (
    <div className="absolute z-[1]" style={{ left: x - g.tile / 2, top: y - g.tile / 2, width: g.tile, height: g.tile }}>
      {children}
    </div>
  );
}

/** A part's name to the left of the path; `x` is the left edge of what it names. */
function Label({ g, x, y, title, sub, muted, tone, compact }: { g: Geo; x: number; y: number; title: string; sub?: ReactNode; muted?: boolean; tone?: Tone; compact: boolean }) {
  const right = x - 10;
  const color = tone === 'fail' ? 'text-fail' : tone === 'warn' ? 'text-warn' : muted ? 'text-text-muted' : 'text-text';
  return (
    <div className="pointer-events-none absolute text-right" style={{ right: `calc(100% - ${right}px)`, top: y - (compact ? 8 : 15), maxWidth: 130 }}>
      <p className={`truncate font-medium leading-tight ${compact ? 'text-[11px]' : 'text-[13px]'} ${color}`}>{title}</p>
      {sub ? <p className="truncate text-[11px] leading-tight text-text-muted">{sub}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- tray and ghost

/**
 * The parts. `row` is one line that scrolls sideways (phones): a sideways swipe
 * scrolls it, a drag upwards picks a part up. `grid` is three rows of three.
 */
export function Tray({
  slots,
  prices,
  budget,
  ctl,
  disabled,
  layout = 'row',
  suggest = [],
}: {
  slots: Slots;
  prices?: Prices;
  budget: number;
  ctl: DragController;
  disabled?: boolean;
  layout?: 'row' | 'grid';
  /** Parts to point a first-time player at. */
  suggest?: Part[];
}) {
  const row = layout === 'row';
  return (
    <div
      className={row ? '-mx-3 flex gap-1.5 overflow-x-auto px-3 pr-10' : 'grid grid-cols-3 gap-1.5'}
      style={row ? { scrollbarWidth: 'none', maskImage: 'linear-gradient(to right, black 85%, transparent)', WebkitMaskImage: 'linear-gradient(to right, black 85%, transparent)' } : undefined}
      role="group"
      aria-label="Parts. Drag one onto the board, or tap to add it.">
      {TRAY.map((part) => {
        const can = canDrop(slots, part);
        const fits = affordable(slots, part, prices, budget);
        const price = partPrice(part, prices);
        const swap = (part === 'sql' || part === 'nosql') && slots.db !== part;
        return (
          <button
            key={part}
            type="button"
            disabled={disabled}
            aria-label={`${swap ? 'Swap to' : 'Add'} ${partName[part]}, costs ${price}${can ? '' : ', already on the board'}`}
            onPointerDown={(e) => ctl.begin(e, part, 'tray')}
            onClick={(e) => {
              if (e.detail === 0) ctl.place(part);
            }}
            style={{ touchAction: row ? 'pan-x' : 'none' }}
            className={`flex h-[54px] ${row ? 'w-[60px] shrink-0' : ''} flex-col items-center justify-center gap-0.5 rounded-xl border bg-surface transition-[transform,opacity,border-color] duration-fast active:scale-95 focus-visible:shadow-glow focus-visible:outline-none disabled:opacity-40 ${
              ctl.drag?.part === part ? 'border-accent opacity-50' : can && suggest.includes(part) ? 'suggest-glow border-accent' : can ? 'border-border' : 'border-border opacity-45'
            }`}>
            <PartGlyph part={part} size={20} className={partKind[part] === undefined ? 'text-accent' : 'text-flow'} />
            <span className="text-[11px] font-medium leading-none text-text">{partShort[part]}</span>
            <Num className={`text-[11px] leading-none ${fits || !can ? 'text-text-muted' : 'text-fail'}`}>{can ? price : '✓'}</Num>
          </button>
        );
      })}
    </div>
  );
}

/** The part under the finger while dragging. */
export function Ghost({ ctl }: { ctl: DragController }) {
  const d = ctl.drag;
  if (!d) return null;
  const removing = d.from === 'board' && !d.overBoard;
  return createPortal(
    <div className="pointer-events-none fixed z-[100]" style={{ left: d.x - 28, top: d.y - 64 }}>
      <div
        className={`flex h-14 w-14 items-center justify-center rounded-2xl border-2 bg-surface-2 shadow-2xl ${
          removing ? 'border-fail text-fail' : d.overBoard ? 'socket-target border-accent text-accent' : 'border-flow text-flow'
        }`}
        style={{ transform: 'rotate(-4deg) scale(1.05)' }}>
        <PartGlyph part={d.part} size={28} />
      </div>
    </div>,
    document.body,
  );
}

export function useBudget(slots: Slots, prices: Prices | undefined) {
  return useMemo(() => cost(slots, prices), [slots, prices]);
}
