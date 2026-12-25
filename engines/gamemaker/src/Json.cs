using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;

namespace Decomp.GameMaker;

/// <summary>
///     The reply of an export as the worker reads it: the value, or the error text that the page shows.
/// </summary>
internal sealed record Reply<TValue>(
    TValue? Value,
    string? Error);

/// <summary>
///     A game's general info, its code entries, the parts of the game that run them and the other resources. The parts
///     point to a code entry with its index in <c>Entries</c>, which <see cref="Exports.Read"/> takes. <c>IsNative</c>
///     is set for a game that YoYo Compiler compiled to native code, which leaves out the code entries.
///     <c>GlobalScripts</c> are the scripts that run when the game starts, because they declare functions.
/// </summary>
internal sealed record ListingReply(
    string? DisplayName,
    string Version,
    int BytecodeVersion,
    bool IsNative,
    List<CodeEntry> Entries,
    List<ObjectItem> Objects,
    List<RoomItem> Rooms,
    List<ScriptItem> Scripts,
    List<int> GlobalScripts,
    List<TimelineItem> Timelines,
    List<GlobalVariable> Variables,
    ResourceLists Resources);

/// <summary>
///     A code entry. A function that a script or an event declares is an entry with the declaring entry as its parent,
///     whose GML includes the function.
/// </summary>
internal sealed record CodeEntry(
    string? Name,
    int? Parent,
    bool CanDecompile);

/// <summary>
///     An object with its events, whose place in the list is the number that a collision event has as its subtype.
/// </summary>
internal sealed record ObjectItem(
    string? Name,
    List<ObjectEvent> Events);

/// <summary>
///     An event with GameMaker's numbers for it, like the type 2 and the subtype 0 for the first alarm.
/// </summary>
internal sealed record ObjectEvent(
    int Type,
    uint Subtype,
    int Code);

/// <summary>
///     A room with its creation code and the instances that have code of their own.
/// </summary>
internal sealed record RoomItem(
    string? Name,
    int? CreationCode,
    List<RoomInstance> Instances);

internal sealed record RoomInstance(
    uint Id,
    string? Object,
    int? CreationCode,
    int? PreCreateCode);

internal sealed record ScriptItem(
    string? Name,
    int Code);

internal sealed record TimelineItem(
    string? Name,
    List<TimelineMoment> Moments);

internal sealed record TimelineMoment(
    uint Step,
    int Code);

/// <summary>
///     A variable of <c>global</c> that the bytecode sets. <c>SetterCount</c> is the number of the code entries that
///     set it, without the functions that other entries declare. <c>Codes</c> has the function or the entry that sets
///     it first and then the entries around its bytecode, like <see cref="CodeStrings.Codes"/>.
/// </summary>
internal sealed record GlobalVariable(
    string Name,
    int SetterCount,
    List<int> Codes);

/// <summary>
///     A game's resources without code. The rows of a type with a list of strings only show the resource's name.
/// </summary>
internal sealed record ResourceLists(
    List<SpriteItem> Sprites,
    List<string?> Backgrounds,
    List<SoundItem> Sounds,
    List<FontItem> Fonts,
    List<string?> Paths,
    List<string?> Shaders,
    List<string?> Sequences,
    List<string?> AnimationCurves,
    List<string?> ParticleSystems,
    List<string?> Extensions);

/// <summary>
///     A sprite with its size in pixels. <c>Frames</c> is <see langword="null"/> for a sprite that isn't made of
///     images.
/// </summary>
internal sealed record SpriteItem(
    string? Name,
    uint Width,
    uint Height,
    int? Frames);

/// <summary>
///     A sound with its type like <c>.ogg</c> and the name of the file that it comes from.
/// </summary>
internal sealed record SoundItem(
    string? Name,
    string? Type,
    string? File);

/// <summary>
///     A font with the name and the size of the typeface that it comes from.
/// </summary>
internal sealed record FontItem(
    string? Name,
    string? FontName,
    float? Size);

/// <summary>
///     A code entry whose bytecode uses a function, a global variable or a resource. <c>NeedsCheck</c> is
///     <see langword="true"/> when only the entry's GML shows whether the entry really uses the symbol, because the
///     entry declares the function, has a number that can be the number of something else or uses a variable of the
///     same name whose instance the instruction doesn't show.
/// </summary>
internal sealed record CodeUser(
    int Code,
    bool NeedsCheck);

/// <summary>
///     The strings that the bytecode of a code entry pushes. <c>Codes</c> has the entry and then the entries around its
///     bytecode, from the innermost to the outermost.
/// </summary>
internal sealed record CodeStrings(
    List<int> Codes,
    List<string> Strings);

/// <summary>
///     Writes the replies with serializers that the build generates, because the trimmer then keeps them.
/// </summary>
[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(Reply<bool>))]
[JsonSerializable(typeof(Reply<List<CodeStrings>>))]
[JsonSerializable(typeof(Reply<List<CodeUser>>))]
[JsonSerializable(typeof(Reply<ListingReply>))]
[JsonSerializable(typeof(Reply<string>))]
internal sealed partial class ReplyJson : JsonSerializerContext
{
    /// <summary>
    ///     Runs a call and writes its value, or the text of an exception that refuses the call. Any other exception is
    ///     a bug, which leaves the call.
    /// </summary>
    public static string Write<TValue>(Func<TValue> call, JsonTypeInfo<Reply<TValue>> typeInfo)
    {
        Reply<TValue> reply;

        try
        {
            reply = new(call(), Error: null);
        }
        catch (Exception exception) when (exception is ArgumentException or BadImageFormatException)
        {
            reply = new(Value: default, exception.Message);
        }

        return JsonSerializer.Serialize(reply, typeInfo);
    }

    /// <summary>
    ///     Runs a call without a value and writes <see langword="true"/>, or the text of an exception that refuses the
    ///     call.
    /// </summary>
    public static string Write(Action call)
    {
        return Write(
            () =>
            {
                call();

                return true;
            },
            Default.ReplyBoolean);
    }
}
