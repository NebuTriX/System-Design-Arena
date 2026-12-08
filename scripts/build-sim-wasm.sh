#!/usr/bin/env bash
# Builds the TinyGo WASI simulator (engine/wasm) for the Reddit game and prints
# its size. Runs in WSL on this machine (see scripts/wsl-go.sh); from the repo
# root:
#
#   wsl -d Ubuntu-22.04 -- bash -c "tr -d '\r' < scripts/build-sim-wasm.sh | bash -s -- <out.wasm> [tinygo flags...]"
set -euo pipefail
out=${1:?usage: build-sim-wasm.sh <out.wasm> [tinygo flags...]}
shift
export PATH=/usr/local/go/bin:/usr/bin:/bin:$PATH
export WASMOPT=/opt/binaryen/bin/wasm-opt GOTOOLCHAIN=local GOFLAGS=-buildvcs=false GOWORK=off
cd engine/wasm
tinygo build "$@" -o /tmp/sim-build.wasm -target wasip1 .
cp /tmp/sim-build.wasm "../../$out"
echo "built $out ($(stat -c %s /tmp/sim-build.wasm) bytes, flags: ${*:-none})"
