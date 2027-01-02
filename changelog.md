# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.10.0] - 2027-01-02

### Added

- The C# version of .NET files can be changed in the settings, from C# 1 to C# 15.
- Decompiled code follows the editor's indentation settings, like `Tab Size` and `Insert Spaces`, and the indentation menu in the status bar.

### Changed

- C# and IL are indented with 4 spaces by default instead of tabs.
- WebAssembly is indented with 4 spaces by default instead of 2.

### Fixed

- The `Deconstruct` method of a record in a .NET file shows in the Symbols view. Before, only the C# showed the method.

## [1.9.0] - 2026-12-31

### Added

- The order of fields, methods and other members in the Symbols view and in the C# of .NET and Unity files can be changed in the settings, which the new gear button of the Symbols view opens. You can drag the 6 groups, like fields and methods, into another order. The members of each group are sorted from A to Z or as in the file. This also applies to functions outside a class, like in Lua or C files.
- The settings have options for the C# of .NET files, like writing async methods and lambdas as the compiler's classes or always writing `this.` before members. There are also options for Java, like the line length, and for GameMaker, like the place of each `{`.

### Changed

- Hovering a GameMaker function always shows its declaration on 1 line, also when a parameter gets a struct by default.

## [1.8.3] - 2026-12-30

### Changed

- Missing files are listed in 1 row at the top of the Symbols view, like `22 files not loaded`. Before, they were above the symbols of each file.
- A class's members are in the same order in the C# of .NET and Unity files as in the Symbols view. Nested types come first, then fields, constructors, properties, events and methods, each sorted by name. Before, they were in the same order as in the file.
- Constructors come before the properties in the Symbols view. Finalizers are sorted among the constructors, indexers among the properties and operators among the methods.

### Fixed

- The Explorer can be dragged back to the left after you moved it to the right or the bottom.
- Opening a document on a phone doesn't open the keyboard.
- An expanded row in the Symbols view stays expanded while the scripts of a LÖVE game are still being decompiled. Before, the row sometimes collapsed.

## [1.8.2] - 2026-12-29

### Fixed

- A LÖVE game opens at once and lists its scripts. Each compiled script is decompiled by itself, the one you open first. A script that crashes the decompiler or takes longer than 2 minutes keeps its row, with the reason in its document. Before, the game only opened after every script, or not at all with such a script.

## [1.8.1] - 2026-12-28

### Fixed

- The C# of a .NET assembly shows up when the name of a type forwarder can't be read. Before, every method of the file showed an error in place of its code.
- A .NET assembly with a method whose address can't be read lists its other symbols and strings. Before, the file's row only showed `ValueTooLarge`.
- Damaged IL2CPP metadata whose assemblies refer to types that the file doesn't have opens with the types that are there. Before, the engine crashed while it opened the file.
- Hovering a field, method or property of damaged IL2CPP metadata shows its declaration when the members of a type before it can't be read. Before, the engine crashed.
- A hover doesn't show up when the engine crashes on its symbol. Before, it showed that the engine crashed.
- A document or a hover that stopped an engine twice isn't tried a 3rd time. Before, every new try stopped the engine again, so its other open files had to open again.
- A file that you open without a connection shows that the engine didn't load. Before, its row showed that the engine crashed.

## [1.8.0] - 2026-12-28

### Added

- WebAssembly modules open from their `.wasm` file. Functions, globals, imports and the module's other parts are in the Symbols view by section. Each function shows up as WAT, WebAssembly's text format. Hover, Go to definition and string search work. Find references works for functions and globals.

### Changed

- Find references is about 4 times faster for a field or a method of a large JAR.
- Find references in a LÖVE game only takes long the first time. Each later search in the same game shows its result at once.
- The first GameMaker file only needs a download of about 2.6 MB. Before, it was 3.5 MB.
- The Open Files button shows up sooner in Chromium browsers, like Chrome and Edge, on a connection with a long delay to the site. It's about 0.6 seconds sooner with a delay of 300 ms.

## [1.7.0] - 2026-12-28

### Added

- GameMaker games open from their `data.win`, `game.unx`, `game.ios` or `game.droid` file. The scripts, the events of each object and the code of rooms and timelines are decompiled to GML. Hover and Find references work for functions, variables and assets. Go to definition works for functions and variables. Sprites, sounds, fonts and more are listed under Resources. A game that GameMaker compiled to native code only shows its resources.

## [1.6.0] - 2026-12-25

### Added

- The site opens the .NET assemblies in a NuGet package when you drop or pick its `.nupkg` file. It asks for the target framework when the package has assemblies for more than one.
- You can search nuget.org with Open NuGet Package in the Symbols view and open a package without downloading its file yourself. The site asks for the version. Your browser downloads the package directly from nuget.org.
- The site decompiles compiled Lua scripts, like `.luac` files from Lua 5.1, Lua 5.4 and LuaJIT. The functions of a script show up in the Symbols view. Hover, Go to definition and Find references work for functions, parameters and local variables.
- LÖVE games open from their `.love` file. The scripts are in the Symbols view by folder with their functions, plain ones as they are and compiled ones decompiled. Hover, Go to definition and Find references work across a game's scripts, also through `require`. Images, sounds and other files are listed with their sizes under Resources.

### Changed

- The .NET engine uses ILSpy's decompiler 11.3 now. A `with` expression that awaits a value shows up as one expression in C#. Before, it was split into lines that don't compile. The new version also has security fixes for damaged and crafted files.

### Fixed

- A file's row in the Symbols view stays in its place and stays expanded when you open the file again from the same path. Before, the row was gone until the file opened and came back collapsed.
- A member's row stays selected after you click it in the Symbols view. Before, the selection sometimes jumped to the row of its class.
- A menu that you open while a document loads stays open. Another tab that you switch to in the meantime stays in front. Before, the document came back to the front once its text arrived, which closed the menu.
- C# shows up for more .NET types, like `Enumerable` in `System.Linq.dll`. Before, a type that passes a list like `[a, b]` as a span only showed an error, unless .NET's core library was open too.
- A .NET file with a damaged type name, like some obfuscators write it, opens and shows its other types. Before, it didn't show any.

## [1.5.0] - 2026-12-03

### Changed

- The first native file of a later visit opens faster, because the browser keeps the native engine's module and data files for a year and doesn't check each of them with the server again. The browser also keeps them through a release that doesn't change the module.
- The first native file of a visit needs fewer downloads. The native engine fetches its type and format databases with one request instead of 170, and only fetches the Windows databases when a PE file opens. A 64-bit x86 file also skips the 32-bit x86 language, 0.4 MB, because the decompiler only fetches the language for the file's bits. The decompiler's 36 specification files come with one request.
- A first visit downloads about a quarter less, because the host sends the copies of the site's files that the build compressed with brotli. The native engine's module, for example, comes as 2.7 MB instead of 3.7 MB.
- Returning visitors keep VS Code's workbench, about 2 MB, in the browser's cache through a release that only changes the site's own code and uses the same parts of the workbench, because the workbench's code comes in a file of its own.
- The site shows its About page right away instead of a blank page while VS Code's workbench loads, because the About page's text comes with the site's HTML. On a 4G connection, the text shows up after about half a second instead of 3 seconds.
- The Open Files and Open Folder buttons show up sooner after the About tab, about half a second sooner on a 4G connection. The site fetches the Symbols view's code with the page and its engines' manifests while VS Code's workbench starts, instead of one after the other once the workbench is up. It also doesn't fetch the 2 color themes for the symbol icons, because their colors come with the code.
- A .NET file's symbols list about a sixth faster, because the engine writes most names of the Symbols view's rows itself. Before, the decompiler built a syntax tree for each name. Newtonsoft.Json, for example, lists in 2.4 seconds instead of 2.9.
- A Java archive opens about a quarter faster, because the engine doesn't decode each method's instructions to list the archive's classes. It only decodes them for the few methods whose listing needs them, like a record's accessors.
- The first method bodies of an IL2CPP game without an `Assembly-CSharp.dll` come sooner, because the engine fetches the native engine and opens the game's binary as soon as the binary is paired. Before, it only did that for a game with scripts of its own.
- A click on a symbol opens its tab right away when the engine needs longer than 150 ms for the document. The text and the cursor follow once the engine wrote the document. Before, nothing changed in the editor until then, which took up to a few seconds for a long function.

## [1.4.3] - 2026-11-30

### Changed

- The Support tab counts the months from today to the day the server is paid until, so its bar gets shorter each day. Before, it showed the host's balance in euros as of the day the host last read it.
- The Assembly view of a native function shows all of the function's code, also when the function has more than 256 KB of it. A long function's first lines show up while the engine still writes the rest, and the cursor and the scroll position stay where they are when the rest comes. Rizin only analyzes a function's first 262,144 instructions, which is about 1 MB of x86 code. A function that's longer than that ends with a note.
- The Assembly view opens about twice as fast, because Rizin doesn't compile its regular expressions again for every instruction.

### Fixed

- A `<` in C# code keeps the color of an operator when its document opens while the browser is busy. It doesn't turn red like a bracket without its pair.

## [1.4.2] - 2026-11-26

### Fixed

- A static field that a method reads through a generic class, like `Singleton<Circle>.Instance`, reads as `Class.field` in the C# body. IL2CPP finds that class at run time in a table of the method's class. The engine now reads that table from the game. Both names link to their rows, the class to its generic type. The steps that find the class and run its static constructor don't show in the body.

## [1.4.1] - 2026-11-26

### Changed

- A call of code that several methods share reads as one of those methods when only that one fits the call's arguments, like `this.Radius`. If an operator is among the methods that fit, the call reads as the operator, so `String.op_Equality` reads as `a == "Tutorial"`. A call of a constructor's shared code on a new object of the constructor's type reads as `new Square()`. The method's name links to its place in the stubs and shows its hover.

### Fixed

- A `<`, `<=` or `<<` in C# code has the color of an operator, not the red of a bracket without its pair.
- A constructor's call of its base class's constructor reads as `base(name)`, not `base..ctor(name)`. A generic type's constructor that runs through code its instances share reads as `new Dictionary<int, bool>()` with the allocation, and the note of shared code shows a constructor as `Circle.Circle`.

## [1.4.0] - 2026-11-25

### Added

- Unity games built with IL2CPP open from their `global-metadata.dat`. The Symbols view lists every assembly's types and members by name. The search lists the strings of the game's metadata too. Pick the game's `GameAssembly.dll` or `libil2cpp.so` on the missing file's row to get each type as a C# stub with the types of its members. Until then, the stubs show `object` in place of each type, with a note on top about the missing file. The .NET engine's decompiler writes the stubs, so they look, color and link like the C# of a .NET assembly. Go to definition on a type in a stub opens that type, even in another assembly of the game. Games from the Unity 6000.5 alpha and the 6000.6 beta don't open. The site tells you that the engine can't read their metadata.
- The hover of a field shows its offset, and the hover of a method shows the addresses of its code on 1 line. A hover doesn't wait while the engine still writes the C of a type.
- When you open a type of a game with its binary, the native engine's decompiler turns the code of each of its methods into C#, which becomes the method's body in the stub. The stub shows up right away. Its methods' bodies fill in while the engine writes them. A method whose code the native engine can't decompile gets a comment in its body with the reason. Once the engine has the binary, it decompiles the methods of `Assembly-CSharp` and of the assembly of the type you open in the background, so a type you open later shows its bodies right away.
- The decompiler prints the bodies the way C# writes code. A field reads as `this.field`, a static field as `Class.field` and a call as `value.Method(arguments)` or `Class.Method(arguments)`, without IL2CPP's hidden last argument. A getter or a setter reads as its property, an operator as its sign, a base class's method as `base.Method()` and a new object with its constructor as `new Circle(1)`. Types have their C# names, like `int`, `bool` and `string`. A compiler's field keeps its real name, like `<Radius>k__BackingField`. The globals that IL2CPP fills with metadata read like `typeof(Circle)` or `Dictionary<string, int>.Add`. IL2CPP's checks that run static constructors and fill metadata don't show. A failed null check reads as `throw new NullReferenceException()`. Code that C# doesn't have a form for stays C. Each type, method or field that a body names links to its place in the game's stubs and shows its hover, so Go to definition on it opens its type's stub.
- Methods that share their code, like 2 getters that the linker folded into 1 function, show that code under a comment with links to the other methods. The body then reads the object by offsets, because the code doesn't belong to 1 class.
- A property with the compiler's backing field stays `{ get; set; }` in the stub. The Symbols view lists a property's accessors under the property.
- A method's body returns the value of the method's return type.
- The game lists the binary you pick as its file. Go to definition on a function of the binary in a body opens the function's C, even a function without a name, like `sub_18012712c`. A global of the binary, like `data_180974519`, opens with its bytes. The binary doesn't open a second time in the native engine.
- The native engine's C keeps each statement on 1 line, even a call with a long name.
- A game's `GameAssembly.dll` or `libil2cpp.so` in the native engine lists `script.json` and the game's `global-metadata.dat` as missing files. Pick a `script.json` from Il2CppDumper on its row and the tree and the C show the game's functions by name, like `Player$$Update`.
- When you pick the game's `global-metadata.dat` on its row under a `GameAssembly.dll` or `libil2cpp.so` in the native engine, the IL2CPP engine opens the game with the binary. The binary then closes in the native engine.
- The IL2CPP engine gives the decompiler the structs of the game's classes and the parameters of each method, so a body reads a field by its name. It also gives it the globals that the game fills with metadata, and a class's static fields, so a static method reads `Debug.s_Logger`.
- The native engine reads the lists `ScriptMetadata`, `ScriptMetadataMethod` and `ScriptString` of Il2CppDumper's `script.json`, so its C shows the globals that a game fills with metadata by name, like `UnityEngine.Debug_TypeInfo`.
- The native engine decompiles 32-bit ARM code, like the `libil2cpp.so` of an Android game, in ARM mode and in Thumb mode. It reads bit 0 of a method's address as the mark of Thumb code, like Unity sets it.
- Files you open together find each other now. If one of them is a missing file of another, like `GameAssembly.dll` or `libil2cpp.so` next to its `global-metadata.dat`, the site adds it to that file without a pick. You can also open them one after the other from the same folder, like the metadata after its `GameAssembly.dll`.

### Changed

- A symbol's hover shows its facts on 1 line under its declaration, with each value in code font, like `token 0x06000012`.
- The search for symbols and strings shows each file's results as soon as that file is searched, so a slow file doesn't hold back the others.

## [1.3.0] - 2026-11-25

### Added

- Ctrl+Shift+F and the search button of the Symbols view open a search for symbols and strings. `kind:method`, `is:public`, `is:static` and `in:Shapes.dll` filter the results by kind, by accessibility or modifier and by file, engine or assembly, also without a name. `Shape.Area` finds `Area` in `Shape`. A quote searches the strings, like `"hello`.
- The search also lists a string whose user the engine doesn't know.
- The Symbols view selects the row of the document in the editor, like after Go to definition into another type.

### Changed

- The C of a native function with many calls opens faster in a file with many symbols. A function with 5,000 calls in a file of 100,000 functions took 4 seconds to get ready and now takes a fraction of a second.
- The .NET engine keeps the symbols of an open assembly when another assembly opens or closes that it doesn't reference. Before, each open and close made the engine read the symbols of every open assembly again.
- Go to Symbol in Workspace answers each key faster in files with many symbols, because it keeps the list of names between the keys.
- Ctrl+Shift+F opens the new search. Before, it opened Go to Symbol in Workspace with a quote. Ctrl+T still opens Go to Symbol in Workspace.
- The About tab keeps the line with the source link and the version at its bottom. The rest of the page scrolls under it, also on a phone.
- The About, Privacy and Support tabs don't show a shadow at their top after you scroll.

### Fixed

- The host shows the first link or bad file of a release with thousands of them and removes the release. Before, the check stopped without a message and the release stayed on the host.
- The native engine lists a namespace whose name starts with `operator`, like `operators::add`, as a namespace with its functions. Before, the whole name showed up as 1 operator.
- The native engine keeps the whole name of a function whose parentheses aren't its parameters, like Go's `main.(*T).Method`. Before, the tree and the C cut such a name at its parenthesis.
- Find All References and the string search stop at once when you cancel them in a large native file. Before, the first search of a file's code ran in 1 step. A cancel that took longer than 2 seconds restarted the engine with every open native file.
- Find All References of a .NET type also finds the members whose code uses the type as a type argument, like `new List<Shape>()`, as the element of an array, as the type of a local or as the type of a caught exception.
- The C of an object file (`.o`) shows each global under its own name. Before, a global in `.bss` could show up as a string that sat at the same place. A few 32-bit x86 functions in object files decompile now too.
- The C of an object file calls each function by its own symbol. Before, the first function of a section could show up as `.text` or as an ARM marker like `$x`.

### Security

- The native engine runs on a newer Rizin, which fixes memory bugs that a broken or hostile file could hit. Rizin fixed a use-after-free in PE relocations, an out-of-bounds write when it reads length-prefixed strings, a bad free and a NULL pointer crash in PDB type records, a double free in DWARF data, a heap overflow in `rz_analysis_mask()` and undefined behavior in the ELF reader.

## [1.2.2] - 2026-11-23

### Added

- The About tab links the third-party notices, which the site serves as `third-party-notices.txt`.

### Changed

- The .NET engine runs on the final .NET 11 runtime (11.0.0). Building the site needs the .NET SDK 11.0.100 or a later 11.0 SDK.

### Fixed

- On a Mac, both Cmd+Backspace and the Delete key close the selected file in the Symbols view, like in VS Code's explorer.
- A collapsed file's row in the Symbols view clears the error of a picked companion file once a later pick works.
- A deploy job that I run again after the site switched to its release goes through. The host drops an upload with the same files as the live release and keeps the live balance.
- The .NET engine skips a type reference or a generic type that points back at itself in a broken file, so opening the C# of a type in that file can't crash the engine.
- The Java engine skips a class with a broken switch instruction and counts it with the classes it can't read, so that class can't freeze the engine.
- The native engine starts over after it crashes inside Rizin or Ghidra while it lists, decompiles or searches a file. Before, the next clicks could fail in odd ways until you reloaded the page.

### Security

- The readme's `gh attestation verify` command checks that the deploy workflow signed the checksums for the version's tag, so an attestation from another workflow or branch doesn't pass.
- The host refuses a release with a FIFO or another file that isn't a plain file. It also removes a release that fails its checks, so a broken upload doesn't push out one of the 3 releases I keep.
- A folder like `/assets/` shows the site's own page with the site's security headers when the host refuses to list it, instead of the host's bare 403 page.
- The host copies an upload into its release folder before it checks the files, so an upload that's still running can't sneak files into a release after the checks.

## [1.2.1] - 2026-11-22

### Fixed

- The Symbols view shows its loading strip while a document loads, so a slow first click on a native function doesn't look like nothing happened. Go to Definition and the views you open to the side show it too.
- The first C document of a native file opens sooner, because the native engine starts loading the processor's files for Ghidra right after the file opens.
- The view for native machine code is called Assembly now, like the language it shows, so its menu item reads Show Assembly to the Side.

## [1.2.0] - 2026-11-22

### Changed

- The .NET engine keeps strings of up to 1,000 characters whole and cuts longer ones like the other engines do.
- When an engine fails to load, the error starts with the engine, like "The native engine couldn't load …". The .NET engine tries its runtime again after a failed load.
- The About tab's Supported files table lists every extension that an engine opens, like `.winmd`.

### Fixed

- The Disassembly view opens long functions about 3 times faster and shows up to 256 KB of a function, twice as much as before.

## [1.1.0] - 2026-11-22

### Added

- Java classes get a Bytecode view. It shows each method's instructions below Java-like declarations of the class and its members, with the instructions and keywords in color.
- Native functions and classes get a Disassembly view with each instruction after its address and the mnemonics and registers in color. A call has the name of the function it calls. A jump inside the function has a label that takes you to the line it jumps to.

## [1.0.4] - 2026-11-21

### Fixed

- The About tab lists Ctrl+P, then # for the symbol search, because browsers open a new tab on Ctrl+T.
- The About, Support and Privacy tabs scroll with a swipe on touch screens.
- Keywords, strings and numbers get their colors sooner, because the site loads an engine's grammars while the engine opens the first file.

## [1.0.3] - 2026-11-21

### Added

- The About tab shows the site's version and commit, with links to the release and the commit on GitHub.
- Each deploy signs the hash of every site file through GitHub's artifact attestations and serves the hashes as `checksums.txt`, which the release also has.
- `release/verify-live.ts` checks the live site's files against `checksums.txt`.
- The Support tab points to Wise and Revolut for transfers from outside the EU.

## [1.0.2] - 2026-11-21

### Fixed

- The site's description in link previews leaves out who made the site.

## [1.0.1] - 2026-11-21

### Changed

- The privacy notice is a Privacy tab now, opened from a shield in the title bar, instead of a page of its own.
- The About tab explains how to load the files that an open file needs, like a PDB file or a referenced assembly.

### Fixed

- A missing file gets the site's own page with the site's headers, not the host's page without them.
- Files with a fingerprint in their name get the Content Security Policy and the referrer policy too.
- The site shows its own logo as its icon, so browsers don't keep showing the host's icon.

## [1.0.0] - 2026-11-21

### Added

- An engine contract that every engine sits behind, so the site doesn't need code for each engine. It has the calls of an engine, its manifest, the layout of the rows and documents it sends and a queue that runs its calls in a worker with time and memory limits.
- A fake engine that reads tiny text files for the site's tests, with the conformance checks that every engine has to pass.
- A workbench page in the style of VS Code that opens files with the engines. Its Symbols view lists each file's symbols in a tree. A click on a row opens the symbol's document. Hover, Go to Definition, Outline, Find References and the symbol and string search work across the open files. An About tab shows how to use the site, its file formats and its keyboard shortcuts. Ctrl+K Ctrl+S opens the Keyboard Shortcuts editor to change them. Changed settings and keyboard shortcuts stay in the browser after a reload. A heart in the title bar opens a Support tab with the bank details that pay for the site's server.
- A Java engine that opens class files and archives with Vineflower and shows their classes as Java.
- A .NET engine that opens assemblies with ILSpy's decompiler and shows their types as C# and IL.
- A native engine that opens ELF, PE and Mach-O programs and libraries with Rizin and Ghidra's decompiler and shows their functions and classes as C. It also reads a PE file's PDB file for names and types and finds the classes of stripped files through their RTTI.
- A privacy notice about what stays in your browser and what the server keeps.

[Unreleased]: https://github.com/ero-qt/decomp.loter.dev/compare/1.10.0...HEAD
[1.10.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.9.0...1.10.0
[1.9.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.8.3...1.9.0
[1.8.3]: https://github.com/ero-qt/decomp.loter.dev/compare/1.8.2...1.8.3
[1.8.2]: https://github.com/ero-qt/decomp.loter.dev/compare/1.8.1...1.8.2
[1.8.1]: https://github.com/ero-qt/decomp.loter.dev/compare/1.8.0...1.8.1
[1.8.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.7.0...1.8.0
[1.7.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.6.0...1.7.0
[1.6.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.5.0...1.6.0
[1.5.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.4.3...1.5.0
[1.4.3]: https://github.com/ero-qt/decomp.loter.dev/compare/1.4.2...1.4.3
[1.4.2]: https://github.com/ero-qt/decomp.loter.dev/compare/1.4.1...1.4.2
[1.4.1]: https://github.com/ero-qt/decomp.loter.dev/compare/1.4.0...1.4.1
[1.4.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.3.0...1.4.0
[1.3.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.2.2...1.3.0
[1.2.2]: https://github.com/ero-qt/decomp.loter.dev/compare/1.2.1...1.2.2
[1.2.1]: https://github.com/ero-qt/decomp.loter.dev/compare/1.2.0...1.2.1
[1.2.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.1.0...1.2.0
[1.1.0]: https://github.com/ero-qt/decomp.loter.dev/compare/1.0.4...1.1.0
[1.0.4]: https://github.com/ero-qt/decomp.loter.dev/compare/1.0.3...1.0.4
[1.0.3]: https://github.com/ero-qt/decomp.loter.dev/compare/1.0.2...1.0.3
[1.0.2]: https://github.com/ero-qt/decomp.loter.dev/compare/1.0.1...1.0.2
[1.0.1]: https://github.com/ero-qt/decomp.loter.dev/compare/1.0.0...1.0.1
[1.0.0]: https://github.com/ero-qt/decomp.loter.dev/releases/tag/1.0.0
