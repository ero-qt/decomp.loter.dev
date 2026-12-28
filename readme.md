# decomp.loter.dev

[decomp.loter.dev](https://decomp.loter.dev) is a decompiler that runs entirely in your browser. The files you open stay on your machine.

## Supported files

| Format | Files | Views |
|---|---|---|
| .NET assemblies | `.dll`, `.exe`, `.winmd`, `.nupkg` packages | C#, IL |
| GameMaker games | `data.win`, `game.unx`, `game.ios`, `game.droid` | GML |
| Java classes and archives | `.class`, `.jar`, `.war` | Java, Bytecode |
| Lua scripts and LÖVE games | `.luac`, `.love` | Lua |
| Native programs and libraries | `.exe`, `.dll`, `.sys`, `.efi`, `.so`, `.dylib`, `.elf`, files without an extension | C, Assembly |
| Unity IL2CPP games | `global-metadata.dat` plus `GameAssembly.dll` or `libil2cpp.so` | C# |
| WebAssembly modules | `.wasm` | WAT |

## Build

```sh
git submodule update --init --recursive
bun install --frozen-lockfile --ignore-scripts
bun run build   # writes the site to artifacts/site
```

The tools you need first are in [contributing.md](contributing.md#prerequisites).

## More

- [Contributing](contributing.md)
- [Hosting](host/readme.md)
- [Checking the live site](security.md)
- [Third-party notices](third-party-notices.md)
- [License](license.md)

---

AI-assisted.
