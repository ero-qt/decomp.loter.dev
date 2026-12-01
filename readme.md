# decomp.loter.dev

decomp.loter.dev is a decompiler that runs entirely in your browser.

The site's Privacy tab is about what stays in your browser and what the server keeps.

The site ships parts of other projects, which [third-party-notices.md](third-party-notices.md) lists with their licenses.

## Checking the live site

The About tab shows the site's version and commit. Each deploy signs the SHA-256 hash of every file it uploads through GitHub's artifact attestations and serves the hashes as [checksums.txt](https://decomp.loter.dev/checksums.txt). The GitHub release of that version has the same file.

This command checks that the deploy workflow signed the release's copy when it built the version's tag, here 1.2.1:

```sh
gh attestation verify checksums.txt -R ero-qt/decomp.loter.dev --signer-workflow ero-qt/decomp.loter.dev/.github/workflows/deploy.yml --source-ref refs/tags/1.2.1
```

`bun release/verify-live.ts https://decomp.loter.dev checksums.txt` then fetches every file in that copy from the live site and compares it with its hash. Both only cover what the server sent you at that moment.

## Hosting

Build the site with these commands:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
```

The build needs the .NET SDK 11.0.100 or a later 11.0 SDK on the `PATH` because it publishes the .NET engine with it. The IL2CPP engine runs in the same runtime and assembly, so it doesn't have a C# project of its own. `engines/dotnet/global.json` asks for that SDK and takes the newest 11.0 SDK that's installed.

The build puts the site in `artifacts/site`. Serve that folder with a web server. The web server has to send the headers in `shell/headers.ts` with every response, also with a missing file. For Apache, `host/htaccess` sends them and the cache headers. Put it into the site as `.htaccess`, like the deploy does. The build also writes a brotli copy, like `index.js.br`, beside each file that brotli makes at least a tenth smaller, which `host/htaccess` sends to a browser that accepts brotli. `bun release/check-live.ts <site's URL>` then checks a few of the server's responses against `host/htaccess`.

How this site is hosted on Uberspace is in [host/readme.md](host/readme.md).

The web server also has to send `.wasm` files as `application/wasm`, because the browser only compiles them while they load with that type. `engines/dotnet/_framework/dotnet.js` keeps its name from build to build. The other files in that folder get a new name when they change, so browsers can cache them for a long time, but not `dotnet.js`.

The build also builds the native engine's WebAssembly module, so it needs the submodules and the tools that the native engine's tests need, listed below. If you built the module before, set `NATIVE_MODULE` to its folder, like `artifacts/native/out`, and the build copies it without these tools. The CI does that with the module of its native job. The build puts `rizin.mjs`, `rizin.wasm` and the native engine's `share` and `sleigh` folders into a folder that gets a new name when one of them changes. Browsers can cache that folder for a long time, but not the engine's `module.json`, which has the folder's name. The native engine's `source` folder has the versions, glue and build scripts that the module was built from, with links to the commits of the forks of Rizin and rz-ghidra. Keep serving that folder with the module, because the LGPL of Rizin asks for it.

## Testing

The tests need a JDK 21 or later with `JAVA_HOME` set because they build the Java fixture with it. They also need that .NET SDK on the `PATH` because they build the .NET fixture and publish the .NET engine with it.

The native engine's tests first build its WebAssembly module from the forks of Rizin and rz-ghidra in `engines/native/vendor`, which are git submodules. Run `git submodule update --init --recursive` after you clone the repo to get them. The build needs Emscripten 6.0.9, Meson, Ninja, git and a C and C++ compiler for the host. Put them on the `PATH`, or set `NATIVE_EMSCRIPTEN`, `NATIVE_MESON` and `NATIVE_NINJA` to their folders. The first build downloads Rizin's Meson subprojects into `engines/native/vendor/rizin/subprojects`, which Rizin's git ignores. Set `NATIVE_SOURCES_SEED` to the `engines/native/vendor` folder of another clone that has them, to copy them from there without a download. `NATIVE_JOBS` sets how many compiles run at once, 2 by default, so the build stays under 1 GB of memory. The first build takes about 17 minutes with 2 jobs, and a build after a change compiles only what changed.

The native engine's tests build their fixture with clang, lld and LLVM's tools like `llvm-lipo`. They take each tool from the folder in `NATIVE_LLVM` when you set it, else from the `PATH`, also under a versioned name like `ld.lld-18`, which Linux packages often use. Only a tool that's in neither comes from Emscripten's LLVM, because emsdk's LLVM only builds WebAssembly. So install a full LLVM, like Ubuntu's `clang`, `lld` and `llvm` packages.

The IL2CPP engine's tests write a small `global-metadata.dat` and build the matching `GameAssembly.dll`, `libil2cpp.so` and armv7 `libil2cpp-armv7.so` with clang, `lld-link` and `ld.lld`, which they find the same way.

Some of the IL2CPP engine's tests, like `real.test.ts`, also read files of 4 Unity builds from Cpp2IL's tests, about 39 MB together. They take the `global-metadata.dat` of each build and the `GameAssembly.dll` of the 2019.4 and 2022.3 builds. The first test downloads them at a pinned commit of Cpp2IL into `artifacts/il2cpp-real` and checks each file's SHA-256 hash. The repo doesn't keep them because they include Unity's runtime.

---

AI-assisted.
