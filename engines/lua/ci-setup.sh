#!/usr/bin/env bash
# installs the compilers of Lua 5.1, Lua 5.4 and LuaJIT for the Lua fixture
set -euo pipefail

sudo apt-get update
sudo apt-get install -y lua5.1 lua5.4 luajit
