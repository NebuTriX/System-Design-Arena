import { describe, expect, it } from 'vitest';
import { ComponentKind } from '@arena/core';
import { MAX_APP_REPLICAS, buildDesign, defaultSlots } from './design';

describe('buildDesign', () => {
  it('builds the minimal path client -> app -> db', () => {
    const d = buildDesign(defaultSlots);
    expect(d.nodes.map((n) => n.id)).toEqual(['client', 'app', 'db']);
    expect(d.edges.map((e) => `${e.from}>${e.to}`)).toEqual(['client>app', 'app>db']);
  });

  it('chains every optional slot in order', () => {
    const d = buildDesign({ ...defaultSlots, cdn: true, lb: true, cache: true, db: 'nosql' });
    expect(d.nodes.map((n) => n.id)).toEqual(['client', 'cdn', 'lb', 'app', 'cache', 'db']);
    expect(d.edges).toHaveLength(5);
    expect(d.nodes.at(-1)?.kind).toBe(ComponentKind.NOSQL_DB);
  });

  it('clamps replica counts', () => {
    const d = buildDesign({ ...defaultSlots, appReplicas: 99, dbReplicas: 0 });
    expect(d.nodes.find((n) => n.id === 'app')?.replicas).toBe(MAX_APP_REPLICAS);
    expect(d.nodes.find((n) => n.id === 'db')?.replicas).toBe(1);
  });

  it('carries resilience settings', () => {
    const d = buildDesign({ ...defaultSlots, failover: true, circuitBreaker: true });
    expect(d.resilience).toMatchObject({ failover: true, retryBackoff: false, circuitBreaker: true });
  });

  it('is deterministic for equal slots', () => {
    expect(buildDesign(defaultSlots)).toEqual(buildDesign({ ...defaultSlots }));
  });
});
