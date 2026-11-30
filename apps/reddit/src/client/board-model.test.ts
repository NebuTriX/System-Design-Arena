import { describe, expect, it } from 'vitest';
import { MAX_APP_REPLICAS, MAX_DB_REPLICAS, buildDesign, defaultSlots, slotsFromDesign } from '@arena/core';
import { TRAY, canDrop, drop, filled, lift, partIn, socketOf } from './board-model';

describe('board model', () => {
  it('adds single parts once', () => {
    const out = drop(defaultSlots, 'cdn');
    expect(out.ok && out.slots.cdn).toBe(true);
    if (!out.ok) throw new Error('drop failed');
    expect(drop(out.slots, 'cdn')).toEqual({ ok: false, reason: 'have' });
  });

  it('stacks app servers up to the limit', () => {
    let s = defaultSlots;
    for (let i = 1; i < MAX_APP_REPLICAS; i++) {
      const out = drop(s, 'app');
      if (!out.ok) throw new Error('drop failed');
      s = out.slots;
    }
    expect(s.appReplicas).toBe(MAX_APP_REPLICAS);
    expect(canDrop(s, 'app')).toBe(false);
  });

  it('swaps the database kind and stacks the same kind', () => {
    const swapped = drop(defaultSlots, 'nosql');
    expect(swapped).toMatchObject({ ok: true, verb: 'swapped' });
    if (!swapped.ok) throw new Error('drop failed');
    expect(swapped.slots.db).toBe('nosql');
    expect(swapped.slots.dbReplicas).toBe(1);
    const stacked = drop(swapped.slots, 'nosql');
    expect(stacked.ok && stacked.slots.dbReplicas).toBe(2);
    expect(canDrop({ ...defaultSlots, dbReplicas: MAX_DB_REPLICAS }, 'sql')).toBe(false);
    expect(canDrop({ ...defaultSlots, dbReplicas: MAX_DB_REPLICAS }, 'nosql')).toBe(true);
  });

  it('lifts parts but keeps one app server and one database', () => {
    expect(lift(defaultSlots, 'app')).toBeUndefined();
    expect(lift(defaultSlots, 'db')).toBeUndefined();
    expect(lift(defaultSlots, 'cache')).toBeUndefined();
    expect(lift({ ...defaultSlots, cache: true }, 'cache')?.cache).toBe(false);
    expect(lift({ ...defaultSlots, appReplicas: 3 }, 'app')?.appReplicas).toBe(2);
  });

  it('only ever makes legal Quick Build designs', () => {
    let s = defaultSlots;
    for (let round = 0; round < 4; round++) {
      for (const p of TRAY) {
        const out = drop(s, p);
        if (out.ok) s = out.slots;
        expect(slotsFromDesign(buildDesign(s))).toEqual(s);
      }
    }
    expect(filled(s, socketOf('sql'))).toBeGreaterThan(0);
    expect(partIn(s, 'db')).toBe(s.db);
  });
});
