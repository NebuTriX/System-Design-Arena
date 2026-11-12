// Words and status styling for parts, chaos and health, shared by web and
// mobile. Status styles are Tailwind classes, which NativeWind reads too.
import { ChaosKind, ComponentKind, FailureReason } from './gen/arena/v1/sim_pb';

type HealthName = 'ok' | 'warn' | 'fail';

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
  [ComponentKind.SQL_DB]: 'Cheap, with one primary. It goes dark if it fails unless failover and a replica are in place.',
  [ComponentKind.NOSQL_DB]: 'Faster and spreads over replicas, so it survives losing some of them.',
  [ComponentKind.QUEUE]: 'Takes the write share of traffic and nothing else. Reads need another path, or they have nowhere to go.',
};

/** Why a connection was refused. */
export const editErrorText: Record<string, string> = {
  client: 'The client is fixed. You cannot add or remove it.',
  too_many: 'That is the most parts a design can have.',
  unknown: 'That part is not in the design.',
  self: 'A part cannot send traffic to itself.',
  into_client: 'Nothing sends traffic back to the client.',
  from_store: 'Databases and queues finish every request, so nothing leaves them.',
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
  [ChaosKind.DB_PRIMARY_FAILURE]: 'SQL goes dark until failover. NoSQL loses half its replicas.',
  [ChaosKind.CACHE_FLUSH]: 'The cache empties and refills slowly. The database takes the hit.',
  [ChaosKind.HOT_KEY]: 'One hot key pins a cache or database to one shard at half speed.',
  [ChaosKind.SLOW_DEPENDENCY]: 'A database or queue slows right down and loses half its capacity.',
};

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
