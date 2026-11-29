// Small building blocks, matching apps/play's ui.tsx so the Reddit game looks
// like Arena. (Candidates for a shared web UI package after the hackathon.)
import { GLYPH_STROKE, partGlyph, trafficCurve, type ComponentKind, type Scenario } from '@arena/core';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function Num({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`font-mono font-medium tabular-nums ${className}`}>{children}</span>;
}

export function Button({
  variant = 'primary',
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' }) {
  const look = {
    primary: 'bg-accent hover:bg-accent-hover text-text',
    secondary: 'border border-border bg-surface-2 hover:bg-surface text-text',
    ghost: 'hover:bg-surface-2 text-text-muted hover:text-text',
  }[variant];
  return (
    <button
      type="button"
      className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${look} ${className}`}
      {...rest}
    />
  );
}

export function Meter({ value, max, tone = 'accent', label }: { value: number; max: number; tone?: 'accent' | 'ok' | 'warn' | 'fail'; label: string }) {
  const pct = max > 0 ? Math.min(Math.max(value / max, 0), 1) * 100 : 0;
  const fill = { accent: 'bg-accent', ok: 'bg-ok', warn: 'bg-warn', fail: 'bg-fail' }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-1.5 overflow-hidden rounded-full bg-border">
      <div className={`h-1.5 rounded-full transition-[width] duration-base ${fill}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Toggle({ label, price, on, onChange, disabled }: { label: string; price?: number; on: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onChange}
      className={`flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none disabled:opacity-40 ${
        on ? 'border-accent bg-surface-2 text-text' : 'border-border bg-surface text-text-muted hover:text-text'
      }`}>
      <span aria-hidden className={on ? 'text-accent' : 'text-text-muted'}>
        {on ? '✓' : '+'}
      </span>
      {label}
      {price ? <Num className="text-xs text-text-muted">{price}</Num> : null}
    </button>
  );
}

export function Stepper({ value, min, max, onChange, label, disabled }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string; disabled?: boolean }) {
  const step =
    'h-10 w-10 rounded-lg border border-border bg-surface-2 text-lg text-text hover:bg-surface disabled:opacity-40 focus-visible:shadow-glow focus-visible:outline-none';
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label={`Fewer ${label}`} disabled={disabled || value <= min} onClick={() => onChange(value - 1)} className={step}>
        −
      </button>
      <Num className="w-6 text-center">{value}</Num>
      <button type="button" aria-label={`More ${label}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)} className={step}>
        +
      </button>
    </div>
  );
}

export function PartIcon({ kind, size = 24, className = '' }: { kind: ComponentKind; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className} fill="none" stroke="currentColor" strokeWidth={GLYPH_STROKE} strokeLinecap="round" strokeLinejoin="round">
      {partGlyph(kind).map((s, i) => {
        switch (s.t) {
          case 'rect':
            return <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} />;
          case 'circle':
            return <circle key={i} cx={s.cx} cy={s.cy} r={s.r} />;
          case 'ellipse':
            return <ellipse key={i} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} />;
          case 'path':
            return <path key={i} d={s.d} />;
        }
      })}
    </svg>
  );
}

const CW = 240;
const CH = 48;

export function TrafficChart({ scenario, className = '' }: { scenario: Scenario; className?: string }) {
  const curve = trafficCurve(scenario);
  const step = CW / Math.max(curve.length - 1, 1);
  const line = curve.map((v, i) => `${(i * step).toFixed(1)},${(CH - 2 - v * (CH - 4)).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${CW} ${CH}`} preserveAspectRatio="none" aria-hidden className={`h-10 w-full ${className}`}>
      <polygon points={`0,${CH} ${line} ${CW},${CH}`} className="fill-flow" opacity={0.15} />
      <polyline points={line} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke" className="stroke-flow" />
    </svg>
  );
}

/** Time left until a moment, as "5h 12m" or "12m". */
export function timeLeft(untilMs: number, nowMs: number): string {
  const mins = Math.max(0, Math.ceil((untilMs - nowMs) / 60_000));
  const h = Math.floor(mins / 60);
  return h > 0 ? `${h}h ${mins % 60}m` : `${mins}m`;
}
