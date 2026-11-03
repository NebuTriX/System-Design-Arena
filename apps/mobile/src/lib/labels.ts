import { ChaosKind, ComponentKind, FailureReason } from '@arena/core';
import type { HealthName } from '@arena/replay';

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
