using ICSharpCode.Decompiler.CSharp;
using ICSharpCode.Decompiler.CSharp.Syntax;
using ICSharpCode.Decompiler.TypeSystem;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices.JavaScript;

namespace Decomp.Dotnet;

/// <summary>
///     Sorts the members of the types in a syntax tree like <c>compareRows</c> in <c>contract/rows.ts</c> sorts their
///     rows, in the member order of the user's settings.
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
        List<(EntityDeclaration Member, SymbolKind Kind, string Name)> rows = [];

        foreach (EntityDeclaration member in members)
        {
            (SymbolKind kind, string name) = member.GetSymbol() switch
            {
                ITypeDefinition type => (SymbolClassifier.GetKind(type), TreeNames.Write(type)),
                // takes the property for its accessors because the decompiler writes a property as 2 methods when C#
                // doesn't have syntax for it
                IMethod { AccessorOwner: { } owner } => (SymbolClassifier.GetKind(owner), targets.WriteRowName(owner)),
                IMember symbol => (SymbolClassifier.GetKind(symbol), targets.WriteRowName(symbol)),
                // puts a declaration without a symbol at the place of the declaration before it, because the decompiler
                // adds an explicit implementation right after the method that the implementation calls. Extension
                // blocks go above all members like a section because the decompiler writes the blocks first
                _ => rows.Count > 0 ? (rows[^1].Kind, rows[^1].Name) : (SymbolKind.Section, ""),
            };
            rows.Add((member, kind, name));
        }

        return SortMembers([.. rows.Select(row => (int)row.Kind)], [.. rows.Select(row => row.Name)])
            .Select(index => rows[index].Member);
    }

    /// <summary>
    ///     Returns the indexes of a type's members in the order of <c>compareRows</c> in <c>contract/rows.ts</c>.
    ///     Members with the same place keep their order.
    /// </summary>
    [JSImport("sortMembers", "members")]
    [return: JSMarshalAs<JSType.Array<JSType.Number>>]
    private static partial int[] SortMembers([JSMarshalAs<JSType.Array<JSType.Number>>] int[] kinds, string[] names);
}
