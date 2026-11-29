// Runs the TinyGo WASI build in "run" mode on testdata/sample_request.json and
// compares its stdout with testdata/sample_result.json, which the native Go
// test pins. Byte-identical output proves native and WASM runs agree.
//
//   tinygo build -o sim-wasi.wasm -target wasip1 .
//   node check-run.mjs sim-wasi.wasm
import { WASI } from 'node:wasi';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [wasmPath] = process.argv.slice(2);
if (!wasmPath) {
  console.error('usage: node check-run.mjs <sim.wasm>');
  process.exit(2);
}
const here = new URL('.', import.meta.url);
const request = readFileSync(new URL('testdata/sample_request.json', here));
const want = readFileSync(new URL('testdata/sample_result.json', here));

const dir = mkdtempSync(join(tmpdir(), 'arena-wasm-'));
const inPath = join(dir, 'stdin.json');
const outPath = join(dir, 'stdout.json');
writeFileSync(inPath, request);
const stdin = openSync(inPath, 'r');
const stdout = openSync(outPath, 'w');
try {
  const wasi = new WASI({ version: 'preview1', args: ['sim', 'run'], env: {}, stdin, stdout });
  const module = await WebAssembly.compile(readFileSync(wasmPath));
  const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
  wasi.start(instance);
} finally {
  closeSync(stdin);
  closeSync(stdout);
}
const got = readFileSync(outPath);
rmSync(dir, { recursive: true, force: true });

if (!got.equals(want)) {
  console.error(`MISMATCH: wasm output (${got.length} bytes) differs from native golden (${want.length} bytes)`);
  console.error(got.subarray(0, 300).toString());
  process.exit(1);
}
console.log(`ok: wasm run output matches native golden (${got.length} bytes)`);
