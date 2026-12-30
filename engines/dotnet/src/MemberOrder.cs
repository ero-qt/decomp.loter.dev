using ICSharpCode.Decompiler.CSharp;
using ICSharpCode.Decompiler.CSharp.Syntax;
using ICSharpCode.Decompiler.TypeSystem;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices.JavaScript;

namespace Decomp.Dotnet;

/// <summary>
///     Sorts the members of the types in a syntax tree like <c>compareRows</c> in <c>contract/rows.ts</c> sorts their
///     rows in the default order, with the nested types first, then fields, constructors, properties, events and
///     methods, each by row name.
/// </summary>
internal static partial class MemberOrder
{
    public static void Sort(SyntaxTree syntaxTree, ISymbolTargets targets)
    {
        // lists the types first because sorting moves the types nested in them
        List<AstNode> types = syntaxTree
            .DescendantNodes(node => node is SyntaxTree or NamespaceDeclaration or TypeDeclaration)
            .Where(node => node is TypeDeclaration { ClassType: not ClassType.Enum } or ExtensionDeclaration)
            .ToList();

        foreach (AstNode type in types)
        {
            AstNodeCollection<EntityDeclaration> members = type is ExtensionDeclaration extension
                ? extension.Members
                : ((TypeDeclaration)type).Members;

            members.ReplaceWith(SortMembers(members, targets));
        }
    }

    private static IEnumerable<EntityDeclaration> SortMembers(IEnumerable<EntityDeclaration> members, ISymbolTargets targets)
    {
        List<(EntityDeclaration Member, int Place, string Name)> rows = [];

        foreach (EntityDeclaration member in members)
        {
            (int place, string name) = member.GetSymbol() switch
            {
                ITypeDefinition type => (0, TreeNames.Write(type)),
                // takes the property for its accessors because the decompiler writes a property as 2 methods when C#
                // doesn't have syntax for it
                IMethod { AccessorOwner: { } owner } => (GetPlace(owner), targets.WriteRowName(owner)),
                IMember symbol => (GetPlace(symbol), targets.WriteRowName(symbol)),
                // puts a declaration without a symbol at the place of the declaration before it, because the decompiler
                // adds an explicit implementation right after the method that the implementation calls
                _ => rows.Count > 0 ? (rows[^1].Place, rows[^1].Name) : (0, ""),
            };
            rows.Add((member, place, name));
        }

        return SortNames([.. rows.Select(row => row.Name)])
            .Select(index => rows[index])
            .OrderBy(row => row.Place)
            .Select(row => row.Member);
    }

    private static int GetPlace(IMember member)
    {
        return SymbolClassifier.GetKind(member) switch
        {
            SymbolKind.Field => 1,
            SymbolKind.Constructor => 2,
            SymbolKind.Property or SymbolKind.Indexer => 3,
            SymbolKind.Event => 4,
            _ => 5,
        };
    }

    /// <summary>
    ///     Returns the indexes of the names in the order of <c>nameCollator</c> in <c>contract/rows.ts</c>. Equal names
    ///     keep their order.
    /// </summary>
    [JSImport("sortNames", "names")]
    [return: JSMarshalAs<JSType.Array<JSType.Number>>]
    private static partial int[] SortNames(string[] names);
}
