using System;
using System.IO;
using System.Linq;
using UndertaleModLib;
using UndertaleModLib.Compiler;
using UndertaleModLib.Models;

namespace GameBuilder;

/// <summary>
///     Builds the fixture's games into the folder of the second argument from the GML files in the folder of the first.
/// </summary>
internal static class Program
{
    private static void Main(string[] args)
    {
        string sources = args[0];
        string output = args[1];

        Write(BuildStudio1(sources), Path.Join(output, "studio1.win"));
        Write(BuildStudio2(sources), Path.Join(output, "studio2.win"));
        Write(BuildNative(), Path.Join(output, "native.win"));
    }

    // builds a game like GameMaker: Studio 1.4.9999, which writes its version as 1.0.0.9999
    private static UndertaleData BuildStudio1(string sources)
    {
        UndertaleData data = CreateGame("Studio 1 fixture");
        data.GeneralInfo.Version = new(major: 1, build: 9999);
        data.GeneralInfo.BytecodeVersion = 16;

        ImportCode(data, Path.Join(sources, "shared"), Path.Join(sources, "studio1"));

        return data;
    }

    // builds a game like GameMaker Studio 2.3
    private static UndertaleData BuildStudio2(string sources)
    {
        UndertaleData data = CreateGame("Studio 2 fixture");
        MakeStudio2(data);

        // adds the function that a compiled `function` declaration calls, because the compiler only adds the functions
        // that the GML calls
        data.Functions.EnsureDefined("method", data.Strings);

        ImportCode(data, Path.Join(sources, "shared"), Path.Join(sources, "studio2"));

        return data;
    }

    // builds a game without the chunks of the bytecode, like YoYo Compiler, which compiles GML to native code
    private static UndertaleData BuildNative()
    {
        UndertaleData data = CreateGame("Native fixture");
        MakeStudio2(data);

        foreach (string name in (string[])["CODE", "VARI", "FUNC"])
        {
            data.FORM.Chunks.Remove(name);
        }

        return data;
    }

    private static UndertaleData CreateGame(string displayName)
    {
        UndertaleData data = UndertaleData.CreateNew();
        data.GeneralInfo.DisplayName = data.Strings.MakeString(displayName);

        // replaces the random ID and the time of the build because each build then writes the same bytes
        data.GeneralInfo.GameID = 1;
        data.GeneralInfo.Timestamp = 1;

        data.EmbeddedAudio.Add(new() { Data = [1, 2, 3, 4] });

        return data;
    }

    // adds the empty chunks SEQN and ACRV before the textures and the audio, because UndertaleModLib takes the version
    // from the chunks of a game. GameMaker writes the version 2.0 into every game since 2.3.
    private static void MakeStudio2(UndertaleData data)
    {
        data.SetGMS2Version(2, 3);
        data.GeneralInfo.BytecodeVersion = 17;

        foreach (UndertaleChunk chunk in (UndertaleChunk[])[new UndertaleChunkSEQN { List = [] }, new UndertaleChunkACRV { List = [] }])
        {
            data.FORM.Chunks.Add(chunk.Name, chunk);
            data.FORM.ChunksTypeDict.Add(chunk.GetType(), chunk);
        }

        data.FORM.Chunks = new(data.FORM.Chunks.OrderBy(chunk => chunk.Key is "TXTR" or "AUDO"));
    }

    // compiles each GML file into the code entry with the same name, like `gml_Object_obj_player_Create_0`
    private static void ImportCode(UndertaleData data, params string[] folders)
    {
        CodeImportGroup group = new(data);

        foreach (string path in folders.SelectMany(Directory.GetFiles).Order(StringComparer.Ordinal))
        {
            group.QueueReplace(Path.GetFileNameWithoutExtension(path), File.ReadAllText(path));
        }

        group.Import();
        data.Rooms[0].CreationCodeId = data.Code.ByName("gml_Room_room0_Create");
    }

    private static void Write(UndertaleData data, string path)
    {
        using FileStream stream = File.Create(path);
        UndertaleIO.Write(stream, data);
    }
}
