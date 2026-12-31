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

    // the names that the decompiler looks up in the whole game, or null for a game without bytecode
    private readonly GlobalDecompileContext? _context;

    private Game(string name, UndertaleData data)
    {
        _name = name;
        _data = data;
        _context = data.IsYYC() ? null : new(data);
        Listing = new ListingReader(data, _context).Read();
    }

    public ListingReply Listing { get; }

    /// <exception cref="BadImageFormatException">
    ///     The bytes aren't a game that the engine reads, or the game doesn't fit in the engine's memory.
    /// </exception>
    public static Game Read(string name, byte[] bytes)
    {
        Game game;

        // wraps the library's exception because it throws many types for a file that isn't a game
        try
        {
            // ignores the library's warnings because they are about writing the same file again
            game = new(name, UndertaleIO.Read(new MemoryStream(bytes), warningHandler: (_, _) => { }));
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

    /// <summary>
    ///     Writes the GML of a code entry with the functions that it declares.
    /// </summary>
    /// <exception cref="ArgumentException">
    ///     The game doesn't have a code entry with the index, the code entry doesn't have a name, or another code entry
    ///     declares it as a function.
    /// </exception>
    /// <exception cref="BadImageFormatException">The code entry has bytecode that the engine can't read.</exception>
    public string Decompile(int index, DecompileSettings settings)
    {
        UndertaleCode code = FindCode(index);

        if (code.Name?.Content is not { } codeName)
        {
            throw new ArgumentException($"{_name} has a code entry without a name at the index {index}.");
        }

        if (code.ParentEntry is { } parent)
        {
            throw new ArgumentException($"{codeName} is part of the code entry {parent.Name?.Content ?? "without a name"}.");
        }

        // wraps the decompiler's exception because it throws many types for bytecode that it can't read
        try
        {
            string gml = new DecompileContext(_context!, code, settings).DecompileToString();

            // writes the compiler's function as `global` because the decompiler only does that outside of array elements
            return gml.Replace("@@Global@@().", "global.", StringComparison.Ordinal);
        }
        catch (Exception exception)
        {
            throw new BadImageFormatException($"The engine can't write the GML of {codeName}.", exception);
        }
    }

    /// <summary>
    ///     Finds the code entries whose bytecode uses the function of a code entry.
    /// </summary>
    /// <exception cref="ArgumentException">The game doesn't have a code entry with the index.</exception>
    public List<CodeUser> FindUsers(int index)
    {
        return new BytecodeReader(_data, _context).FindUsers(FindCode(index));
    }

    /// <summary>
    ///     Finds the code entries whose bytecode uses a global variable.
    /// </summary>
    public List<CodeUser> FindGlobalUsers(string name)
    {
        return new BytecodeReader(_data, _context).FindGlobalUsers(name);
    }

    /// <summary>
    ///     Finds the code entries whose bytecode can use a resource, an object, a room or a timeline.
    /// </summary>
    public List<CodeUser> FindAssetUsers(string name)
    {
        return new BytecodeReader(_data, _context).FindAssetUsers(name);
    }

    /// <summary>
    ///     Lists the strings that the bytecode of each code entry pushes.
    /// </summary>
    public List<CodeStrings> ListStrings()
    {
        return new BytecodeReader(_data, _context).ListStrings();
    }

    private UndertaleCode FindCode(int index)
    {
        if (_context is null || index < 0 || index >= _data.Code.Count || _data.Code[index] is not { } code)
        {
            throw new ArgumentException($"{_name} doesn't have a code entry with the index {index}.");
        }

        return code;
    }
}
