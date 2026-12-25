#!/usr/bin/env bash
# fetches UndertaleModTool, whose library the engine and the GameMaker fixture compile
set -euo pipefail

git submodule update --init --recursive --depth 1 engines/gamemaker/vendor/UndertaleModTool
