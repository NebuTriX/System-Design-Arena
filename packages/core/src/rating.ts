// Elo maths. Clients use it to show projected changes; the server is authoritative.
export const DEFAULT_RATING = 1200;
export const K_FACTOR = 32;

export function expectedScore(rating: number, opponent: number): number {
  return 1 / (1 + 10 ** ((opponent - rating) / 400));
}

/** score: 1 win, 0.5 draw, 0 loss. */
export function nextRating(rating: number, opponent: number, score: number): number {
  return Math.round(rating + K_FACTOR * (score - expectedScore(rating, opponent)));
}

/** A rank's colour token (tokens.json `rank.*`, Tailwind `text-rank-*`). */
export type RankToken = 'intern' | 'junior' | 'sde' | 'senior' | 'staff' | 'principal';

export interface Rank {
  token: RankToken;
  name: string;
  /** Lowest rating in the rank. */
  min: number;
}

/**
 * The six ranks, lowest first. A new player (1200) starts as a Junior. The
 * seventh colour in the tokens, Distinguished, is not a rank yet.
 */
export const RANKS: readonly Rank[] = [
  { token: 'intern', name: 'Intern', min: -Infinity },
  { token: 'junior', name: 'Junior', min: 1100 },
  { token: 'sde', name: 'SDE', min: 1300 },
  { token: 'senior', name: 'Senior', min: 1500 },
  { token: 'staff', name: 'Staff', min: 1700 },
  { token: 'principal', name: 'Principal', min: 1900 },
];

export function rankOf(rating: number): Rank {
  let out = RANKS[0]!;
  for (const r of RANKS) if (rating >= r.min) out = r;
  return out;
}
