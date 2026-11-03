import { create } from '@bufbuild/protobuf';
import { describe as suite, expect, it } from 'vitest';
import { ChaosKind, ReviewCode, ReviewItemSchema } from '@arena/core';
import { describe, nodeName, tipText } from './review';

const item = (code: ReviewCode, extra: Partial<{ nodeId: string; tick: number; chaos: ChaosKind; value: number }> = {}) =>
  create(ReviewItemSchema, { code, ...extra });

suite('review text', () => {
  it('has words and a tone for every code the engine can send', () => {
    const codes = Object.values(ReviewCode).filter((v): v is ReviewCode => typeof v === 'number' && v !== ReviewCode.UNSPECIFIED);
    for (const code of codes) {
      const line = describe(item(code, { nodeId: 'db', tick: 12, chaos: ChaosKind.DB_PRIMARY_FAILURE, value: 7 }));
      if (code >= ReviewCode.TIP_REPLAY_FAILURE) continue; // tips are not shown as findings
      expect(line.title, ReviewCode[code]).not.toBe('Result');
      expect(line.body.length, ReviewCode[code]).toBeGreaterThan(0);
    }
  });

  it('puts the numbers and names into the sentence', () => {
    const line = describe(item(ReviewCode.FELL_TO_CHAOS, { nodeId: 'db', tick: 31, chaos: ChaosKind.DB_PRIMARY_FAILURE }));
    expect(line.title).toBe('Database primary failure broke it at tick 31');
    expect(line.body).toContain('The database');
  });

  it('marks tone with a symbol as well as a tone', () => {
    expect(describe(item(ReviewCode.NO_CDN))).toMatchObject({ tone: 'bad', symbol: '✕' });
    expect(describe(item(ReviewCode.FAILOVER_PAID_OFF, { nodeId: 'app', chaos: ChaosKind.NODE_CRASH, value: 7 }))).toMatchObject({
      tone: 'good',
      symbol: '✓',
    });
  });

  it('gives advice for every decision and tip', () => {
    for (const code of [
      ReviewCode.NO_CDN,
      ReviewCode.NO_CACHE,
      ReviewCode.NO_LOAD_BALANCER,
      ReviewCode.DB_NO_REPLICA,
      ReviewCode.NO_FAILOVER,
      ReviewCode.NO_BREAKER,
      ReviewCode.RETRY_STORM,
      ReviewCode.APP_SATURATED,
      ReviewCode.OVERSPENT,
      ReviewCode.TIP_REPLAY_FAILURE,
      ReviewCode.TIP_TRY_CHEAPER,
      ReviewCode.TIP_PERFECT,
    ]) {
      expect(tipText(code), ReviewCode[code]).not.toBe('');
    }
  });

  it('falls back to the id for nodes the builder does not name', () => {
    expect(nodeName('app')).toBe('The app servers');
    expect(nodeName('mystery')).toBe('mystery');
  });
});
