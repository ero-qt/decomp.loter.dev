using System;
using System.Collections.Generic;
using Underanalyzer.Decompiler;

namespace Decomp.GameMaker;

/// <summary>
///     Keeps the open games between calls, each under the file id that the page picks.
/// </summary>
internal sealed class Session
{
    private readonly Dictionary<int, Game> _games = [];
    private readonly DecompileSettings _settings = new() { IndentString = "\t" };

    public Session()
    {
        GameSpecificFiles.Write();
    }

    /// <summary>
    ///     Changes the settings for the GML of every game.
    /// </summary>
    public void Configure(bool braceOnSameLine, bool removeSingleLineBraces, bool enumDeclarations, bool warnings)
    {
        _settings.OpenBlockBraceOnSameLine = braceOnSameLine;
        _settings.RemoveSingleLineBlockBraces = removeSingleLineBraces;
        _settings.CreateEnumDeclarations = enumDeclarations;
        _settings.PrintWarnings = warnings;
    }

    /// <summary>
    ///     Reads a game and keeps it under the file id.
    /// </summary>
    /// <exception cref="ArgumentException">The session already has a game with the id.</exception>
    /// <exception cref="BadImageFormatException">
    ///     The bytes aren't a game that the engine reads, or the game doesn't fit in the engine's memory.
    /// </exception>
    public void Open(int fileId, string name, byte[] bytes)
    {
        if (_games.ContainsKey(fileId))
        {
            throw new ArgumentException($"The GameMaker engine already has an open file with the id {fileId}.");
        }

        _games.Add(fileId, Game.Read(name, bytes));
    }

    /// <exception cref="ArgumentException">The session doesn't have a game with the id.</exception>
    public void Close(int fileId)
    {
        FindGame(fileId);
        _games.Remove(fileId);
    }

    /// <summary>
    ///     Closes every game.
    /// </summary>
    public void Reset()
    {
        _games.Clear();
    }

    /// <summary>
    ///     Lists a game's general info, its code entries and the parts of the game that run them.
    /// </summary>
    /// <exception cref="ArgumentException">The session doesn't have a game with the id.</exception>
    public ListingReply List(int fileId)
    {
        return FindGame(fileId).Listing;
    }

    /// <summary>
    ///     Writes the GML of a code entry.
    /// </summary>
    /// <exception cref="ArgumentException">
    ///     The session doesn't have a game with the id, or the game doesn't have a code entry with the index that
    ///     decompiles on its own.
    /// </exception>
    /// <exception cref="BadImageFormatException">The code entry has bytecode that the engine can't read.</exception>
    public string Read(int fileId, int index)
    {
        return FindGame(fileId).Decompile(index, _settings);
    }

    /// <summary>
    ///     Finds the code entries whose bytecode uses the function of a code entry.
    /// </summary>
    /// <exception cref="ArgumentException">
    ///     The session doesn't have a game with the id, or the game doesn't have a code entry with the index.
    /// </exception>
    public List<CodeUser> FindUsers(int fileId, int index)
    {
        return FindGame(fileId).FindUsers(index);
    }

    /// <summary>
    ///     Finds the code entries whose bytecode uses a global variable.
    /// </summary>
    /// <exception cref="ArgumentException">The session doesn't have a game with the id.</exception>
    public List<CodeUser> FindGlobalUsers(int fileId, string name)
    {
        return FindGame(fileId).FindGlobalUsers(name);
    }

    /// <summary>
    ///     Finds the code entries whose bytecode can use a resource, an object, a room or a timeline.
    /// </summary>
    /// <exception cref="ArgumentException">The session doesn't have a game with the id.</exception>
    public List<CodeUser> FindAssetUsers(int fileId, string name)
    {
        return FindGame(fileId).FindAssetUsers(name);
    }

    /// <summary>
    ///     Lists the strings that the bytecode of each code entry pushes.
    /// </summary>
    /// <exception cref="ArgumentException">The session doesn't have a game with the id.</exception>
    public List<CodeStrings> ListStrings(int fileId)
    {
        return FindGame(fileId).ListStrings();
    }

    private Game FindGame(int fileId)
    {
        if (!_games.TryGetValue(fileId, out Game? game))
        {
            throw new ArgumentException($"The GameMaker engine doesn't have an open file with the id {fileId}.");
        }

        return game;
    }
}
