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
