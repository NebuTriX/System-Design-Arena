// The real simulator on Devvit's server: compiled once per warm instance.
import { create, fromJsonString } from '@bufbuild/protobuf';
import { PricesSchema, SimRequestSchema, type Prices } from '@arena/core';
import { SIM_WASM_BASE64 } from '../shared/sim-wasm';
import { runSimulation, simModule, SimError } from '../shared/sim';
import { runWasi } from '../shared/wasi';
import type { Simulate } from './game/game';

const module = () => simModule(() => SIM_WASM_BASE64);

let prices: Promise<Prices> | undefined;

/** The engine's price list, read from the same build that scores runs. */
export function enginePrices(): Promise<Prices> {
  prices ??= (async () => {
    const { stdout } = await runWasi(await module(), ['sim', 'prices'], new Uint8Array());
    const text = new TextDecoder().decode(stdout);
    if (text.includes('"error"')) throw new SimError(text, false);
    return fromJsonString(PricesSchema, text);
  })();
  return prices;
}

export const simulate: Simulate = async (day, design) =>
  runSimulation(await module(), create(SimRequestSchema, { seed: day.seed, scenario: day.scenario, design }));
