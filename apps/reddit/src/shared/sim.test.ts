// Runs the real simulator build through the same code path as the Devvit
// server and checks it against the native Go golden output.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { create, equals, fromJsonString } from '@bufbuild/protobuf';
import { ComponentKind, DesignSchema, SimRequestSchema, SimResultSchema } from '@arena/core';
import { runSimulation, SimError } from './sim';

const root = new URL('../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));

const module = await WebAssembly.compile(read('apps/reddit/wasm/sim.wasm'));
const request = fromJsonString(SimRequestSchema, read('engine/wasm/testdata/sample_request.json').toString());
const golden = fromJsonString(SimResultSchema, read('engine/wasm/testdata/sample_result.json').toString());

describe('runSimulation', () => {
  it('matches the native Go golden result', async () => {
    const result = await runSimulation(module, request);
    expect(equals(SimResultSchema, result, golden)).toBe(true);
    expect(result.summary?.score).toBe(golden.summary?.score);
    expect(result.ticks).toHaveLength(60);
  });

  it('gives the same result every run', async () => {
    const a = await runSimulation(module, request);
    const b = await runSimulation(module, request);
    expect(equals(SimResultSchema, a, b)).toBe(true);
  });

  it('reports an over-budget design as invalid', async () => {
    const over = create(SimRequestSchema, { ...request, scenario: { ...request.scenario!, budget: 5 } });
    await expect(runSimulation(module, over)).rejects.toSatisfy((e) => e instanceof SimError && e.invalid);
  });

  it('reports a broken design as invalid', async () => {
    const broken = create(SimRequestSchema, {
      seed: request.seed,
      scenario: request.scenario,
      design: create(DesignSchema, { nodes: [{ id: 'db', kind: ComponentKind.SQL_DB, replicas: 1 }] }),
    });
    await expect(runSimulation(module, broken)).rejects.toSatisfy((e) => e instanceof SimError && e.invalid);
  });
});
