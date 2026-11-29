#!/usr/bin/env bash
# Runs a command with the WSL Go/TinyGo toolchain in the current directory.
# Windows-native Go binaries hang on this dev machine (since the 24 Nov 2026
# Windows updates), so Go work goes through WSL Ubuntu-22.04, e.g. from the
# repo root:
#
#   wsl -d Ubuntu-22.04 -- bash scripts/wsl-go.sh go test arena/engine/sim/...
set -euo pipefail
export PATH=/usr/local/go/bin:/usr/bin:/bin:$PATH
export WASMOPT=/opt/binaryen/bin/wasm-opt
export GOTOOLCHAIN=local
export GOFLAGS=-buildvcs=false
export GOCACHE=/root/.cache/go-build
exec "$@"
