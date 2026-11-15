// Small building blocks matching the mobile app's ui.tsx, in plain DOM + Tailwind.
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
      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${look} ${className}`}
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
      className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none disabled:opacity-40 ${
        on ? 'border-accent bg-surface-2 text-text' : 'border-border bg-surface text-text-muted hover:text-text'
      }`}>
      {on && <span className="text-accent">✓</span>}
      {label}
      {price ? <Num className="text-xs text-text-muted">{price}</Num> : null}
    </button>
  );
}

export function Stepper({
  value,
  min,
  max,
  onChange,
  label,
  disabled,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  label: string;
  disabled?: boolean;
}) {
  const step = 'h-8 w-8 rounded-lg border border-border bg-surface-2 text-text hover:bg-surface disabled:opacity-40 focus-visible:shadow-glow focus-visible:outline-none';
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

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg bg-surface-2 px-3 py-2">
      <div className="text-xs text-text-muted">{label}</div>
      <Num className="text-sm">{value}</Num>
    </div>
  );
}
