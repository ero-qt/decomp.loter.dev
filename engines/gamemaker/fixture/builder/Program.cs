using System;
using System.IO;
using System.Linq;
using UndertaleModLib;
using UndertaleModLib.Compiler;
using UndertaleModLib.Models;
using UndertaleModLib.Util;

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
        Write(BuildEarlyStudio2(sources, new(major: 2), textureCount: 2), Path.Join(output, "studio20.win"));
        Write(BuildEarlyStudio2(sources, new(major: 2, minor: 2), textureCount: 1), Path.Join(output, "studio22.win"));
        Write(BuildStudio2(sources), Path.Join(output, "studio2.win"));
        Write(BuildStudio2022(sources), Path.Join(output, "studio2022.win"));
        Write(BuildStudio2023(sources), Path.Join(output, "studio2023.win"));
        Write(BuildStudio2024(sources), Path.Join(output, "studio2024.win"));
        Write(BuildNative(), Path.Join(output, "native.win"));
    }

    // builds a game like GameMaker: Studio 1.4.9999, which writes its version as 1.0.0.9999
    private static UndertaleData BuildStudio1(string sources)
    {
        UndertaleData data = CreateGame("Studio 1 fixture");
        data.GeneralInfo.Version = new(major: 1, build: 9999);
        data.GeneralInfo.BytecodeVersion = 16;

        AddResources(data);
        ImportCode(data, Path.Join(sources, "shared"), Path.Join(sources, "studio1"));
        LinkCode(data);

        return data;
    }

    // builds a game like GameMaker Studio 2.0 to 2.2, whose version only shows in the texture chunk
    private static UndertaleData BuildEarlyStudio2(
        string sources,
        UndertaleGeneralInfo.RuntimeVersion version,
        int textureCount)
    {
        UndertaleData data = CreateGame($"Studio {version.Major}.{version.Minor} fixture");
        data.SetGMS2Version(version);
        data.GeneralInfo.BytecodeVersion = 16;

        ImportCode(data, Path.Join(sources, "shared"), Path.Join(sources, "studio1"));
        LinkCode(data);
        MoveMediaToEnd(data);
        AddMedia(data, textureCount);

        return data;
    }

    // builds a game like GameMaker Studio 2.3
    private static UndertaleData BuildStudio2(string sources)
    {
        UndertaleData data = CreateGame("Studio 2 fixture");
        MakeStudio2(data, new(major: 2, minor: 3));
        DefineCompilerFunctions(data);

        AddResources(data);
        ImportCode(data, Path.Join(sources, "shared"), Path.Join(sources, "studio2"));
        LinkCode(data);
        AddMedia(data, textureCount: 1);

        return data;
    }

    // builds a game like GameMaker 2022.3, whose version only shows in the texture chunk
    private static UndertaleData BuildStudio2022(string sources)
    {
        UndertaleData data = CreateGame("Studio 2022 fixture");
        MakeStudio2(data, new(major: 2022, minor: 3));
        DefineCompilerFunctions(data);

        ImportCode(data, Path.Join(sources, "studio2022"));
        AddMedia(data, textureCount: 2);

        return data;
    }

    // builds a game like GameMaker 2023.4, whose version only shows in the chunk of the particle emitters
    private static UndertaleData BuildStudio2023(string sources)
    {
        UndertaleData data = CreateGame("Studio 2023 fixture");
        MakeStudio2(data, new(major: 2023, minor: 4));
        data.SetLTS(false);
        data.FORM.Chunks.Add("PSEM", new UndertaleChunkPSEM { List = [] });
        data.FORM.Chunks.Add("PSYS", new UndertaleChunkPSYS
        {
            List = [new() { Name = data.Strings.MakeString("ps_smoke") }],
        });
        MoveMediaToEnd(data);

        // adds a Spine sprite, which has the atlas as its only image
        data.Sprites.Add(new()
        {
            Name = data.Strings.MakeString("spr_dragon"),
            Width = 64,
            Height = 64,
            IsSpecialType = true,
            SSpriteType = UndertaleSprite.SpriteType.Spine,
            Textures = [new()],
            SpineVersion = 3,
            SpineCacheVersion = 1,
            SpineJSON = "{}",
            SpineAtlas = "",
            SpineTextures = [new() { PageWidth = 1, PageHeight = 1 }],
        });
        data.AnimationCurves.Add(new() { Name = data.Strings.MakeString("ac_jump"), Channels = [] });
        data.Sequences.Add(new()
        {
            Name = data.Strings.MakeString("seq_intro"),
            BroadcastMessages = [],
            Tracks = [],
            FunctionIDs = [],
            Moments = [],
        });
        data.Functions.EnsureDefined("method", data.Strings);

        ImportCode(data, Path.Join(sources, "studio2023"));
        AddMedia(data, textureCount: 1);

        return data;
    }

    // builds a game like GameMaker 2024.4, whose version only shows in the references to functions that its code pushes
    private static UndertaleData BuildStudio2024(string sources)
    {
        UndertaleData data = CreateGame("Studio 2024 fixture");
        MakeStudio2(data, new(major: 2024, minor: 4));
        data.SetLTS(false);
        data.Functions.EnsureDefined("method", data.Strings);

        // compiles the script first because the compiler only writes a reference to a function whose script the game has
        ImportCode(data, Path.Join(sources, "studio2023"));
        ImportCode(data, Path.Join(sources, "studio2024"));

        return data;
    }

    // builds a game without the chunks of the bytecode, like YoYo Compiler, which compiles GML to native code
    private static UndertaleData BuildNative()
    {
        UndertaleData data = CreateGame("Native fixture");
        MakeStudio2(data, new(major: 2, minor: 3));

        foreach (string name in (string[])["CODE", "VARI", "FUNC"])
        {
            data.FORM.Chunks.Remove(name);
        }

        AddResources(data);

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

    // adds the chunks of a newer game, because UndertaleModLib takes the version from the chunks of a game
    private static void MakeStudio2(UndertaleData data, UndertaleGeneralInfo.RuntimeVersion version)
    {
        data.SetGMS2Version(version);
        data.GeneralInfo.BytecodeVersion = 17;

        UndertaleChunk[] chunks =
        [
            new UndertaleChunkSEQN { List = [] },
            new UndertaleChunkACRV { List = [] },
            new UndertaleChunkTGIN { List = [] },
        ];

        foreach (UndertaleChunk chunk in chunks)
        {
            data.FORM.Chunks.Add(chunk.Name, chunk);
            data.FORM.ChunksTypeDict.Add(chunk.GetType(), chunk);
        }

        MoveMediaToEnd(data);
    }

    // adds the functions that a compiled `function` declaration, a struct and a `try` call, because the compiler only
    // adds the functions that the GML calls
    private static void DefineCompilerFunctions(UndertaleData data)
    {
        string[] names =
        [
            "method",
            "@@NullObject@@",
            "@@NewGMLObject@@",
            "@@SetStatic@@",
            "@@CopyStatic@@",
            "@@try_hook@@",
            "@@try_unhook@@",
            "@@finish_catch@@",
        ];

        foreach (string name in names)
        {
            data.Functions.EnsureDefined(name, data.Strings);
        }
    }

    // moves the strings, the textures and the audio behind the other chunks, because UndertaleModLib checks the
    // pointers to the strings when it writes them
    private static void MoveMediaToEnd(UndertaleData data)
    {
        data.FORM.Chunks = new(data.FORM.Chunks.OrderBy(chunk => chunk.Key switch
        {
            "STRG" => 1,
            "TXTR" or "AUDO" => 2,
            _ => 0,
        }));
    }

    // adds a sprite with textures of 1 pixel, a sound and the group of the textures when the game has groups
    private static void AddMedia(UndertaleData data, int textureCount)
    {
        // the start and the end of a PNG file, because UndertaleModLib doesn't read the pixels between them
        byte[] image = Convert.FromHexString(
            "89504E470D0A1A0A" + "0000000D49484452" + "00000001000000010806000000" + "1F15C489" + "0000000049454E44AE426082");
        UndertaleSprite sprite = new() { Name = data.Strings.MakeString("spr_player"), Width = 1, Height = 1 };
        UndertaleTextureGroupInfo group = new() { Name = data.Strings.MakeString("Default") };

        for (int index = 0; index < textureCount; index++)
        {
            UndertaleEmbeddedTexture texture = new() { TextureData = new() { Image = GMImage.FromPng(image) } };
            UndertaleTexturePageItem item = new() { SourceWidth = 1, SourceHeight = 1, TexturePage = texture };

            sprite.Textures.Add(new() { Texture = item });
            group.TexturePages.Add(new(texture));
            data.EmbeddedTextures.Add(texture);
            data.TexturePageItems.Add(item);
        }

        data.Sprites.Add(sprite);
        data.TextureGroupInfo?.Add(group);
        data.Sounds.Add(new()
        {
            Name = data.Strings.MakeString("snd_hit"),
            Type = data.Strings.MakeString(".wav"),
            File = data.Strings.MakeString("snd_hit.wav"),
            AudioFile = data.EmbeddedAudio[0],
        });
    }

    // adds a resource of each type that every version of GameMaker has, except a sound. Runs before the import of the
    // code because the compiler only finds a resource by its name when the game already has it
    private static void AddResources(UndertaleData data)
    {
        data.Sprites.Add(new()
        {
            Name = data.Strings.MakeString("spr_enemy"),
            Width = 32,
            Height = 48,
            Textures = [new(), new()],
        });
        data.Backgrounds.Add(new() { Name = data.Strings.MakeString("bg_ground"), GMS2TileCount = 0 });

        // adds a glyph because UndertaleModLib takes a font without glyphs for a font of GameMaker 2022.2
        data.Fonts.Add(new()
        {
            Name = data.Strings.MakeString("fnt_menu"),
            DisplayName = data.Strings.MakeString("Arial"),
            EmSize = 12,
            Glyphs = [new() { Character = 'A' }],
        });
        data.Paths.Add(new() { Name = data.Strings.MakeString("pth_patrol") });
        data.Shaders.Add(new() { Name = data.Strings.MakeString("shd_flash") });

        data.Extensions.Add(new()
        {
            FolderName = data.Strings.MakeString(""),
            Name = data.Strings.MakeString("ext_gamepad"),
            ClassName = data.Strings.MakeString(""),
        });
        data.FORM.EXTN.productIdData.Add(new byte[16]);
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
    }

    // links the room, the room's instance of the player and the timeline to their code entries, because the import only
    // links the code entries of objects and scripts
    private static void LinkCode(UndertaleData data)
    {
        UndertaleRoom room = data.Rooms[0];
        room.CreationCodeId = data.Code.ByName("gml_Room_room0_Create");
        room.GameObjects.Add(new()
        {
            InstanceID = 100000,
            ObjectDefinition = data.GameObjects.ByName("obj_player"),
            CreationCode = data.Code.ByName("gml_RoomCC_room0_0_Create"),
            PreCreateCode = data.Code.ByName("gml_RoomCC_room0_0_PreCreate"),
        });

        UndertaleGameObject.EventAction action = new() { CodeId = data.Code.ByName("gml_Timeline_tl_intro_30") };
        data.Timelines.Add(new() { Name = data.Strings.MakeString("tl_intro"), Moments = [new(30, [action])] });
    }

    private static void Write(UndertaleData data, string path)
    {
        using FileStream stream = File.Create(path);
        UndertaleIO.Write(stream, data);
    }
}
