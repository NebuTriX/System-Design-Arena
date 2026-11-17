// Small words and orders for the profile, leaderboard and friends screens.
import { Board, Format } from '@arena/core';

/** Formats in the order mobile shows them: Quick Build is touch-first, so it leads. */
export const FORMATS = [Format.QUICK_BUILD, Format.BLITZ] as const;

export const formatName: Partial<Record<Format, string>> = {
  [Format.QUICK_BUILD]: 'Quick Build',
  [Format.BLITZ]: 'Blitz',
};

export const BOARDS = [Board.GLOBAL, Board.CLAN, Board.FRIENDS] as const;

/** The board a `?board=` route param opens on: `friends`, `clan`, or the global board for anything else. */
export function boardFromParam(param: string | undefined): Board {
  if (param === 'friends') return Board.FRIENDS;
  if (param === 'clan') return Board.CLAN;
  return Board.GLOBAL;
}

/** The word after a member count: "1 member", "2 members". */
export function memberWord(n: number): string {
  return n === 1 ? 'member' : 'members';
}

/** Invite codes are 8 characters; tidy what the player typed or pasted. */
export function tidyInviteCode(s: string): string {
  return s.replace(/\s+/g, '').toUpperCase().slice(0, 8);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14 Nov 2026" for a protobuf timestamp, in UTC so every device says the same; empty when unset. */
export function shortDate(ts: { seconds: bigint } | undefined): string {
  if (!ts) return '';
  const d = new Date(Number(ts.seconds) * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The word after a request count: "1 request", "2 requests". */
export function requestWord(n: number): string {
  return n === 1 ? 'request' : 'requests';
}

/** Today in India (the Daily Outage day), for when the server's date is not to hand. */
export function indiaToday(now = Date.now()): string {
  return new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10);
}
