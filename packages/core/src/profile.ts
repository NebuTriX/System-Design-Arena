// Profiles, friends and leaderboards, shared by web and mobile: names, the
// rating graph's series, the streak heatmap's grid, and the words.
import { Format, type Rating } from './gen/arena/v1/match_pb';
import { Board, FriendState, type DayMark, type PlayerRef, type RatingPoint } from './gen/arena/v1/profile_pb';

/** A player's name: their handle, or "Player" and the end of their ID until they claim one. Mirrors the server. */
export function playerName(p: PlayerRef | undefined): string {
  if (!p) return 'Unknown player';
  if (p.handle) return p.handle;
  return `Player ${p.playerId.slice(-4)}`;
}

/** Where a player's profile lives in the apps: by handle, or by ID until they claim one. */
export function profileKey(p: PlayerRef): string {
  return p.handle || p.playerId;
}

/** The rules the server applies to handles, so forms can say so before sending. */
export function handleProblem(h: string): string | undefined {
  if (h.length < 3 || h.length > 20) return 'Use 3 to 20 characters.';
  if (!/^[A-Za-z0-9_]+$/.test(h)) return 'Use letters, digits and underscores only.';
  return undefined;
}

export const boardLabel: Record<Board, string> = {
  [Board.UNSPECIFIED]: 'Global',
  [Board.GLOBAL]: 'Global',
  [Board.COLLEGE]: 'College',
  [Board.FRIENDS]: 'Friends',
};

/** What the friend button says and does for each state. */
export const friendAction: Record<FriendState, { label: string; action?: 'send' | 'accept' | 'remove' }> = {
  [FriendState.UNSPECIFIED]: { label: '' },
  [FriendState.SELF]: { label: '' },
  [FriendState.NONE]: { label: 'Add friend', action: 'send' },
  [FriendState.FRIENDS]: { label: '✓ Friends · Remove', action: 'remove' },
  [FriendState.REQUEST_SENT]: { label: 'Request sent · Cancel', action: 'remove' },
  [FriendState.REQUEST_RECEIVED]: { label: 'Accept friend request', action: 'accept' },
};

/** The rating in a format, or undefined when it has never been played. */
export function ratingIn(ratings: Rating[], f: Format): Rating | undefined {
  const r = ratings.find((x) => x.format === f);
  return r && r.games > 0 ? r : undefined;
}

export interface Series {
  /** Ratings in game order, starting from the 1200 every player starts at. */
  values: number[];
  min: number;
  max: number;
}

/** One format's rating graph: the start rating, then the rating after each game. */
export function ratingSeries(history: RatingPoint[], f: Format, start = 1200): Series {
  const values = [start, ...history.filter((p) => p.format === f).map((p) => p.rating)];
  return { values, min: Math.min(...values), max: Math.max(...values) };
}

/** Points for an SVG polyline of a series in a width × height box, with a little padding. */
export function seriesPoints(s: Series, width: number, height: number, pad = 4): string {
  const span = Math.max(s.max - s.min, 50);
  const mid = (s.max + s.min) / 2;
  const lo = mid - span / 2;
  const n = s.values.length;
  return s.values
    .map((v, i) => {
      const x = n === 1 ? width / 2 : pad + ((width - 2 * pad) * i) / (n - 1);
      const y = height - pad - ((height - 2 * pad) * (v - lo)) / span;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export type HeatLevel = 'none' | 'played' | 'solved' | 'future';

export interface HeatCell {
  date: string;
  level: HeatLevel;
}

const DAY_MS = 86_400_000;

function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The streak heatmap: `weeks` columns of seven days (Monday on top) ending
 * with the week that holds `today`. Days after today are 'future'.
 */
export function heatmap(days: DayMark[], today: string, weeks = 26): HeatCell[][] {
  const marks = new Map(days.map((d) => [d.date, d.solved]));
  // getUTCDay: Sunday 0 … Saturday 6; Monday-first index.
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(today, -dow - 7 * (weeks - 1));
  const out: HeatCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: HeatCell[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, w * 7 + d);
      const solved = marks.get(date);
      col.push({ date, level: date > today ? 'future' : solved === undefined ? 'none' : solved ? 'solved' : 'played' });
    }
    out.push(col);
  }
  return out;
}

/** "Rank 12 of 340" for a board's own row. */
export function boardRankText(rank: number, total: number): string {
  return total > 0 ? `Rank ${rank} of ${total}` : `Rank ${rank}`;
}
