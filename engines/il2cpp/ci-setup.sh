#!/usr/bin/env bash
# runs the native engine's setup because the IL2CPP fixture is built with the same LLVM tools
set -euo pipefail

engines/native/ci-setup.sh
