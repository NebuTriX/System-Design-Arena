// Pieces shared by the profile, leaderboard and friends pages.
import {
  clanKey,
  clanTag,
  heatmap,
  playerName,
  profileKey,
  ratingSeries,
  seriesPoints,
  type ClanRef,
  type DayMark,
  type Format,
  type PlayerRef,
  type RatingPoint,
} from '@arena/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { Num } from '@/components/ui';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 ${className}`}>{children}</section>;
}

/** A clan's [TAG] linking to its page; the name rides along for screen readers and on hover. */
export function ClanTag({ clan, className = '' }: { clan?: ClanRef; className?: string }) {
  if (!clan) return null;
  return (
    <Link
      to="/clans/$tag"
      params={{ tag: clanKey(clan) }}
      title={clan.name}
      aria-label={`Clan ${clan.name}`}
      className={`font-mono text-xs font-medium text-text-muted hover:text-accent focus-visible:shadow-glow focus-visible:outline-none ${className}`}>
      {clanTag(clan)}
    </Link>
  );
}

/** A player's name linking to their profile, with their clan's tag when asked and they have one. */
export function PlayerLink({ player, clan = false }: { player?: PlayerRef; clan?: boolean }) {
  if (!player) return <span className="text-text-muted">Unknown player</span>;
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      {clan && <ClanTag clan={player.clan} className="shrink-0" />}
      <Link to="/u/$handle" params={{ handle: profileKey(player) }} className="truncate font-medium hover:text-accent focus-visible:shadow-glow focus-visible:outline-none">
        {playerName(player)}
      </Link>
    </span>
  );
}

/** A row of mutually exclusive choices; the chosen one has a check mark as well as the accent. */
export function Tabs<T extends string | number>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.value)}
            className={`flex h-8 items-center gap-1 rounded-lg border px-3 text-sm font-medium transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none ${
              on ? 'border-accent bg-surface-2 text-text' : 'border-border text-text-muted hover:text-text'
            }`}>
            {on && <span className="text-accent">✓</span>}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const W = 520;
const H = 140;

/** A format's rating after each game, from the 1200 every player starts at. */
export function RatingGraph({ history, format }: { history: RatingPoint[]; format: Format }) {
  const s = ratingSeries(history, format);
  const games = s.values.length - 1;
  if (games === 0) return <p className="text-sm text-text-muted">No rated games in this format yet.</p>;
  const now = s.values[games];
  const change = now - s.values[0];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline gap-3 text-sm text-text-muted">
        <span>
          Now <Num className="text-lg text-text">{now}</Num>
        </span>
        <span>
          <Num className={change > 0 ? 'text-ok' : change < 0 ? 'text-fail' : ''}>
            {change > 0 ? '▲ +' : change < 0 ? '▼ ' : ''}
            {change}
          </Num>{' '}
          from 1200
        </span>
        <span>
          Peak <Num className="text-text">{s.max}</Num>
        </span>
        <span>
          <Num className="text-text">{games}</Num> {games === 1 ? 'game' : 'games'}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Rating from 1200 to ${now} over ${games} games, peak ${s.max}`} className="h-36 w-full">
        <line x1={0} x2={W} y1={H - 1} y2={H - 1} className="stroke-border" strokeWidth={1} />
        <polyline points={seriesPoints(s, W, H, 8)} fill="none" className="stroke-accent" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </div>
  );
}

const CELL = { none: 'bg-surface-2', played: 'bg-warn', solved: 'bg-ok', future: 'bg-transparent' } as const;

/** Daily Outage days like a contribution graph: Monday at the top, weeks left to right. */
export function Heatmap({ days, today, weeks = 26 }: { days: DayMark[]; today: string; weeks?: number }) {
  const grid = heatmap(days, today, weeks);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-[3px] overflow-x-auto" role="img" aria-label={`${days.length} Daily Outages played in the last year`}>
        {grid.map((week, w) => (
          <div key={w} className="flex flex-col gap-[3px]">
            {week.map((c) => (
              <span key={c.date} title={`${c.date}: ${c.level === 'solved' ? 'solved' : c.level === 'played' ? 'played' : 'not played'}`} className={`h-3 w-3 rounded-sm ${CELL[c.level]}`} />
            ))}
          </div>
        ))}
      </div>
      <div className="flex gap-3 text-xs text-text-muted">
        <span className="flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-ok" /> Solved
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-warn" /> Played
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-surface-2" /> Missed
        </span>
      </div>
    </div>
  );
}
