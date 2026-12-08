// Runs the real Arena simulator (engine/wasm, TinyGo) on a SimRequest and
// returns the SimResult. Both travel as proto JSON, so the types are the
// generated ones from proto/ (via @arena/core); nothing here is hand-written.
//
// The module is compiled once per process and reused: Devvit keeps server
// instances warm between requests.
import { fromJsonString, toJsonString } from '@bufbuild/protobuf';
import { SimRequestSchema, SimResultSchema, type SimRequest, type SimResult } from '@arena/core';
import { decodeBase64, runWasi } from './wasi';

export class SimError extends Error {
  constructor(
    message: string,
    /** The request itself is wrong (bad design, over budget), not the engine. */
    readonly invalid: boolean,
  ) {
    super(message);
  }
}

let compiled: Promise<WebAssembly.Module> | undefined;

/** Compiles the embedded module on first use. `load` returns its base64. */
export function simModule(load: () => string): Promise<WebAssembly.Module> {
  compiled ??= WebAssembly.compile(decodeBase64(load()));
  return compiled;
}

export async function runSimulation(module: WebAssembly.Module, req: SimRequest): Promise<SimResult> {
  const stdin = new TextEncoder().encode(toJsonString(SimRequestSchema, req));
  const { stdout, exitCode } = await runWasi(module, ['sim', 'run'], stdin);
  const text = new TextDecoder().decode(stdout);
  if (exitCode !== 0) throw new SimError(`simulator exited with ${exitCode}`, false);
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed === 'object' && parsed !== null && 'error' in parsed) {
    const { error, invalid } = parsed as { error: unknown; invalid?: unknown };
    throw new SimError(String(error), invalid === true);
  }
  return fromJsonString(SimResultSchema, text);
}
