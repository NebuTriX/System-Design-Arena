import { create, toJsonString } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import {
  HoldRunRequestSchema,
  HoldTodayResponseSchema,
  PricesSchema,
  SimResultSchema,
  buildDesign,
  defaultSlots,
  type Design,
  type Slots,
} from '@arena/core';
import { ATTEMPTS_PER_DAY, calendarDay } from './calendar';
import { GameError, MILESTONES, board, finishedDay, run, runSquares, share, shareText, teaser, today, yesterday, yesterdayText, type Simulate } from './game';
import { MemoryKv } from './kv';
import { designWords } from '../../shared/design-words';

const DAY_MS = 86_400_000;
const day1 = Date.parse(`${calendarDay(1)!.date}T12:00:00Z`);
const prices = create(PricesSchema);
const alice = { userId: 't2_alice', username: 'alice' };
const bob = { userId: 't2_bob', username: 'bob' };

// A fake simulator: the score is 100 per app replica, so tests choose scores.
const fakeSim: Simulate = async (_day, design) => {
  const app = design.nodes.find((n) => n.id === 'app')!;
  return create(SimResultSchema, { summary: { score: app.replicas * 100 } });
};
const design = (s: Partial<Slots> = {}): Design => buildDesign({ ...defaultSlots, ...s });
const req = (n: number, d: Design = design()) => create(HoldRunRequestSchema, { day: n, design: d });

async function expectGameError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e) => e instanceof GameError && e.status === status);
}

describe('today', () => {
  it('shows the day without the seed or par to a new player', async () => {
    const t = await today(new MemoryKv(), undefined, day1, prices);
    expect(t.day?.number).toBe(1);
    expect(t.day?.attemptsMax).toBe(ATTEMPTS_PER_DAY);
    expect(t.day?.scenario?.chaos.length).toBeGreaterThan(0);
    expect(t.stats?.par).toBe(0);
    expect(t.stats?.histogram).toHaveLength(10);
    expect(t.stats?.best).toBe(0);
    expect(t.me?.runs).toHaveLength(0);
    expect(toJsonString(HoldTodayResponseSchema, t)).not.toContain(String(calendarDay(1)!.seed));
  });

  it('closes at the next UTC midnight', async () => {
    const t = await today(new MemoryKv(), undefined, day1, prices);
    expect(Number(t.day?.closesAt?.seconds) * 1000).toBe(Date.parse(`${calendarDay(2)!.date}T00:00:00Z`));
  });
});

describe('run', () => {
  it('keeps the best of three attempts and then reveals par', async () => {
    const kv = new MemoryKv();
    const a = await run(kv, alice, req(1, design({ appReplicas: 3 })), day1, fakeSim);
    expect(a.result?.summary?.score).toBe(300);
    expect(a.me?.bestScore).toBe(300);
    expect(a.stats?.par).toBe(0);

    await run(kv, alice, req(1, design({ appReplicas: 5 })), day1, fakeSim);
    const c = await run(kv, alice, req(1, design({ appReplicas: 2 })), day1, fakeSim);
    expect(c.me?.bestScore).toBe(500);
    expect(c.me?.runs.map((r) => r.score)).toEqual([300, 500, 200]);
    expect(c.stats?.par).toBe(calendarDay(1)!.par);
    // Only the best counts in the spread.
    expect(c.stats?.histogram[5]).toBe(1);
    expect(c.stats?.histogram[3]).toBe(0);

    await expectGameError(run(kv, alice, req(1), day1, fakeSim), 429);
  });

  it('refuses designs the slots cannot build, without using an attempt', async () => {
    const kv = new MemoryKv();
    const odd = design();
    odd.edges.reverse();
    await expectGameError(run(kv, alice, req(1, odd), day1, fakeSim), 400);
    const failing: Simulate = async () => {
      throw new Error('over budget');
    };
    await expect(run(kv, alice, req(1), day1, failing)).rejects.toThrow('over budget');
    const t = await today(kv, alice, day1, prices);
    expect(t.me?.runs).toHaveLength(0);
    for (let i = 0; i < ATTEMPTS_PER_DAY; i++) await run(kv, alice, req(1), day1, fakeSim);
  });

  it('needs a logged-in player and today’s day number', async () => {
    const kv = new MemoryKv();
    await expectGameError(run(kv, undefined, req(1), day1, fakeSim), 401);
    await expectGameError(run(kv, alice, req(3), day1 + DAY_MS, fakeSim), 409);
    await expectGameError(run(kv, alice, req(0), day1 + DAY_MS, fakeSim), 409);
  });

  it('ranks players and says how many a run beats', async () => {
    const kv = new MemoryKv();
    await run(kv, alice, req(1, design({ appReplicas: 4 })), day1, fakeSim);
    const b = await run(kv, bob, req(1, design({ appReplicas: 6 })), day1, fakeSim);
    expect(b.beatsPct).toBe(100);
    expect(b.me?.rank).toBe(1);
    expect(b.stats?.players).toBe(2);
    // Today's top score, for anyone (the feed card shows it).
    expect((await today(kv, undefined, day1, prices)).stats?.best).toBe(600);
    const top = await board(kv, alice, day1);
    expect(top.top.map((e) => [e.username, e.score, e.rank])).toEqual([
      ['bob', 600, 1],
      ['alice', 400, 2],
    ]);
    expect(top.me?.rank).toBe(2);
  });
});

describe('streaks', () => {
  it('grows on consecutive days, survives until a day is missed, and resets', async () => {
    const kv = new MemoryKv();
    await run(kv, alice, req(1), day1, fakeSim);
    await run(kv, alice, req(1), day1, fakeSim); // a second run the same day changes nothing
    const d2 = await run(kv, alice, req(2), day1 + DAY_MS, fakeSim);
    expect(d2.me?.streak?.current).toBe(2);
    // Day 3 not played yet: the streak still stands.
    expect((await today(kv, alice, day1 + 2 * DAY_MS, prices)).me?.streak?.current).toBe(2);
    // Day 4: day 3 was missed.
    expect((await today(kv, alice, day1 + 3 * DAY_MS, prices)).me?.streak?.current).toBe(0);
    const d4 = await run(kv, alice, req(4), day1 + 3 * DAY_MS, fakeSim);
    expect(d4.me?.streak).toMatchObject({ current: 1, best: 2 });
  });
});

describe('milestones', () => {
  it('sets the flair on the first run of the 3rd day in a row, and keeps the run if Reddit refuses', async () => {
    const kv = new MemoryKv();
    const flairs: string[] = [];
    const setFlair = async (u: string, t: string) => {
      flairs.push(`${u}:${t}`);
    };
    expect((await run(kv, alice, req(1), day1, fakeSim, setFlair)).milestone).toBe(0);
    await run(kv, alice, req(2), day1 + DAY_MS, fakeSim, setFlair);
    const d3 = await run(kv, alice, req(3), day1 + 2 * DAY_MS, fakeSim, setFlair);
    expect(d3).toMatchObject({ milestone: 3, flair: MILESTONES[3], flairSet: true });
    expect(flairs).toEqual([`alice:${MILESTONES[3]}`]);
    // A second run the same day is not a new milestone.
    expect((await run(kv, alice, req(3), day1 + 2 * DAY_MS, fakeSim, setFlair)).milestone).toBe(0);

    const refusing = async () => {
      throw new Error('not a mod');
    };
    for (let d = 1; d <= 3; d++) {
      const r = await run(kv, bob, req(d), day1 + (d - 1) * DAY_MS, fakeSim, refusing);
      if (d === 3) expect(r).toMatchObject({ milestone: 3, flairSet: false });
      expect(r.result?.summary?.score).toBe(100);
    }
  });

  it('ranks the longest streaks of all time', async () => {
    const kv = new MemoryKv();
    for (let d = 1; d <= 3; d++) await run(kv, alice, req(d), day1 + (d - 1) * DAY_MS, fakeSim);
    await run(kv, bob, req(3), day1 + 2 * DAY_MS, fakeSim);
    const b = await board(kv, bob, day1 + 2 * DAY_MS);
    expect(b.streaks.map((e) => [e.username, e.score, e.rank])).toEqual([
      ['alice', 3, 1],
      ['bob', 1, 2],
    ]);
  });
});

describe('yesterday', () => {
  it('is empty on day 1 and then reveals the top three with the run that set each best', async () => {
    const kv = new MemoryKv();
    expect((await yesterday(kv, day1, fakeSim)).number).toBe(0);
    await run(kv, alice, req(1, design({ appReplicas: 4 })), day1, fakeSim);
    await run(kv, alice, req(1, design({ appReplicas: 2 })), day1, fakeSim);
    await run(kv, bob, req(1, design({ appReplicas: 5, cdn: true })), day1, fakeSim);
    await run(kv, { userId: 't2_cy', username: 'cy' }, req(1, design({ appReplicas: 3 })), day1, fakeSim);
    await run(kv, { userId: 't2_di', username: 'di' }, req(1, design({ appReplicas: 1 })), day1, fakeSim);

    const y = await yesterday(kv, day1 + DAY_MS, fakeSim);
    expect(y).toMatchObject({ number: 1, title: calendarDay(1)!.title, players: 4, par: calendarDay(1)!.par });
    expect(y.top.map((e) => [e.username, e.score, e.rank])).toEqual([
      ['bob', 500, 1],
      ['alice', 400, 2],
      ['cy', 300, 3],
    ]);
    expect(y.top[1]!.design).toEqual(design({ appReplicas: 4 }));

    const text = yesterdayText(y);
    expect(text).toContain('**Yesterday: Hold the Line #1');
    expect(text).toContain('🥇 u/bob · **500** · CDN, 5 app servers, SQL');
    expect(text).toContain('4 players');
    expect(yesterdayText(await yesterday(new MemoryKv(), day1 + DAY_MS, fakeSim))).toBe('');
  });

  it('works the day out once and keeps it', async () => {
    const kv = new MemoryKv();
    await run(kv, alice, req(1), day1, fakeSim);
    let calls = 0;
    const counting: Simulate = async (d, des) => {
      calls++;
      return fakeSim(d, des);
    };
    await yesterday(kv, day1 + DAY_MS, counting);
    const again = await yesterday(kv, day1 + DAY_MS + 3_600_000, counting);
    expect(calls).toBe(1);
    expect(again.top[0]?.username).toBe('alice');
  });
});

describe('ties', () => {
  it('share a rank and beats-% follows the day’s best', async () => {
    const kv = new MemoryKv();
    const zed = { userId: 't2_zed', username: 'zed' };
    // Ties sort by user ID in Redis; ranks must not.
    await run(kv, zed, req(1, design({ appReplicas: 5 })), day1, fakeSim);
    await run(kv, alice, req(1, design({ appReplicas: 5 })), day1, fakeSim);
    const b = await run(kv, bob, req(1, design({ appReplicas: 2 })), day1, fakeSim);
    expect(b.me?.rank).toBe(3);
    expect((await today(kv, zed, day1, prices)).me?.rank).toBe(1);
    expect((await today(kv, alice, day1, prices)).me?.rank).toBe(1);
    expect((await board(kv, zed, day1)).top.map((e) => e.rank)).toEqual([1, 1, 3]);

    // A weaker later run is measured with the day's best, like the rank.
    const worse = await run(kv, zed, req(1, design({ appReplicas: 1 })), day1, fakeSim);
    expect(worse.me?.rank).toBe(1);
    expect(worse.beatsPct).toBe(50);
  });
});

describe('older posts', () => {
  it('open their own day as practice, with par revealed', async () => {
    const kv = new MemoryKv();
    await run(kv, bob, req(1, design({ appReplicas: 3 })), day1, fakeSim);
    const day3 = day1 + 2 * DAY_MS;
    const old = await today(kv, alice, day3, prices, 1);
    expect(old).toMatchObject({ postDay: 1, practice: true });
    expect(old.day?.number).toBe(1);
    expect(old.day?.info?.title).toBe(calendarDay(1)!.title);
    expect(old.stats?.par).toBe(calendarDay(1)!.par);
    // Today's own post, or no post at all, is today's game.
    for (const t of [await today(kv, alice, day3, prices, 3), await today(kv, alice, day3, prices)]) {
      expect(t.practice).toBe(false);
      expect(t.day?.number).toBe(3);
    }
  });

  it('runs practice without storing, ranking or counting attempts', async () => {
    const kv = new MemoryKv();
    await run(kv, bob, req(1, design({ appReplicas: 3 })), day1, fakeSim);
    const day3 = day1 + 2 * DAY_MS;
    for (let i = 0; i < ATTEMPTS_PER_DAY + 2; i++) {
      const p = await run(kv, alice, req(1, design({ appReplicas: 5 })), day3, fakeSim);
      expect(p.practice).toBe(true);
      expect(p.result?.summary?.score).toBe(500);
    }
    // Logged out works too, and nothing changed day 1 or today.
    expect((await run(kv, undefined, req(2), day3, fakeSim)).practice).toBe(true);
    const d1 = await finishedDay(kv, 1, day3, fakeSim);
    expect(d1.players).toBe(1);
    expect(d1.top.map((e) => e.username)).toEqual(['bob']);
    expect((await today(kv, alice, day3, prices)).me?.runs).toHaveLength(0);
    expect((await today(kv, alice, day3, prices, 1)).me?.runs).toHaveLength(0);
  });

  it('reveal any finished day, never today’s', async () => {
    const kv = new MemoryKv();
    await run(kv, bob, req(1, design({ appReplicas: 3 })), day1, fakeSim);
    const day3 = day1 + 2 * DAY_MS;

    const d1 = await finishedDay(kv, 1, day3, fakeSim);
    expect(d1).toMatchObject({ number: 1, title: calendarDay(1)!.title, players: 1, par: calendarDay(1)!.par });
    expect(d1.top[0]?.username).toBe('bob');
    // Today's and later days stay hidden; nonsense is empty, not an error.
    expect((await finishedDay(kv, 3, day3, fakeSim)).number).toBe(0);
    expect((await finishedDay(kv, 4, day3, fakeSim)).number).toBe(0);
    expect((await finishedDay(kv, Number.NaN, day3, fakeSim)).number).toBe(0);
  });
});

describe('designWords', () => {
  it('names every part once', () => {
    expect(designWords(design())).toBe('1 app server, SQL');
    expect(designWords(design({ cdn: true, lb: true, appReplicas: 3, cache: true, db: 'nosql', dbReplicas: 2, failover: true, retryBackoff: true, circuitBreaker: true }))).toBe(
      'CDN, load balancer, 3 app servers, cache, NoSQL ×2, failover, retry, circuit breaker',
    );
  });
});

describe('teaser', () => {
  it('runs the plainest design once per day', async () => {
    let calls = 0;
    const counting: Simulate = async (d, des) => {
      calls++;
      return fakeSim(d, des);
    };
    const a = await teaser(day1, counting);
    const b = await teaser(day1 + 3_600_000, counting);
    expect(calls).toBe(1);
    expect(a).toBe(b);
    expect(a.day).toBe(1);
    expect(a.design).toEqual(design());
    const next = await teaser(day1 + DAY_MS, counting);
    expect(next.day).toBe(2);
    expect(calls).toBe(2);
  });
});
describe('share', () => {
  it('writes a spoiler-free line', () => {
    expect(runSquares([300, 650, 900])).toBe('🔴🟡🟢');
    const text = shareText({ day: 3, title: 'Flash sale', scores: [300, 900], best: 900, beatsPct: 73, players: 12, streak: 4 });
    expect(text).toBe('**Hold the Line #3 · Flash sale**\n\nBest **900** 🔴🟢 · beats 73% of 12 players · 🔥 4-day streak');
    expect(shareText({ day: 1, title: 'X', scores: [500], best: 500, beatsPct: 100, players: 1, streak: 1 })).toBe('**Hold the Line #1 · X**\n\nBest **500** 🟡');
  });

  it('posts once a day, only after a run, and frees the slot if posting fails', async () => {
    const kv = new MemoryKv();
    const posted: string[] = [];
    const post = async (t: string) => {
      posted.push(t);
    };
    await expectGameError(share(kv, alice, day1, post), 400);
    await run(kv, alice, req(1, design({ appReplicas: 3 })), day1, fakeSim);
    await expect(
      share(kv, alice, day1, async () => {
        throw new Error('reddit down');
      }),
    ).rejects.toThrow('reddit down');
    const out = await share(kv, alice, day1, post);
    expect(out.text).toContain('Best **300**');
    expect(posted).toHaveLength(1);
    await expectGameError(share(kv, alice, day1, post), 429);
    await expectGameError(share(kv, undefined, day1, post), 401);
  });
});