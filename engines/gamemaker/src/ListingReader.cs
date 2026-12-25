using System;
using System.Collections.Generic;
using System.Linq;
using UndertaleModLib;
using UndertaleModLib.Models;

namespace Decomp.GameMaker;

/// <summary>
///     Lists a game's code entries with the objects, rooms, scripts and timelines that run them. The library reads a
///     list as <see langword="null"/> when the game doesn't have the list's chunk, and an item as
///     <see langword="null"/> when the list has an empty place.
/// </summary>
internal sealed class ListingReader
{
    private readonly UndertaleData _data;
    private readonly Dictionary<UndertaleCode, int> _indexes = [];

    /// <exception cref="ArgumentException">
    ///     The game's list has the same code entry twice, which only a broken game has.
    /// </exception>
    public ListingReader(UndertaleData data)
    {
        _data = data;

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
            [.. SkipEmpty(_data.Timelines).Select(ReadTimeline)]);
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
}
