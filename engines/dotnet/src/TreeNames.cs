using ICSharpCode.Decompiler.CSharp.OutputVisitor;
using ICSharpCode.Decompiler.Output;
using ICSharpCode.Decompiler.TypeSystem;
using ICSharpCode.Decompiler.TypeSystem.Implementation;
using System;
using System.Buffers;
using System.Collections.Generic;
using System.Text;

namespace Decomp.Dotnet;

/// <summary>
///     Writes the names of the tree's rows. A type gets its type parameters, like <c>Pair&lt;TFirst,TSecond&gt;</c>,
///     and a member also its parameter types, like <c>Map&lt;TResult&gt;(Func&lt;T,TResult&gt;)</c>, because overloads
///     then differ.
/// </summary>
internal static class TreeNames
{
    private static readonly CSharpAmbience _memberAmbience = new()
    {
        ConversionFlags = ConversionFlags.ShowTypeParameterList | ConversionFlags.ShowParameterList,
    };

    // leaves out the parameter list because the parameter list of a delegate isn't part of its name
    private static readonly CSharpAmbience _typeAmbience = new() { ConversionFlags = ConversionFlags.ShowTypeParameterList };

    // the reserved words of C#, which the ambience writes with `@` as a name
    private static readonly HashSet<string> _keywords =
    [
        "abstract", "as", "base", "bool", "break", "byte", "case", "catch", "char", "checked", "class", "const", "continue", "decimal",
        "default", "delegate", "do", "double", "else", "enum", "event", "explicit", "extern", "false", "finally", "fixed", "float", "for",
        "foreach", "goto", "if", "implicit", "in", "int", "interface", "internal", "is", "lock", "long", "namespace", "new", "null", "object",
        "operator", "out", "override", "params", "private", "protected", "public", "readonly", "ref", "return", "sbyte", "sealed", "short",
        "sizeof", "stackalloc", "static", "string", "struct", "switch", "this", "throw", "true", "try", "typeof", "uint", "ulong",
        "unchecked", "unsafe", "ushort", "using", "virtual", "void", "volatile", "while",
    ];

    private static readonly SearchValues<char> _plainCharacters =
        SearchValues.Create("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_");

    /// <summary>
    ///     Writes the name of a type like the ambience writes it. Only a nested generic type and a name that the
    ///     ambience escapes go through the ambience, because the ambience builds a syntax tree for each name, which
    ///     takes a lot of a listing's time.
    /// </summary>
    public static string Write(ITypeDefinition type)
    {
        if (IsEscaped(type.Name) || (type.TypeParameterCount > 0 && type.DeclaringTypeDefinition is not null))
        {
            return _typeAmbience.ConvertSymbol(type);
        }

        StringBuilder name = new(type.Name);
        bool isWritten = type.TypeParameterCount == 0 || TryAppendTypeParameters(name, type.TypeParameters);

        return isWritten ? name.ToString() : _typeAmbience.ConvertSymbol(type);
    }

    /// <summary>
    ///     Writes the name of a member like the ambience writes it. A member with a shape that's rare, like an operator
    ///     or a parameter of a tuple type, goes through the ambience.
    /// </summary>
    public static string Write(IMember member)
    {
        if (member.IsExplicitInterfaceImplementation || IsEscaped(member.Name))
        {
            return _memberAmbience.ConvertSymbol(member);
        }

        return member switch
        {
            IField or IEvent or IProperty { IsIndexer: false, Parameters.Count: 0 } or IMethod { IsAccessor: true } => member.Name,
            IMethod { IsOperator: false, IsDestructor: false, IsExtensionMethod: false } method => WriteMethod(method),
            _ => null,
        } ?? _memberAmbience.ConvertSymbol(member);
    }

    // checks whether the ambience writes a name in another form, which it does with `@` for a reserved word, with
    // `\u` for a character that doesn't print, and in parts for a name with a dot
    private static bool IsEscaped(string name)
    {
        // skips the check of each character's Unicode category for a name of ASCII letters, digits and `_`, which most
        // names are
        return _keywords.Contains(name)
            || (name.AsSpan().ContainsAnyExcept(_plainCharacters)
                && (name.Contains('.') || TextWriterTokenWriter.ContainsNonPrintableIdentifierChar(name)));
    }

    private static string? WriteMethod(IMethod method)
    {
        string? declaredName = method.IsConstructor ? method.DeclaringTypeDefinition?.Name : method.Name;
        if (declaredName is null || IsEscaped(declaredName))
        {
            return null;
        }

        StringBuilder name = new(declaredName);
        if (method.TypeParameters.Count > 0 && !TryAppendTypeParameters(name, method.TypeParameters))
        {
            return null;
        }

        name.Append('(');
        for (int index = 0; index < method.Parameters.Count; index++)
        {
            // writes a parameter that passes a reference like its value because the ambience leaves `ref`, `in` and
            // `out` out
            IType type = method.Parameters[index].Type;
            name.Append(index > 0 ? ", " : "");
            if (!TryAppendType(name, type is ByReferenceType reference ? reference.ElementType : type))
            {
                return null;
            }
        }

        return name.Append(')').ToString();
    }

    private static bool TryAppendTypeParameters(StringBuilder name, IReadOnlyList<ITypeParameter> typeParameters)
    {
        name.Append('<');
        for (int index = 0; index < typeParameters.Count; index++)
        {
            if (IsEscaped(typeParameters[index].Name))
            {
                return false;
            }

            name.Append(index > 0 ? "," : "").Append(typeParameters[index].Name);
        }

        name.Append('>');

        return true;
    }

    // writes the types that most signatures use and returns false for the others, like a nested type, a tuple, a
    // function pointer and `nint`
    private static bool TryAppendType(StringBuilder name, IType type)
    {
        switch (type)
        {
            case NullabilityAnnotatedType { Nullability: Nullability.Nullable } annotated:
                if (!TryAppendType(name, annotated.TypeWithoutAnnotation))
                {
                    return false;
                }

                name.Append('?');

                return true;

            case NullabilityAnnotatedType annotated:
                return TryAppendType(name, annotated.TypeWithoutAnnotation);

            case ITypeParameter when !IsEscaped(type.Name):
                name.Append(type.Name);

                return true;

            case ArrayType { Dimensions: 1 } array:
                if (!TryAppendType(name, array.ElementType))
                {
                    return false;
                }

                name.Append(array.Nullability == Nullability.Nullable ? "[]?" : "[]");

                return true;

            case PointerType pointer:
                if (!TryAppendType(name, pointer.ElementType))
                {
                    return false;
                }

                name.Append('*');

                return true;

            // reads the definition through the annotation because a nullable context puts the annotation of a generic
            // type on its definition
            case ParameterizedType parameterized
                when ((parameterized.GenericType as NullabilityAnnotatedType)?.TypeWithoutAnnotation ?? parameterized.GenericType)
                    is ITypeDefinition { DeclaringTypeDefinition: null } definition
                && !IsEscaped(definition.Name):
                name.Append(definition.Name).Append('<');
                for (int index = 0; index < parameterized.TypeArguments.Count; index++)
                {
                    name.Append(index > 0 ? "," : "");
                    if (!TryAppendType(name, parameterized.TypeArguments[index]))
                    {
                        return false;
                    }
                }

                name.Append(parameterized.Nullability == Nullability.Nullable ? ">?" : ">");

                return true;

            case ITypeDefinition { DeclaringTypeDefinition: null, TypeParameterCount: 0 } definition:
                if (definition.KnownTypeCode is KnownTypeCode.IntPtr or KnownTypeCode.UIntPtr || IsEscaped(definition.Name))
                {
                    return false;
                }

                name.Append(KnownTypeReference.GetCSharpNameByTypeCode(definition.KnownTypeCode) ?? definition.Name);

                return true;

            default:
                return false;
        }
    }
}
