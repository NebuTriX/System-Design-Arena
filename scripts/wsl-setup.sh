#!/usr/bin/env bash
# One-time setup of the WSL (Ubuntu-22.04) toolchain used on this dev machine,
# where Windows-native Go binaries hang (see scripts/wsl-go.sh). Run as root:
#
#   wsl -d Ubuntu-22.04 -- bash -c "tr -d '\r' < scripts/wsl-setup.sh | bash"
set -euo pipefail
cd /tmp
if [ ! -x /usr/local/go/bin/go ]; then
  curl -fsSL -o go.tgz https://go.dev/dl/go1.25.4.linux-amd64.tar.gz
  rm -rf /usr/local/go && tar -C /usr/local -xzf go.tgz
fi
if ! command -v tinygo >/dev/null; then
  curl -fsSL -o tinygo.deb https://github.com/tinygo-org/tinygo/releases/download/v0.41.1/tinygo_0.41.1_amd64.deb
  dpkg -i tinygo.deb
fi
if [ ! -x /opt/binaryen/bin/wasm-opt ]; then
  tag=$(curl -fsSL https://api.github.com/repos/WebAssembly/binaryen/releases/latest | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)
  curl -fsSL -o binaryen.tgz "https://github.com/WebAssembly/binaryen/releases/download/${tag}/binaryen-${tag}-x86_64-linux.tar.gz"
  rm -rf /opt/binaryen && mkdir -p /opt/binaryen && tar -C /opt/binaryen --strip-components=1 -xzf binaryen.tgz
fi
# Check the path itself: WSL's PATH also sees Windows npm shims named buf.
if [ ! -x /usr/local/bin/buf ]; then
  tag=$(curl -fsSL https://api.github.com/repos/bufbuild/buf/releases/latest | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)
  curl -fsSL -o /usr/local/bin/buf "https://github.com/bufbuild/buf/releases/download/${tag}/buf-Linux-x86_64"
  chmod +x /usr/local/bin/buf
fi
/usr/local/go/bin/go version
tinygo version
/opt/binaryen/bin/wasm-opt --version
/usr/local/bin/buf --version
echo "WSL-SETUP-DONE"
