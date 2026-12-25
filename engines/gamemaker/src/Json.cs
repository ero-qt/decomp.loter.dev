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
///     A game's general info, its code entries and the warnings that UndertaleModLib reported while it read the game.
///     <c>IsNative</c> is set for a game that YoYo Compiler compiled to native code, which leaves out the code entries.
/// </summary>
internal sealed record ListingReply(
    string? DisplayName,
    string Version,
    int BytecodeVersion,
    bool IsNative,
    List<CodeEntry> Entries,
    List<string> Warnings);

/// <summary>
///     A code entry with the index that <see cref="Exports.Read"/> takes. A function that a script declares is an entry
///     with the script's entry as its parent, whose GML includes the function.
/// </summary>
internal sealed record CodeEntry(
    int Index,
    string? Name,
    int? Parent,
    bool CanDecompile);

/// <summary>
///     Writes the replies with serializers that the build generates, because the trimmer then keeps them.
/// </summary>
[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(Reply<bool>))]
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
