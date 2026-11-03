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
