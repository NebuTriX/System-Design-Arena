// Runs the TinyGo WASI build and compares its output with the fingerprint the
// native Go tests pin, proving preview and ranked runs agree.
//
//   tinygo build -o sim.wasm -target wasip1 .
//   node check.mjs sim.wasm ../sim/testdata/sample_fingerprint.txt
import { WASI } from 'node:wasi';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [wasmPath, expectedPath] = process.argv.slice(2);
if (!wasmPath || !expectedPath) {
  console.error('usage: node check.mjs <sim.wasm> <expected-fingerprint-file>');
  process.exit(2);
}

const dir = mkdtempSync(join(tmpdir(), 'arena-wasm-'));
const outPath = join(dir, 'stdout.txt');
const fd = openSync(outPath, 'w');
try {
  const wasi = new WASI({ version: 'preview1', args: ['sim'], env: {}, stdout: fd });
  const module = await WebAssembly.compile(readFileSync(wasmPath));
  const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
  wasi.start(instance);
} finally {
  closeSync(fd);
}
const got = readFileSync(outPath, 'utf8').trim();
rmSync(dir, { recursive: true, force: true });

const want = readFileSync(expectedPath, 'utf8').trim();
if (got !== want) {
  console.error(`MISMATCH: wasm printed ${got}, native pinned ${want}`);
  process.exit(1);
}
console.log(`ok: wasm fingerprint ${got} matches native`);
