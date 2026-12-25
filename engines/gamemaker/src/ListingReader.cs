using System;
using System.Collections.Generic;
using System.Linq;
using UndertaleModLib;
using UndertaleModLib.Decompiler;
using UndertaleModLib.Models;

namespace Decomp.GameMaker;

/// <summary>
///     Lists a game's code entries with the objects, rooms, scripts and timelines that run them, the global variables
///     that they set and the game's other resources. The library reads a list as <see langword="null"/> when the game
///     doesn't have the list's chunk, and an item as <see langword="null"/> when the list has an empty place.
/// </summary>
internal sealed class ListingReader
{
    private readonly UndertaleData _data;
    private readonly GlobalDecompileContext? _context;
    private readonly Dictionary<UndertaleCode, int> _indexes = [];

    /// <exception cref="ArgumentException">
    ///     The game's list has the same code entry twice, which only a broken game has.
    /// </exception>
    public ListingReader(UndertaleData data, GlobalDecompileContext? context)
    {
        _data = data;
        _context = context;

        foreach ((int index, UndertaleCode? code) in (data.Code ?? []).Index())
        {
            if (code is not null)
            {
                _indexes.Add(code, index);
            }
        }
    }

    public ListingReply Read()
    {
        UndertaleGeneralInfo info = _data.GeneralInfo;

        return new(
            info.DisplayName?.Content,
            $"{info.Major}.{info.Minor}.{info.Release}.{info.Build}",
            info.BytecodeVersion,
            _data.IsYYC(),
            [.. (_data.Code ?? []).Select(ReadEntry)],
            [.. (_data.GameObjects ?? []).Select(ReadObject)],
            [.. SkipEmpty(_data.Rooms).Select(ReadRoom)],
            [.. ReadScripts()],
            [.. SkipEmpty(_data.GlobalInitScripts).Select(script => FindIndex(script.Code)).OfType<int>()],
            [.. SkipEmpty(_data.Timelines).Select(ReadTimeline)],
            new GlobalReader(_data, _context, _indexes).Read(),
            ReadResources());
    }

    private static IEnumerable<TItem> SkipEmpty<TItem>(IEnumerable<TItem?>? items)
        where TItem : class
    {
        return (items ?? []).OfType<TItem>();
    }

    private int? FindIndex(UndertaleCode? code)
    {
        return code is null ? null : _indexes[code];
    }

    // writes an empty place as an entry without a name because each entry's place in the list is its index
    private CodeEntry ReadEntry(UndertaleCode? code)
    {
        string? name = code?.Name?.Content;
        int? parent = FindIndex(code?.ParentEntry);

        return new(name, parent, CanDecompile: name is not null && parent is null);
    }

    // writes an empty place as an object without a name because a collision points to the other object's place
    private ObjectItem ReadObject(UndertaleGameObject? gameObject)
    {
        // the game has a list of events for each type, whose place in the outer list is the type
        IEnumerable<ObjectEvent> events =
            from type in (gameObject?.Events ?? []).Index()
            from typeEvent in SkipEmpty(type.Item)
            from action in SkipEmpty(typeEvent.Actions)
            where action.CodeId is not null
            select new ObjectEvent(type.Index, typeEvent.EventSubtype, _indexes[action.CodeId]);

        return new(gameObject?.Name?.Content, [.. events]);
    }

    private RoomItem ReadRoom(UndertaleRoom room)
    {
        IEnumerable<RoomInstance> instances =
            from instance in SkipEmpty(room.GameObjects)
            where instance.CreationCode is not null || instance.PreCreateCode is not null
            select new RoomInstance(
                instance.InstanceID,
                instance.ObjectDefinition?.Name?.Content,
                FindIndex(instance.CreationCode),
                FindIndex(instance.PreCreateCode));

        return new(room.Name?.Content, FindIndex(room.CreationCodeId), [.. instances]);
    }

    private IEnumerable<ScriptItem> ReadScripts()
    {
        return from script in SkipEmpty(_data.Scripts)
               where script.Code is not null
               select new ScriptItem(script.Name?.Content, _indexes[script.Code]);
    }

    private TimelineItem ReadTimeline(UndertaleTimeline timeline)
    {
        IEnumerable<TimelineMoment> moments =
            from moment in SkipEmpty(timeline.Moments)
            from action in SkipEmpty(moment.Event)
            where action.CodeId is not null
            select new TimelineMoment(moment.Step, _indexes[action.CodeId]);

        return new(timeline.Name?.Content, [.. moments]);
    }

    private ResourceLists ReadResources()
    {
        return new(
            [.. SkipEmpty(_data.Sprites).Select(ReadSprite)],
            ReadNames(_data.Backgrounds),
            [.. SkipEmpty(_data.Sounds).Select(ReadSound)],
            [.. SkipEmpty(_data.Fonts).Select(ReadFont)],
            ReadNames(_data.Paths),
            ReadNames(_data.Shaders),
            ReadNames(_data.Sequences),
            ReadNames(_data.AnimationCurves),
            ReadNames(_data.ParticleSystems),
            ReadNames(_data.Extensions));
    }

    private static List<string?> ReadNames(IEnumerable<UndertaleNamedResource?>? resources)
    {
        return [.. SkipEmpty(resources).Select(resource => resource.Name?.Content)];
    }

    private static SpriteItem ReadSprite(UndertaleSprite sprite)
    {
        // only counts the images of a normal sprite because the others don't have an image for each frame
        int? frames = sprite.SSpriteType is UndertaleSprite.SpriteType.Normal ? sprite.Textures.Count : null;

        return new(sprite.Name?.Content, sprite.Width, sprite.Height, frames);
    }

    private static SoundItem ReadSound(UndertaleSound sound)
    {
        return new(sound.Name?.Content, sound.Type?.Content, sound.File?.Content);
    }

    private static FontItem ReadFont(UndertaleFont font)
    {
        // leaves out the size of a broken font because JSON can't write NaN and infinity
        float? size = float.IsFinite(font.EmSize) ? font.EmSize : null;

        return new(font.Name?.Content, font.DisplayName?.Content, size);
    }
}
