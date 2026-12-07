// A stand-in for the Devvit server when running the client locally
// (scripts/local.mjs): the same game rules and the real WASM simulator, with
// in-memory Redis and a fixed player. Never part of the Devvit bundle.
import { readFileSync } from 'node:fs';
import { create, fromJsonString, toJsonString } from '@bufbuild/protobuf';
import {
  HoldBoardResponseSchema,
  HoldRunRequestSchema,
  HoldRunResponseSchema,
  HoldShareResponseSchema,
  HoldTeaserResponseSchema,
  HoldTodayResponseSchema,
  HoldYesterdayResponseSchema,
  PricesSchema,
  SimRequestSchema,
  type Prices,
} from '@arena/core';
import { GameError, board, finishedDay, run, share, teaser, today, yesterday, type Player, type Simulate } from './game/game';
import { MemoryKv } from './game/kv';
import { runSimulation, SimError } from '../shared/sim';
import { runWasi } from '../shared/wasi';

const kv = new MemoryKv();
const wasm = WebAssembly.compile(readFileSync(new URL('../../wasm/sim.wasm', import.meta.url)));
let prices: Prices | undefined;

const simulate: Simulate = async (day, design) =>
  runSimulation(await wasm, create(SimRequestSchema, { seed: day.seed, scenario: day.scenario, design }));

async function enginePrices(): Promise<Prices> {
  if (!prices) {
    const { stdout } = await runWasi(await wasm, ['sim', 'prices'], new Uint8Array());
    prices = fromJsonString(PricesSchema, new TextDecoder().decode(stdout));
  }
  return prices;
}

export type LocalResponse = { status: number; body: string };

/**
 * Handles one /api request. `who` picks a pretend player ("" for logged out);
 * `postDay` pretends the game was opened from that day's post.
 */
export async function handle(method: string, path: string, body: string, who: string, nowMs: number, postDay = 0): Promise<LocalResponse> {
  const player: Player = who ? { userId: `t2_${who}`, username: who } : undefined;
  try {
    if (method === 'GET' && path === '/api/today') {
      return { status: 200, body: toJsonString(HoldTodayResponseSchema, await today(kv, player, nowMs, await enginePrices(), postDay)) };
    }
    const dayPath = /^\/api\/day\/(\d+)$/.exec(path);
    if (method === 'GET' && dayPath) {
      return { status: 200, body: toJsonString(HoldYesterdayResponseSchema, await finishedDay(kv, Number(dayPath[1]), nowMs, simulate)) };
    }
    if (method === 'POST' && path === '/api/run') {
      const req = fromJsonString(HoldRunRequestSchema, body);
      const setFlair = async (username: string, text: string) => console.log(`[local] flair for ${username}: ${text}`);
      return { status: 200, body: toJsonString(HoldRunResponseSchema, await run(kv, player, req, nowMs, simulate, setFlair)) };
    }
    if (method === 'GET' && path === '/api/yesterday') {
      return { status: 200, body: toJsonString(HoldYesterdayResponseSchema, await yesterday(kv, nowMs, simulate)) };
    }
    if (method === 'POST' && path === '/api/share') {
      const out = await share(kv, player, nowMs, async (text) => console.log(`[local] comment by ${who}:\n${text}`));
      return { status: 200, body: toJsonString(HoldShareResponseSchema, out) };
    }
    if (method === 'GET' && path === '/api/teaser') {
      return { status: 200, body: toJsonString(HoldTeaserResponseSchema, await teaser(nowMs, simulate)) };
    }
    if (method === 'GET' && path === '/api/board') {
      return { status: 200, body: toJsonString(HoldBoardResponseSchema, await board(kv, player, nowMs)) };
    }
    return { status: 404, body: JSON.stringify({ error: 'not found' }) };
  } catch (err) {
    if (err instanceof GameError) return { status: err.status, body: JSON.stringify({ error: err.message }) };
    if (err instanceof SimError && err.invalid) return { status: 400, body: JSON.stringify({ error: 'That design cannot run on today’s budget.' }) };
    console.error(err);
    return { status: 500, body: JSON.stringify({ error: String(err) }) };
  }
}
