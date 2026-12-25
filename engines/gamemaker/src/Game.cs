using System;
using System.Collections.Generic;
using System.IO;
using Underanalyzer.Decompiler;
using UndertaleModLib;
using UndertaleModLib.Decompiler;
using UndertaleModLib.Models;

namespace Decomp.GameMaker;

/// <summary>
///     Represents an open game, which UndertaleModLib read from a file like <c>data.win</c>.
/// </summary>
internal sealed class Game
{
    private readonly string _name;
    private readonly UndertaleData _data;
    private readonly List<string> _warnings;
    private readonly List<CodeEntry> _entries;

    // the names that the decompiler looks up in the whole game, or null for a game without bytecode
    private readonly GlobalDecompileContext? _context;

    private Game(string name, UndertaleData data, List<string> warnings)
    {
        _name = name;
        _data = data;
        _warnings = warnings;
        _entries = ListEntries();
        _context = data.IsYYC() ? null : new(data);
    }

    /// <exception cref="BadImageFormatException">
    ///     The bytes aren't a game that the engine reads, or the game doesn't fit in the engine's memory.
    /// </exception>
    public static Game Read(string name, byte[] bytes)
    {
        List<string> warnings = [];
        Game game;

        // wraps the library's exception because it throws many types for a file that isn't a game
        try
        {
            UndertaleData data = UndertaleIO.Read(new MemoryStream(bytes), (warning, _) => warnings.Add(warning));
            game = new(name, data, warnings);
        }
        catch (Exception exception)
        {
            // looks at the innermost exception because the library wraps the exceptions of the objects that it reads
            string reason = exception.GetBaseException() is OutOfMemoryException
                ? "doesn't fit in the engine's memory."
                : "isn't a readable GameMaker game.";

            throw new BadImageFormatException($"{name} {reason}", exception);
        }

        // throws here because the library keeps the bytecode of an unsupported version as bytes, which don't decompile
        if (game._data.UnsupportedBytecodeVersion)
        {
            byte version = game._data.GeneralInfo.BytecodeVersion;

            throw new BadImageFormatException($"{name} has the bytecode version {version}, which the engine can't read.");
        }

        return game;
    }

    public ListingReply List()
    {
        UndertaleGeneralInfo info = _data.GeneralInfo;

        return new(
            info.DisplayName?.Content,
            $"{info.Major}.{info.Minor}.{info.Release}.{info.Build}",
            info.BytecodeVersion,
            _data.IsYYC(),
            _entries,
            _warnings);
    }

    /// <summary>
    ///     Writes the GML of a code entry with the functions that it declares.
    /// </summary>
    /// <exception cref="ArgumentException">
    ///     The game doesn't have a code entry with the index, or another code entry declares it as a function.
    /// </exception>
    /// <exception cref="BadImageFormatException">The code entry has bytecode that the engine can't read.</exception>
    public string Decompile(int index)
    {
        if (_context is null || index < 0 || index >= _data.Code.Count || _data.Code[index] is not { } code)
        {
            throw new ArgumentException($"{_name} doesn't have a code entry with the index {index}.");
        }

        string codeName = code.Name?.Content ?? "a code entry without a name";

        if (code.ParentEntry is { } parent)
        {
            throw new ArgumentException($"{codeName} is part of the code entry {parent.Name?.Content ?? "without a name"}.");
        }

        // wraps the decompiler's exception because it throws many types for bytecode that it can't read
        try
        {
            return new DecompileContext(_context, code, new DecompileSettings()).DecompileToString();
        }
        catch (Exception exception)
        {
            throw new BadImageFormatException($"The engine can't write the GML of {codeName}.", exception);
        }
    }

    private List<CodeEntry> ListEntries()
    {
        List<CodeEntry> entries = [];

        if (_data.Code is null)
        {
            return entries;
        }

        // throws for a list with the same code entry twice, which only a broken game has
        Dictionary<UndertaleCode, int> indexes = [];

        for (int index = 0; index < _data.Code.Count; index++)
        {
            // skips an empty place, which the library reads for a null pointer in the game's list
            if (_data.Code[index] is { } code)
            {
                indexes.Add(code, index);
            }
        }

        for (int index = 0; index < _data.Code.Count; index++)
        {
            if (_data.Code[index] is { } code)
            {
                int? parent = code.ParentEntry is null ? null : indexes[code.ParentEntry];
                entries.Add(new(index, code.Name?.Content, parent, CanDecompile: parent is null));
            }
        }

        return entries;
    }
}
