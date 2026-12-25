using System.IO;
using System.Reflection;
using UndertaleModLib.Decompiler;

namespace Decomp.GameMaker;

/// <summary>
///     Provides UndertaleModLib's GameSpecificData files with the names of GameMaker's constants, like <c>vk_left</c>,
///     and the functions whose arguments use them.
/// </summary>
internal static class GameSpecificFiles
{
    /// <summary>
    ///     Writes the files from the assembly's resources to the in-memory file system, because UndertaleModLib
    ///     reads them from a folder.
    /// </summary>
    public static void Write()
    {
        Assembly assembly = typeof(GameSpecificFiles).Assembly;

        foreach (string name in assembly.GetManifestResourceNames())
        {
            string path = Path.Join(GameSpecificResolver.BaseDirectory, name);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);

            using Stream resource = assembly.GetManifestResourceStream(name)!;
            using FileStream file = File.Create(path);
            resource.CopyTo(file);
        }
    }
}
