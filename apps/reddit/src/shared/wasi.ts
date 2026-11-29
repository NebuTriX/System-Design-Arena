// A tiny, deterministic WASI preview1 host for the TinyGo build of the
// simulator (engine/wasm). It needs nothing but the WebAssembly global, so it
// runs on Devvit's Node server (no node:wasi, no fs) and in a browser.
//
// Clocks read 0 and random_get fills zeros: the engine takes no wall-clock time
// or unseeded randomness, so results must not depend on them anyway.

const ESUCCESS = 0;
const EBADF = 8;
const ENOSYS = 52;

class ProcExit extends Error {
  constructor(readonly code: number) {
    super(`proc_exit(${code})`);
  }
}

export type WasiRun = { stdout: Uint8Array; exitCode: number };

type Fn = (...args: never[]) => number;

/** Runs the module's _start once with the given argv and stdin. */
export async function runWasi(module: WebAssembly.Module, args: string[], stdin: Uint8Array): Promise<WasiRun> {
  let memory: WebAssembly.Memory | undefined;
  const out: Uint8Array[] = [];
  let outLen = 0;
  let inPos = 0;
  const enc = new TextEncoder();
  const argv = args.map((a) => enc.encode(`${a}\0`));
  const argvBytes = argv.reduce((n, a) => n + a.length, 0);

  const dv = () => {
    if (!memory) throw new Error('memory not ready');
    return new DataView(memory.buffer);
  };
  const bytes = (ptr: number, len: number) => {
    if (!memory) throw new Error('memory not ready');
    return new Uint8Array(memory.buffer, ptr, len);
  };

  const impl: Record<string, Fn> = {
    fd_write: (fd: number, iovs: number, iovsLen: number, nwritten: number) => {
      const v = dv();
      let total = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = v.getUint32(iovs + i * 8, true);
        const len = v.getUint32(iovs + i * 8 + 4, true);
        if (fd === 1) {
          out.push(bytes(ptr, len).slice());
          outLen += len;
        }
        total += len;
      }
      v.setUint32(nwritten, total, true);
      return ESUCCESS;
    },
    fd_read: (fd: number, iovs: number, iovsLen: number, nread: number) => {
      if (fd !== 0) return EBADF;
      const v = dv();
      let total = 0;
      for (let i = 0; i < iovsLen && inPos < stdin.length; i++) {
        const ptr = v.getUint32(iovs + i * 8, true);
        const len = v.getUint32(iovs + i * 8 + 4, true);
        const n = Math.min(len, stdin.length - inPos);
        bytes(ptr, n).set(stdin.subarray(inPos, inPos + n));
        inPos += n;
        total += n;
      }
      v.setUint32(nread, total, true);
      return ESUCCESS;
    },
    proc_exit: (code: number) => {
      throw new ProcExit(code);
    },
    random_get: (buf: number, len: number) => {
      bytes(buf, len).fill(0);
      return ESUCCESS;
    },
    clock_time_get: (_id: number, _precision: bigint, outPtr: number) => {
      dv().setBigUint64(outPtr, 0n, true);
      return ESUCCESS;
    },
    args_sizes_get: (argc: number, size: number) => {
      dv().setUint32(argc, argv.length, true);
      dv().setUint32(size, argvBytes, true);
      return ESUCCESS;
    },
    args_get: (argvPtr: number, bufPtr: number) => {
      let p = bufPtr;
      argv.forEach((a, i) => {
        dv().setUint32(argvPtr + i * 4, p, true);
        bytes(p, a.length).set(a);
        p += a.length;
      });
      return ESUCCESS;
    },
    environ_sizes_get: (count: number, size: number) => {
      dv().setUint32(count, 0, true);
      dv().setUint32(size, 0, true);
      return ESUCCESS;
    },
    environ_get: () => ESUCCESS,
    fd_fdstat_get: (fd: number, outPtr: number) => {
      if (fd > 2) return EBADF;
      bytes(outPtr, 24).fill(0);
      dv().setUint8(outPtr, 2); // character device
      return ESUCCESS;
    },
    fd_prestat_get: () => EBADF,
    sched_yield: () => ESUCCESS,
  };

  // Anything else TinyGo imports gets a stub that reports ENOSYS, so a new
  // import never stops the module from instantiating.
  const wasi: Record<string, Fn> = {};
  for (const imp of WebAssembly.Module.imports(module)) {
    if (imp.kind === 'function') wasi[imp.name] = impl[imp.name] ?? (() => ENOSYS);
  }

  const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi });
  if (!(instance.exports.memory instanceof WebAssembly.Memory)) throw new Error('no exported memory');
  memory = instance.exports.memory;
  const start = instance.exports._start;
  if (typeof start !== 'function') throw new Error('no _start export');

  let exitCode = 0;
  try {
    start();
  } catch (err) {
    if (err instanceof ProcExit) exitCode = err.code;
    else throw err;
  }
  const stdout = new Uint8Array(outLen);
  let off = 0;
  for (const chunk of out) {
    stdout.set(chunk, off);
    off += chunk.length;
  }
  return { stdout, exitCode };
}

export function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf;
}
