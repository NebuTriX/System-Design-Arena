// Words and status styling for parts, chaos and health, shared by web and
// mobile. Status styles are Tailwind classes, which NativeWind reads too.
import { Format, Outcome, Tier, Unrated } from './gen/arena/v1/match_pb';
import { ChaosKind, ComponentKind, FailureReason, TrafficShape, type Scenario } from './gen/arena/v1/sim_pb';

type HealthName = 'ok' | 'warn' | 'fail';

export const formatLabel: Partial<Record<Format, string>> = {
  [Format.BLITZ]: 'Blitz',
  [Format.QUICK_BUILD]: 'Quick Build',
};

export const kindLabel: Partial<Record<ComponentKind, string>> = {
  [ComponentKind.CLIENT]: 'Clients',
  [ComponentKind.CDN]: 'CDN',
  [ComponentKind.LOAD_BALANCER]: 'Load balancer',
  [ComponentKind.APP_SERVER]: 'App servers',
  [ComponentKind.CACHE]: 'Cache',
  [ComponentKind.SQL_DB]: 'SQL database',
  [ComponentKind.NOSQL_DB]: 'NoSQL database',
  [ComponentKind.QUEUE]: 'Queue',
};

/** Names short enough for a square tile. */
export const kindShort: Partial<Record<ComponentKind, string>> = {
  [ComponentKind.CLIENT]: 'Clients',
  [ComponentKind.CDN]: 'CDN',
  [ComponentKind.LOAD_BALANCER]: 'Balancer',
  [ComponentKind.APP_SERVER]: 'App',
  [ComponentKind.CACHE]: 'Cache',
  [ComponentKind.SQL_DB]: 'SQL',
  [ComponentKind.NOSQL_DB]: 'NoSQL',
  [ComponentKind.QUEUE]: 'Queue',
};

/** What each part does, shown when you select it in the builder. */
export const kindBlurb: Partial<Record<ComponentKind, string>> = {
  [ComponentKind.CLIENT]: 'Where the traffic starts. Connect it to whatever should receive requests first.',
  [ComponentKind.CDN]: 'Answers repeat reads at the edge. Writes still pass through.',
  [ComponentKind.LOAD_BALANCER]: 'Spreads traffic evenly over the servers behind it, so extra servers add their full capacity.',
  [ComponentKind.APP_SERVER]: 'Does the work. Each replica handles a fixed load. Without a balancer in front, extra replicas add only part of that.',
  [ComponentKind.CACHE]: 'Answers repeat reads before they reach the database. Writes skip it.',
  [ComponentKind.SQL_DB]:
    'Cheap and always consistent. Every write goes to one primary, so replicas add reads, not writes. If the primary fails, writes stop until failover.',
  [ComponentKind.NOSQL_DB]:
    'Fast, and spreads reads and writes over its replicas. It cannot promise consistency, so where data must never be wrong its writes are unsafe.',
  [ComponentKind.QUEUE]:
    'Answers writes at once and holds them until the database behind it has room. Link it to a database. Reads need another path, and writes still queued at the end are lost.',
};

/** Why a connection was refused. */
export const editErrorText: Record<string, string> = {
  client: 'The client is fixed. You cannot add or remove it.',
  too_many: 'That is the most parts a design can have.',
  unknown: 'That part is not in the design.',
  self: 'A part cannot send traffic to itself.',
  into_client: 'Nothing sends traffic back to the client.',
  from_store: 'Databases finish every request, so nothing leaves them.',
  queue_target: 'A queue can only hand its writes to a database.',
  duplicate: 'Those two are already connected.',
  cycle: 'That would make a loop. Traffic only flows forward.',
};

export const chaosLabel: Partial<Record<ChaosKind, string>> = {
  [ChaosKind.TRAFFIC_SPIKE]: 'Traffic spike',
  [ChaosKind.NODE_CRASH]: 'Node crash',
  [ChaosKind.DB_PRIMARY_FAILURE]: 'Database primary failure',
  [ChaosKind.CACHE_FLUSH]: 'Cache flush',
  [ChaosKind.HOT_KEY]: 'Hot key',
  [ChaosKind.SLOW_DEPENDENCY]: 'Slow dependency',
};

/** What an event does, so players can plan for it before they build. */
export const chaosBlurb: Partial<Record<ChaosKind, string>> = {
  [ChaosKind.TRAFFIC_SPIKE]: 'Traffic jumps to 1.5–3× for a few seconds.',
  [ChaosKind.NODE_CRASH]: 'Half of your app servers go down.',
  [ChaosKind.DB_PRIMARY_FAILURE]: 'SQL refuses writes until failover while its replicas keep serving reads. NoSQL loses half its replicas.',
  [ChaosKind.CACHE_FLUSH]: 'The cache empties and refills slowly. The database takes the hit.',
  [ChaosKind.HOT_KEY]: 'One hot key pins a cache or database to one shard at half speed.',
  [ChaosKind.SLOW_DEPENDENCY]: 'A database or queue slows right down and loses half its capacity.',
};

/** How traffic moves over a match. Unspecified is a ramp, as the server reads it. */
export const shapeLabel: Record<TrafficShape, string> = {
  [TrafficShape.UNSPECIFIED]: 'Climbs steadily',
  [TrafficShape.RAMP]: 'Climbs steadily',
  [TrafficShape.WAVE]: 'Rises to a peak halfway, then falls',
  [TrafficShape.BURST]: 'Quiet, then a sudden burst that fades',
  [TrafficShape.PLATEAU]: 'Climbs fast, then stays at the peak',
};

export const outcomeLabel: Partial<Record<Outcome, string>> = {
  [Outcome.WIN]: 'You won',
  [Outcome.LOSS]: 'You lost',
  [Outcome.DRAW]: 'Draw',
};

/** Why a submission did not count towards the rating. */
export const unratedText: Partial<Record<Unrated, string>> = {
  [Unrated.RETRY]: 'Practice: only your first submission to a match is rated.',
  [Unrated.LATE]: 'Practice: submitted after the timer ran out, so it is not rated.',
  [Unrated.NOT_YOURS]: 'Practice: this match was made for another player.',
  [Unrated.NO_OPPONENT]: 'Practice: no opponent was available for this match.',
};

/** mm:ss for a countdown; never negative. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const tierLabel: Partial<Record<Tier, string>> = {
  [Tier.EASY]: 'Easy',
  [Tier.MEDIUM]: 'Medium',
  [Tier.HARD]: 'Hard',
};

/**
 * The traffic curve's un-jittered level at each tick, as a share of the peak
 * (0..1), for drawing a small chart. Mirrors sim.Scenario.level; display only.
 */
export function trafficCurve(s: Pick<Scenario, 'ticks' | 'baseRps' | 'peakRps' | 'shape'>): number[] {
  const ticks = Math.max(s.ticks, 1);
  const last = ticks - 1;
  const base = s.baseRps;
  const span = s.peakRps - s.baseRps;
  const level = (t: number): number => {
    if (last < 1) return base;
    switch (s.shape) {
      case TrafficShape.WAVE:
        return s.peakRps - (span * Math.abs(2 * t - last)) / last;
      case TrafficShape.BURST: {
        const start = Math.floor(ticks / 3);
        const hold = Math.floor(ticks / 6);
        const fade = Math.max(Math.floor(ticks / 6), 1);
        if (t < start) return base;
        if (t < start + hold) return s.peakRps;
        if (t < start + hold + fade) return s.peakRps - (span * (t - start - hold)) / fade;
        return base;
      }
      case TrafficShape.PLATEAU: {
        const climb = Math.max(Math.floor(ticks / 4), 1);
        return t >= climb ? s.peakRps : base + (span * t) / climb;
      }
      default:
        return base + (span * t) / last;
    }
  };
  const peak = Math.max(s.peakRps, 1);
  return Array.from({ length: ticks }, (_, t) => Math.max(level(t), 0) / peak);
}

export const failureReasonLabel: Partial<Record<FailureReason, string>> = {
  [FailureReason.OVERLOAD]: 'overloaded',
  [FailureReason.DEAD_END]: 'requests had nowhere to go',
};

// Colour is never the only signal: every health state also has a symbol and a word.
export const healthDisplay: Record<HealthName, { symbol: string; word: string; bar: string; text: string }> = {
  ok: { symbol: '●', word: 'OK', bar: 'bg-ok', text: 'text-ok' },
  warn: { symbol: '▲', word: 'Strained', bar: 'bg-warn', text: 'text-warn' },
  fail: { symbol: '✕', word: 'Failing', bar: 'bg-fail', text: 'text-fail' },
};
