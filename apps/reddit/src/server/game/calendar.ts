// The Hold the Line calendar, generated in Go by content/hold.go (with every
// day's par worked out over the whole design space) and read here as-is.
import { create, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import {
  ComponentKind,
  DesignSchema,
  HoldDaySchema,
  ScenarioSchema,
  Tier,
  type Design,
  type HoldDay,
  type Prices,
  type Scenario,
} from '@arena/core';
import daysJson from '../../../../../content/reddit/days.json';

export const ATTEMPTS_PER_DAY = 3;
const DAY_MS = 86_400_000;

type DayFile = {
  number: number;
  date: string;
  scenarioId: string;
  title: string;
  brief: string;
  tier: string;
  seed: string;
  scenario: JsonValue;
  par: number;
  parDesign: JsonValue;
};

export type CalendarDay = {
  number: number;
  date: string;
  scenarioId: string;
  title: string;
  brief: string;
  tier: string;
  /** Secret until the day is over. */
  seed: bigint;
  scenario: Scenario;
  par: number;
  parDesign: Design;
};

const days: CalendarDay[] = (daysJson as DayFile[]).map((d) => ({
  number: d.number,
  date: d.date,
  scenarioId: d.scenarioId,
  title: d.title,
  brief: d.brief,
  tier: d.tier,
  seed: BigInt(d.seed),
  scenario: fromJson(ScenarioSchema, d.scenario),
  par: d.par,
  parDesign: fromJson(DesignSchema, d.parDesign),
}));

const firstMs = Date.parse(`${days[0]!.date}T00:00:00Z`);

/** The day number playing at this moment (UTC), or undefined outside the calendar. */
export function dayNumberAt(nowMs: number): number {
  return Math.floor((nowMs - firstMs) / DAY_MS) + 1;
}

export function calendarDay(number: number): CalendarDay | undefined {
  return days[number - 1];
}

export function calendarLength(): number {
  return days.length;
}

function tierOf(t: string): Tier {
  switch (t) {
    case 'easy':
      return Tier.EASY;
    case 'medium':
      return Tier.MEDIUM;
    case 'hard':
      return Tier.HARD;
  }
  return Tier.UNSPECIFIED;
}

/** The engine's prices with the day's hit rates: how cacheable its reads are. */
function pricesFor(s: Scenario, prices: Prices): Prices {
  const rate = (kind: ComponentKind, hit: number) => (kind === ComponentKind.CDN && s.cdnHitPct > 0 ? s.cdnHitPct : kind === ComponentKind.CACHE && s.cacheHitPct > 0 ? s.cacheHitPct : hit);
  return { ...prices, components: prices.components.map((c) => ({ ...c, hitPct: rate(c.kind, c.hitPct) })) };
}

/** The public view of a day: everything except the seed and par. */
export function publicDay(d: CalendarDay, prices: Prices): HoldDay {
  return create(HoldDaySchema, {
    number: d.number,
    date: d.date,
    info: { id: d.scenarioId, title: d.title, brief: d.brief, tier: tierOf(d.tier) },
    scenario: d.scenario,
    prices: pricesFor(d.scenario, prices),
    closesAt: timestampFromMs(firstMs + d.number * DAY_MS),
    attemptsMax: ATTEMPTS_PER_DAY,
  });
}
