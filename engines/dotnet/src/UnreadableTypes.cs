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

    // the size of the flags and the TypeDef hint, the columns of an ExportedType row before the indexes of the name and
    // the namespace (ECMA-335 II.22.14)
    private const int FlagsAndHintSize = 8;

    /// <summary>
    ///     Finds the types whose name or namespace the metadata reader can't read and empties both in the reader's
    ///     memory, because the decompiler also throws while it writes the C# of another type that uses such a type.
    ///     Empties the unreadable names of type forwarders too, because the decompiler reads the name of every
    ///     forwarder when it looks for a type like <c>System.Int32</c>.
    /// </summary>
    public static unsafe HashSet<TypeDefinitionHandle> FindAndEmptyNames(MetadataReader metadata)
    {
        HashSet<TypeDefinitionHandle> found = [];
        // reads the size from ModuleRef because its only column is an index into the strings (ECMA-335 II.22.31)
        int stringIndexSize = metadata.GetTableRowSize(TableIndex.ModuleRef);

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
                EmptyNames(TableIndex.TypeDef, handle, FlagsSize);
                found.Add(handle);
            }
        }

        foreach (ExportedTypeHandle handle in metadata.ExportedTypes)
        {
            ExportedType type = metadata.GetExportedType(handle);

            try
            {
                metadata.GetString(type.Name);
                metadata.GetString(type.Namespace);
            }
            catch (BadImageFormatException)
            {
                EmptyNames(TableIndex.ExportedType, handle, FlagsAndHintSize);
            }
        }

        return found;

        void EmptyNames(TableIndex table, EntityHandle handle, int namesOffset)
        {
            byte* rows = metadata.MetadataPointer + metadata.GetTableMetadataOffset(table);
            byte* row = rows + (MetadataTokens.GetRowNumber(handle) - 1) * metadata.GetTableRowSize(table);
            new Span<byte>(row + namesOffset, 2 * stringIndexSize).Clear();
        }
    }
}
