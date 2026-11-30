import { readFileSync } from 'node:fs';
import { create, fromJson, type JsonValue } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { ComponentKind, DesignSchema, NodeSchema, PositionSchema, buildDesign, defaultSlots, slotsFromDesign, type Slots } from '../src';

const full: Slots = {
  cdn: true,
  lb: true,
  appReplicas: 4,
  cache: true,
  db: 'nosql',
  dbReplicas: 2,
  failover: true,
  retryBackoff: false,
  circuitBreaker: true,
};

describe('slotsFromDesign', () => {
  it('reads back the slots of any Quick Build design', () => {
    for (const s of [defaultSlots, full, { ...full, cdn: false, cache: false, db: 'sql' as const }]) {
      expect(slotsFromDesign(buildDesign(s))).toEqual(s);
    }
  });

  it('ignores layout', () => {
    const d = buildDesign(full);
    d.nodes[0]!.position = create(PositionSchema, { x: 3, y: 4 });
    expect(slotsFromDesign(d)).toEqual(full);
  });

  it('rejects anything buildDesign would not make', () => {
    const extra = buildDesign(full);
    extra.nodes.push(create(NodeSchema, { id: 'q', kind: ComponentKind.QUEUE, replicas: 1 }));
    expect(slotsFromDesign(extra)).toBeUndefined();

    const rewired = buildDesign(full);
    rewired.edges.reverse();
    expect(slotsFromDesign(rewired)).toBeUndefined();

    const tooMany = buildDesign(full);
    tooMany.nodes.find((n) => n.id === 'app')!.replicas = 9;
    expect(slotsFromDesign(tooMany)).toBeUndefined();

    expect(slotsFromDesign(create(DesignSchema))).toBeUndefined();
  });

  // content/hold.go builds the same designs in Go; every day's par design in
  // the Hold the Line calendar must read back as its slots.
  it('accepts every par design in the Hold the Line calendar', () => {
    const days = JSON.parse(readFileSync(new URL('../../../content/reddit/days.json', import.meta.url), 'utf8')) as {
      parDesign: JsonValue;
      parSlots: Slots;
    }[];
    expect(days.length).toBeGreaterThan(0);
    for (const day of days) {
      expect(slotsFromDesign(fromJson(DesignSchema, day.parDesign))).toEqual(day.parSlots);
    }
  });
});
