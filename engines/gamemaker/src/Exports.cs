using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;

namespace Decomp.GameMaker;

/// <summary>
///     Exports the methods that the engine's worker calls. Each method returns its reply as JSON, like
///     <c>{ "value": true, "error": null }</c>.
/// </summary>
[SupportedOSPlatform("browser")]
public static partial class Exports
{
    private static readonly Session _session = new();

    /// <summary>
    ///     Closes every open game, because a new set of handlers in the same runtime starts empty.
    /// </summary>
    [JSExport]
    public static void Reset()
    {
        _session.Reset();
    }

    /// <summary>
    ///     Changes the GML of the calls after this one by the values of the settings in the engine's manifest.
    /// </summary>
    [JSExport]
    public static void Configure(bool braceOnSameLine, bool removeSingleLineBraces, bool enumDeclarations, bool warnings)
    {
        _session.Configure(braceOnSameLine, removeSingleLineBraces, enumDeclarations, warnings);
    }

    [JSExport]
    public static string Open(int fileId, string name, byte[] bytes)
    {
        return ReplyJson.Write(() => _session.Open(fileId, name, bytes));
    }

    [JSExport]
    public static string Close(int fileId)
    {
        return ReplyJson.Write(() => _session.Close(fileId));
    }

    [JSExport]
    public static string List(int fileId)
    {
        return ReplyJson.Write(() => _session.List(fileId), ReplyJson.Default.ReplyListingReply);
    }

    [JSExport]
    public static string Read(int fileId, int index)
    {
        return ReplyJson.Write(() => _session.Read(fileId, index), ReplyJson.Default.ReplyString);
    }

    [JSExport]
    public static string FindUsers(int fileId, int index)
    {
        return ReplyJson.Write(() => _session.FindUsers(fileId, index), ReplyJson.Default.ReplyListCodeUser);
    }

    [JSExport]
    public static string FindGlobalUsers(int fileId, string name)
    {
        return ReplyJson.Write(() => _session.FindGlobalUsers(fileId, name), ReplyJson.Default.ReplyListCodeUser);
    }

    [JSExport]
    public static string FindAssetUsers(int fileId, string name)
    {
        return ReplyJson.Write(() => _session.FindAssetUsers(fileId, name), ReplyJson.Default.ReplyListCodeUser);
    }

    [JSExport]
    public static string ListStrings(int fileId)
    {
        return ReplyJson.Write(() => _session.ListStrings(fileId), ReplyJson.Default.ReplyListCodeStrings);
    }
}
