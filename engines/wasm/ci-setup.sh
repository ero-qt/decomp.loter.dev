#!/usr/bin/env bash
# installs WABT for wat2wasm, which builds the WebAssembly fixture
set -euo pipefail

sudo apt-get update
sudo apt-get install -y wabt
