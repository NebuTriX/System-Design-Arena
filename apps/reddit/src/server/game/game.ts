// Hold the Line game rules on top of Redis: attempts, best scores, the day's
// spread, streaks and the board. The simulator itself is passed in, so these
// rules are tested without WebAssembly.
import { create, fromJsonString, toJsonString } from '@bufbuild/protobuf';
import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import {
  DesignSchema,
  HoldBoardEntrySchema,
  HoldBoardResponseSchema,
  HoldMeSchema,
  HoldRunResponseSchema,
  HoldStatsSchema,
  HoldStreakSchema,
  HoldShareResponseSchema,
  HoldTeaserResponseSchema,
  HoldYesterdayResponseSchema,
  buildDesign,
  defaultSlots,
  HoldTodayResponseSchema,
  slotsFromDesign,
  type Design,
  type HoldBoardResponse,
  type HoldMe,
  type HoldRunRequest,
  type HoldRunResponse,
  type HoldStats,
  type HoldStreak,
  type HoldShareResponse,
  type HoldTeaserResponse,
  type HoldTodayResponse,
  type HoldYesterdayResponse,
  type Prices,
  type SimResult,
} from '@arena/core';
import { ATTEMPTS_PER_DAY, calendarDay, dayNumberAt, publicDay, type CalendarDay } from './calendar';
import type { Kv } from './kv';
import { designWords } from '../../shared/design-words';

export type Player = { userId: string; username: string } | undefined;

/** Runs one design on the day's scenario and seed. */
export type Simulate = (day: CalendarDay, design: Design) => Promise<SimResult>;

export class GameError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 429,
    message: string,
  ) {
    super(message);
  }
}

const BUCKETS = 10;
const keys = {
  best: (n: number) => `hold:${n}:best`,
  runs: (n: number) => `hold:${n}:runs`,
  hist: (n: number) => `hold:${n}:hist`,
  attempts: (n: number) => `hold:${n}:attempts`,
  shared: (n: number) => `hold:${n}:shared`,
  names: 'hold:names',
  streaks: 'hold:streaks',
  longest: 'hold:longest',
  reveals: 'hold:reveals',
};

/** Streak lengths that unlock a user flair, and the flair they set. */
export const MILESTONES: Record<number, string> = {
  3: '🔥 3-day on-call',
  7: '🔥 7-day on-call',
  30: '🔥 30-day on-call',
};

/** Sets a player's user flair in the subreddit (the Devvit server passes Reddit's). */
export type SetFlair = (username: string, text: string) => Promise<void>;

type StoredRun = { score: number; design: string; at: number };
type StoredStreak = { last: number; current: number; best: number };

const bucketOf = (score: number) => Math.min(BUCKETS - 1, Math.max(0, Math.floor(score / 100)));

export function currentDay(nowMs: number): CalendarDay {
  const day = calendarDay(dayNumberAt(nowMs));
  if (!day) throw new GameError(404, 'No Hold the Line today. Check back soon.');
  return day;
}

async function storedRuns(kv: Kv, n: number, userId: string): Promise<StoredRun[]> {
  const raw = await kv.hGet(keys.runs(n), userId);
  return raw ? (JSON.parse(raw) as StoredRun[]) : [];
}

async function storedStreak(kv: Kv, userId: string): Promise<StoredStreak> {
  const raw = await kv.hGet(keys.streaks, userId);
  return raw ? (JSON.parse(raw) as StoredStreak) : { last: 0, current: 0, best: 0 };
}

/** The streak as of day n: broken once a whole day has passed unplayed. */
function streakView(s: StoredStreak, n: number): HoldStreak {
  return create(HoldStreakSchema, { current: s.last >= n - 1 ? s.current : 0, best: s.best });
}

async function stats(kv: Kv, day: CalendarDay, revealPar: boolean): Promise<HoldStats> {
  const [players, hist, top] = await Promise.all([
    kv.zCard(keys.best(day.number)),
    kv.hGetAll(keys.hist(day.number)),
    kv.zRange(keys.best(day.number), 0, 0, { by: 'rank', reverse: true }),
  ]);
  const histogram = Array.from({ length: BUCKETS }, (_, i) => Math.max(0, Number(hist[String(i)] ?? 0)));
  return create(HoldStatsSchema, { players, histogram, par: revealPar ? day.par : 0, best: top[0]?.score ?? 0 });
}

/** Competition rank of a score on day n: 1 + how many players scored strictly higher, so ties share a rank. */
async function rankOf(kv: Kv, n: number, score: number): Promise<number> {
  const all = await kv.zRange(keys.best(n), 0, -1, { by: 'rank' });
  return 1 + all.filter((m) => m.score > score).length;
}

/** Ranks for rows sorted best first: equal scores share the earlier rank. */
function sharedRanks(scores: number[]): number[] {
  return scores.map((s, i, all) => {
    let j = i;
    while (j > 0 && all[j - 1] === s) j--;
    return j + 1;
  });
}

async function me(kv: Kv, day: CalendarDay, player: Player): Promise<HoldMe> {
  if (!player) return create(HoldMeSchema);
  const n = day.number;
  const [runs, streak, best] = await Promise.all([storedRuns(kv, n, player.userId), storedStreak(kv, player.userId), kv.zScore(keys.best(n), player.userId)]);
  return create(HoldMeSchema, {
    username: player.username,
    runs: runs.map((r) => ({ score: r.score, design: fromJsonString(DesignSchema, r.design), at: timestampFromMs(r.at) })),
    bestScore: best ?? 0,
    rank: best === undefined ? 0 : await rankOf(kv, n, best),
    streak: streakView(streak, n),
  });
}

/** A finished day that can still be practised: before today and in the calendar. */
function finished(n: number, nowMs: number): CalendarDay | undefined {
  // dayNumberAt, not currentDay: old posts stay playable after the calendar runs out.
  return Number.isInteger(n) && n >= 1 && n < dayNumberAt(nowMs) ? calendarDay(n) : undefined;
}

/**
 * The game for the post it was opened from: today's, or, from an older day's
 * post (`postDay`), that day as practice with its par revealed.
 */
export async function today(kv: Kv, player: Player, nowMs: number, prices: Prices, postDay = 0): Promise<HoldTodayResponse> {
  const past = finished(postDay, nowMs);
  const day = past ?? currentDay(nowMs);
  const mine = await me(kv, day, player);
  return create(HoldTodayResponseSchema, {
    day: publicDay(day, prices),
    me: mine,
    stats: await stats(kv, day, !!past || mine.runs.length >= ATTEMPTS_PER_DAY),
    postDay: Number.isInteger(postDay) && postDay > 0 ? postDay : 0,
    practice: !!past,
  });
}

export async function run(kv: Kv, player: Player, req: HoldRunRequest, nowMs: number, simulate: Simulate, setFlair?: SetFlair): Promise<HoldRunResponse> {
  if (!req.design || !slotsFromDesign(req.design)) throw new GameError(400, 'That is not a design this game can build.');
  // A finished day is practice: run it, store nothing, rank nothing.
  const past = finished(req.day, nowMs);
  if (past) {
    const result = await simulate(past, req.design);
    const score = result.summary?.score ?? 0;
    // Against everyone who played that day (the practice run is not among them).
    const all = await kv.zRange(keys.best(past.number), 0, -1, { by: 'rank' });
    return create(HoldRunResponseSchema, {
      result,
      me: await me(kv, past, player),
      stats: await stats(kv, past, true),
      beatsPct: all.length ? Math.round((all.filter((m) => m.score < score).length / all.length) * 100) : 100,
      practice: true,
    });
  }
  if (!player) throw new GameError(401, 'Log in to Reddit to hold the line.');
  const day = currentDay(nowMs);
  const n = day.number;
  if (req.day !== n) throw new GameError(409, 'That day is over. Here is today’s system.');

  // Count the attempt first, atomically, so two quick taps cannot both run.
  const used = await kv.hIncrBy(keys.attempts(n), player.userId, 1);
  if (used > ATTEMPTS_PER_DAY) {
    await kv.hIncrBy(keys.attempts(n), player.userId, -1);
    throw new GameError(429, 'You have used today’s attempts. Come back tomorrow.');
  }

  let result: SimResult;
  try {
    result = await simulate(day, req.design);
  } catch (err) {
    await kv.hIncrBy(keys.attempts(n), player.userId, -1); // a refused design costs nothing
    throw err;
  }
  const score = result.summary?.score ?? 0;

  const runs = await storedRuns(kv, n, player.userId);
  runs.push({ score, design: toJsonString(DesignSchema, req.design), at: nowMs });
  const prevBest = await kv.zScore(keys.best(n), player.userId);
  const writes: Promise<unknown>[] = [
    kv.hSet(keys.runs(n), { [player.userId]: JSON.stringify(runs) }),
    kv.hSet(keys.names, { [player.userId]: player.username }),
  ];
  if (prevBest === undefined || score > prevBest) {
    writes.push(kv.zAdd(keys.best(n), { member: player.userId, score }));
    if (prevBest !== undefined) writes.push(kv.hIncrBy(keys.hist(n), String(bucketOf(prevBest)), -1));
    writes.push(kv.hIncrBy(keys.hist(n), String(bucketOf(score)), 1));
  }
  let milestone = 0;
  if (runs.length === 1) {
    const s = await storedStreak(kv, player.userId);
    const current = s.last === n ? s.current : s.last === n - 1 ? s.current + 1 : 1;
    const best = Math.max(s.best, current);
    writes.push(kv.hSet(keys.streaks, { [player.userId]: JSON.stringify({ last: n, current, best }) }));
    if (best > s.best) writes.push(kv.zAdd(keys.longest, { member: player.userId, score: best }));
    if (s.last !== n && MILESTONES[current]) milestone = current;
  }
  await Promise.all(writes);

  // A flair Reddit refuses must not cost the run: the milestone still shows.
  const flair = milestone ? MILESTONES[milestone]! : '';
  let flairSet = false;
  if (flair && setFlair) {
    try {
      await setFlair(player.username, flair);
      flairSet = true;
    } catch (err) {
      console.error('hold flair refused', err);
    }
  }

  const mine = await me(kv, day, player);
  const dayStats = await stats(kv, day, runs.length >= ATTEMPTS_PER_DAY);
  return create(HoldRunResponseSchema, {
    result,
    me: mine,
    stats: dayStats,
    // Measured with the day's best, like the rank beside it.
    beatsPct: await beatsPct(kv, n, Math.max(score, prevBest ?? score)),
    milestone,
    flair,
    flairSet,
  });
}

/** Share of the day's other players whose best is below this score. */
async function beatsPct(kv: Kv, n: number, score: number): Promise<number> {
  const all = await kv.zRange(keys.best(n), 0, -1, { by: 'rank' });
  if (all.length <= 1) return 100;
  const below = all.filter((m) => m.score < score).length;
  return Math.round((below / (all.length - 1)) * 100);
}

export async function board(kv: Kv, player: Player, nowMs: number, size = 10): Promise<HoldBoardResponse> {
  const n = currentDay(nowMs).number;
  const top = await kv.zRange(keys.best(n), 0, size - 1, { by: 'rank', reverse: true });
  const names = top.length ? await kv.hMGet(keys.names, top.map((t) => t.member)) : [];
  const longest = await kv.zRange(keys.longest, 0, size - 1, { by: 'rank', reverse: true });
  const longNames = longest.length ? await kv.hMGet(keys.names, longest.map((t) => t.member)) : [];
  const topRanks = sharedRanks(top.map((t) => t.score));
  const longRanks = sharedRanks(longest.map((t) => t.score));
  const out = create(HoldBoardResponseSchema, {
    top: top.map((t, i) => ({ username: names[i] ?? 'someone', score: t.score, rank: topRanks[i]! })),
    streaks: longest.map((t, i) => ({ username: longNames[i] ?? 'someone', score: t.score, rank: longRanks[i]! })),
  });
  if (player) {
    const score = await kv.zScore(keys.best(n), player.userId);
    if (score !== undefined) {
      out.me = create(HoldBoardEntrySchema, { username: player.username, score, rank: await rankOf(kv, n, score) });
    }
  }
  return out;
}

const teasers = new Map<number, Promise<HoldTeaserResponse>>();

/**
 * The feed card's loop: the plainest design under today's traffic and chaos.
 * The same for everyone, so it is worked out once per day per server instance.
 */
export function teaser(nowMs: number, simulate: Simulate): Promise<HoldTeaserResponse> {
  const day = currentDay(nowMs);
  let out = teasers.get(day.number);
  if (!out) {
    const design = buildDesign(defaultSlots);
    out = simulate(day, design).then((result) => create(HoldTeaserResponseSchema, { day: day.number, design, result }));
    out.catch(() => teasers.delete(day.number));
    teasers.clear();
    teasers.set(day.number, out);
  }
  return out;
}
/**
 * Yesterday's top three designs and par, now that the day is over, each with
 * the engine's review of its run. No run can change a finished day, so it is
 * worked out once and kept in the subreddit's store.
 */
export function yesterday(kv: Kv, nowMs: number, simulate: Simulate): Promise<HoldYesterdayResponse> {
  return finishedDay(kv, dayNumberAt(nowMs) - 1, nowMs, simulate);
}

/** Any finished day's top three and par (the same reveal as yesterday's); empty for today or later. */
export async function finishedDay(kv: Kv, n: number, nowMs: number, simulate: Simulate): Promise<HoldYesterdayResponse> {
  if (!Number.isInteger(n) || n < 1 || n >= dayNumberAt(nowMs)) return create(HoldYesterdayResponseSchema);
  const day = calendarDay(n);
  if (!day) return create(HoldYesterdayResponseSchema);
  const cached = await kv.hGet(keys.reveals, String(n));
  if (cached) return fromJsonString(HoldYesterdayResponseSchema, cached);
  const out = await pastDay(kv, day, simulate);
  await kv.hSet(keys.reveals, { [String(n)]: toJsonString(HoldYesterdayResponseSchema, out) });
  return out;
}

async function pastDay(kv: Kv, day: CalendarDay, simulate: Simulate): Promise<HoldYesterdayResponse> {
  const n = day.number;
  const [top, players] = await Promise.all([kv.zRange(keys.best(n), 0, 2, { by: 'rank', reverse: true }), kv.zCard(keys.best(n))]);
  const names = top.length ? await kv.hMGet(keys.names, top.map((t) => t.member)) : [];
  const ranks = sharedRanks(top.map((t) => t.score));
  const entries = await Promise.all(
    top.map(async (t, i) => {
      // The run that set the best: the first one that reached it.
      const runs = await storedRuns(kv, n, t.member);
      const best = runs.find((r) => r.score === t.score);
      const design = best ? fromJsonString(DesignSchema, best.design) : undefined;
      const result = design ? await simulate(day, design) : undefined;
      return { username: names[i] ?? 'someone', score: t.score, rank: ranks[i]!, design, review: result?.review };
    }),
  );
  return create(HoldYesterdayResponseSchema, { number: n, title: day.title, players, par: day.par, parDesign: day.parDesign, top: entries });
}

const MEDALS = ['🥇', '🥈', '🥉'];

/** The comment on each new post that reveals yesterday's best (Markdown). Empty when nobody played. */
export function yesterdayText(y: HoldYesterdayResponse): string {
  if (!y.number || y.top.length === 0) return '';
  const lines = y.top.map((e, i) => `${MEDALS[i] ?? `${e.rank}.`} u/${e.username} · **${e.score}** · ${designWords(e.design)}`);
  const players = y.players === 1 ? '1 player' : `${y.players} players`;
  return [
    `**Yesterday: Hold the Line #${y.number} · ${y.title}**`,
    `${players} · par **${y.par}** (${designWords(y.parDesign)})`,
    lines.join('  \n'),
    'Open the game and tap **Yesterday** to see their designs and why they held.',
  ].join('\n\n');
}

/** One square per attempt, by how it went: held well, held, went down. */
export function runSquares(scores: number[]): string {
  return scores.map((s) => (s >= 800 ? '🟢' : s >= 500 ? '🟡' : '🔴')).join('');
}

/** The share line: score, attempts, standing and streak. Never the design. */
export function shareText(o: { day: number; title: string; scores: number[]; best: number; beatsPct: number; players: number; streak: number }): string {
  const parts = [`Best **${o.best}** ${runSquares(o.scores)}`];
  if (o.players > 1) parts.push(`beats ${o.beatsPct}% of ${o.players} players`);
  if (o.streak > 1) parts.push(`🔥 ${o.streak}-day streak`);
  return `**Hold the Line #${o.day} · ${o.title}**\n\n${parts.join(' · ')}`;
}

/** Posts the caller's day as a comment (through `post`), once a day. */
export async function share(kv: Kv, player: Player, nowMs: number, post: (text: string) => Promise<void>): Promise<HoldShareResponse> {
  if (!player) throw new GameError(401, 'Log in to Reddit to share.');
  const day = currentDay(nowMs);
  const n = day.number;
  const runs = await storedRuns(kv, n, player.userId);
  if (runs.length === 0) throw new GameError(400, 'Hold the line first, then share.');
  const first = await kv.hIncrBy(keys.shared(n), player.userId, 1);
  if (first > 1) throw new GameError(429, 'You have already shared today.');
  const mine = await me(kv, day, player);
  const text = shareText({
    day: n,
    title: day.title,
    scores: runs.map((r) => r.score),
    best: mine.bestScore,
    beatsPct: await beatsPct(kv, n, mine.bestScore),
    players: await kv.zCard(keys.best(n)),
    streak: mine.streak?.current ?? 0,
  });
  try {
    await post(text);
  } catch (err) {
    await kv.hIncrBy(keys.shared(n), player.userId, -1);
    throw err;
  }
  return create(HoldShareResponseSchema, { text });
}