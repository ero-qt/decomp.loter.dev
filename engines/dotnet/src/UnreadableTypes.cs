using System;
using System.Collections.Generic;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;

namespace Decomp.Dotnet;

/// <summary>
///     Finds the types of a file whose names the engine can't read.
/// </summary>
internal static class UnreadableTypes
{
    // the size of the flags, the first column of a TypeDef row, before the indexes of the name and the namespace
    // (ECMA-335 II.22.37)
    private const int FlagsSize = 4;

    /// <summary>
    ///     Finds the types whose name or namespace the metadata reader can't read and empties both in the reader's
    ///     memory, because the decompiler also throws while it writes the C# of another type that uses such a type.
    /// </summary>
    public static unsafe HashSet<TypeDefinitionHandle> FindAndEmptyNames(MetadataReader metadata)
    {
        HashSet<TypeDefinitionHandle> found = [];
        int rowSize = metadata.GetTableRowSize(TableIndex.TypeDef);
        // reads the size from ModuleRef because its only column is an index into the strings (ECMA-335 II.22.31)
        int stringIndexSize = metadata.GetTableRowSize(TableIndex.ModuleRef);
        byte* rows = metadata.MetadataPointer + metadata.GetTableMetadataOffset(TableIndex.TypeDef);

        foreach (TypeDefinitionHandle handle in metadata.TypeDefinitions)
        {
            TypeDefinition type = metadata.GetTypeDefinition(handle);

            try
            {
                metadata.GetString(type.Name);
                metadata.GetString(type.Namespace);
            }
            catch (BadImageFormatException)
            {
                byte* row = rows + (MetadataTokens.GetRowNumber(handle) - 1) * rowSize;
                new Span<byte>(row + FlagsSize, 2 * stringIndexSize).Clear();
                found.Add(handle);
            }
        }

        return found;
    }
}
