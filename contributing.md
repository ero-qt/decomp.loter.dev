# Contributing

## Prerequisites

- [Bun](https://bun.sh)
- [.NET SDK 11.0](https://dotnet.microsoft.com/download/dotnet/11.0)
- [JDK 21](https://adoptium.net) or later, with `JAVA_HOME` set
- [Emscripten 6.0.9](https://emscripten.org/docs/getting_started/downloads.html)
- [Meson](https://mesonbuild.com) and [Ninja](https://ninja-build.org)
- LLVM with clang and lld, like Ubuntu's `clang`, `lld` and `llvm` packages
- [Lua 5.1](https://www.lua.org/versions.html#5.1), [Lua 5.4](https://www.lua.org/versions.html#5.4) and [LuaJIT](https://luajit.org), like Ubuntu's `lua5.1`, `lua5.4` and `luajit` packages
- [WABT](https://github.com/WebAssembly/wabt), like Ubuntu's `wabt` package
- git and a C and C++ compiler

## Set up

```sh
git submodule update --init --recursive
bun install --frozen-lockfile --ignore-scripts
```

## Build and test

```sh
bun run build   # writes the site to artifacts/site
bun run check   # type check
bun run test    # every test file
bun test ./shell/start/page.test.ts   # 1 test file
```

> [!NOTE]
> Building the native engine takes about 17 minutes the first time.

## Environment variables

All of them are optional.

| Variable | Default | Effect |
|---|---|---|
| `NATIVE_MODULE` | not set | Copies a built native module from this folder, like `artifacts/native/out`, and skips its build. |
| `NATIVE_EMSCRIPTEN`, `NATIVE_MESON`, `NATIVE_NINJA` | `PATH` | Folders of these tools. |
| `NATIVE_LLVM` | `PATH` | Folder of clang, lld and LLVM's tools. |
| `NATIVE_SOURCES_SEED` | not set | Copies Rizin's subprojects from another clone's `engines/native/vendor` and skips their download. |
| `NATIVE_JOBS` | 2 | Compiles that run at once. |
| `LUA_TOOLS` | `PATH` | Folder of `luac5.1`, `luac5.4` and `luajit`. |
| `WASM_WABT` | `PATH` | Folder of `wat2wasm`. |
