// The home page's illustration: a small architecture with live traffic, a chaos hit,
// and the two things a match ends with (the simulator's verdict and Gemini's coaching).
import { ComponentKind, GLYPH_STROKE, partGlyph } from '@arena/core';

type Tile = { id: string; kind: ComponentKind; label: string; x: number; y: number; tone?: 'ok' | 'warn' };

const S = 64; // tile size in viewBox units
const TILES: Tile[] = [
  { id: 'client', kind: ComponentKind.CLIENT, label: 'Users', x: 16, y: 148 },
  { id: 'cdn', kind: ComponentKind.CDN, label: 'CDN', x: 124, y: 148 },
  { id: 'lb', kind: ComponentKind.LOAD_BALANCER, label: 'Load balancer', x: 232, y: 148 },
  { id: 'app1', kind: ComponentKind.APP_SERVER, label: 'App ×3', x: 340, y: 64 },
  { id: 'app2', kind: ComponentKind.QUEUE, label: 'Queue', x: 340, y: 232 },
  { id: 'cache', kind: ComponentKind.CACHE, label: 'Cache', x: 448, y: 64 },
  { id: 'db', kind: ComponentKind.SQL_DB, label: 'SQL + replica', x: 448, y: 232, tone: 'warn' },
];
const LINKS: [string, string, boolean?][] = [
  ['client', 'cdn'],
  ['cdn', 'lb'],
  ['lb', 'app1'],
  ['lb', 'app2', true],
  ['app1', 'cache'],
  ['app2', 'db', true],
  ['cache', 'db', true],
];

const at = (id: string) => TILES.find((t) => t.id === id)!;

function path(a: Tile, b: Tile) {
  const ax = a.x + S,
    ay = a.y + S / 2,
    bx = b.x,
    by = b.y + S / 2;
  if (a.x === b.x) return `M${a.x + S / 2} ${a.y + S} L${b.x + S / 2} ${b.y}`;
  const mx = (ax + bx) / 2;
  return `M${ax} ${ay} C${mx} ${ay} ${mx} ${by} ${bx} ${by}`;
}

export function HeroDiagram() {
  return (
    <div className="relative mx-auto w-full max-w-[640px]">
      <div className="rounded-3xl border border-border p-3 shadow-[0_0_80px_-20px] shadow-accent/40">
        <div className="rounded-2xl border border-border bg-surface p-4">
          <div className="mb-2 flex items-center justify-between text-xs text-text-muted">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-ok motion-safe:animate-pulse" aria-hidden />
              Live replay · seed <span className="font-mono">8f21c4</span>
            </span>
            <span className="font-mono">
              <span className="text-text">1,420</span> rps
            </span>
          </div>
          <svg viewBox="0 0 528 320" className="w-full" role="img" aria-label="An example architecture: users, CDN, load balancer, app servers, a queue, a cache and a SQL database with traffic flowing through it while the database takes a chaos hit.">
            {LINKS.map(([a, b, slow]) => {
              const d = path(at(a), at(b));
              return (
                <g key={a + b}>
                  <path d={d} fill="none" className="stroke-border" strokeWidth={2} />
                  <path d={d} fill="none" className={`stroke-flow flow-line ${slow ? 'slow' : ''}`} strokeWidth={3} />
                </g>
              );
            })}
            {TILES.map((t) => (
              <g key={t.id} transform={`translate(${t.x} ${t.y})`}>
                <rect width={S} height={S} rx={14} className={`fill-surface-2 ${t.tone === 'warn' ? 'stroke-warn' : 'stroke-border'}`} strokeWidth={t.tone === 'warn' ? 2 : 1.5} />
                <rect x={10} y={S - 9} width={S - 20} height={3} rx={1.5} className="fill-border" />
                <rect x={10} y={S - 9} width={t.tone === 'warn' ? 34 : 22} height={3} rx={1.5} className={t.tone === 'warn' ? 'fill-warn' : 'fill-ok'} />
                <g transform="translate(18 12) scale(1.15)" fill="none" strokeWidth={GLYPH_STROKE} strokeLinecap="round" strokeLinejoin="round" className={t.tone === 'warn' ? 'stroke-warn' : 'stroke-text'}>
                  {partGlyph(t.kind).map((s, i) =>
                    s.t === 'rect' ? (
                      <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} />
                    ) : s.t === 'circle' ? (
                      <circle key={i} cx={s.cx} cy={s.cy} r={s.r} />
                    ) : s.t === 'ellipse' ? (
                      <ellipse key={i} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} />
                    ) : (
                      <path key={i} d={s.d} />
                    ),
                  )}
                </g>
                <text x={S / 2} y={S + 16} textAnchor="middle" className="fill-text-muted font-sans text-[11px]">
                  {t.label}
                </text>
              </g>
            ))}
            <g transform="translate(424 196)">
              <rect width={112} height={22} rx={11} className="fill-warn" />
              <text x={56} y={15} textAnchor="middle" className="fill-bg font-sans text-[11px] font-semibold">
                ⚡ DB failover
              </text>
            </g>
          </svg>
        </div>
      </div>

      {/* The verdict: same seed, same traffic, the simulator decides. */}
      <div className="float-card absolute -bottom-6 -left-2 hidden w-56 rounded-2xl border border-border bg-surface-2 p-3 text-xs shadow-xl sm:block md:-left-8">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-semibold text-ok">✓ Win</span>
          <span className="font-mono text-ok">+17</span>
        </div>
        <div className="flex items-baseline justify-between">
          <span className="text-text-muted">You</span>
          <span className="font-mono text-base font-semibold">874</span>
        </div>
        <div className="flex items-baseline justify-between">
          <span className="text-text-muted">✦ Gemini Staff</span>
          <span className="font-mono text-base text-text-muted">812</span>
        </div>
      </div>

      {/* The coach: Gemini explains, but only fixes the simulator checked. */}
      <div className="float-card absolute -right-2 -top-6 hidden w-60 rounded-2xl border border-accent bg-surface-2 p-3 text-xs shadow-xl [animation-delay:-2.5s] sm:block md:-right-6">
        <div className="mb-1 font-semibold text-accent">✦ Gemini coach</div>
        <p className="leading-snug text-text-muted">Add a read replica before the failover hits.</p>
        <p className="mt-1.5 font-mono text-ok">
          ✓ 612 → 874 <span className="font-sans text-text-muted">· simulator-checked</span>
        </p>
      </div>
    </div>
  );
}
