using ICSharpCode.Decompiler;
using ICSharpCode.Decompiler.CSharp;
using ICSharpCode.Decompiler.IL.ControlFlow;
using ICSharpCode.Decompiler.Metadata;
using ICSharpCode.Decompiler.TypeSystem;
using System;
using System.Linq;
using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;

namespace Decomp.Dotnet;

/// <summary>
///     Picks out the types and members that the decompiler's C# declares, so each row that the C# view shows has its
///     declaration.
/// </summary>
internal static class DeclarationRules
{
    // ldarg.0, call with a 4-byte token, the nops of a debug build and ret
    private const byte Nop = 0x00;
    private const byte LoadThis = 0x02;
    private const byte Call = 0x28;
    private const byte Return = 0x2a;
    private const int BaseCallSize = 6;

    // the default settings without local functions because `MemberIsHidden` otherwise takes each private type of the
    // compiler for a closure when the declaring type has a local function with a parameter
    private static readonly DecompilerSettings _defaultSettings = new()
    {
        LocalFunctions = false,
        UsePrimaryConstructorSyntaxForNonRecordTypes = false,
    };

    /// <summary>
    ///     Checks whether C# declares a type, which it doesn't for the types that the decompiler hides, like the class
    ///     of a lambda or an iterator, whose code shows in the member that uses it.
    /// </summary>
    public static bool IsDeclared(MetadataFile file, ITypeDefinition type, DecompilerSettings settings)
    {
        if (!CSharpDecompiler.MemberIsHidden(file, type.MetadataToken, settings))
        {
            return true;
        }

        // leaves out a type in a closure and a closure without a lambda because C# doesn't declare them
        bool isInClosure = type.DeclaringTypeDefinition is { } declaringType && IsClosure(declaringType);
        bool isClosureWithoutLambda = IsClosure(type) && !type.Methods.Any(IsLambda);

        return !isInClosure && !isClosureWithoutLambda && IsShownBySetting(file, type, settings);
    }

    /// <summary>
    ///     Checks whether C# only declares a type because a setting is off or the version of C# is too old, like the
    ///     class of an iterator or, below C# 4, the class with the call sites of <c>dynamic</c> code.
    /// </summary>
    public static bool IsShownBySetting(MetadataFile file, ITypeDefinition type, DecompilerSettings settings)
    {
        if (!CSharpDecompiler.MemberIsHidden(file, type.MetadataToken, _defaultSettings))
        {
            return false;
        }

        DecompilerSettings typeSettings = settings.Clone();
        typeSettings.LocalFunctions = false;

        return !CSharpDecompiler.MemberIsHidden(file, type.MetadataToken, typeSettings) || IsDeclaredWithoutFeature(file, type, settings);
    }

    /// <summary>
    ///     Checks whether a type has lambdas or the variables that lambdas and local functions capture, by the name
    ///     that the C# compiler gives the type, like <c>&lt;&gt;c</c> or <c>&lt;&gt;c__DisplayClass1_0</c>.
    /// </summary>
    public static bool IsClosure(ITypeDefinition type)
    {
        return type.Name.StartsWith("<>c", StringComparison.Ordinal);
    }

    /// <summary>
    ///     Checks whether a method of a closure is a lambda, by the name that the C# compiler gives the method, like
    ///     <c>&lt;Add&gt;b__0</c>.
    /// </summary>
    public static bool IsLambda(IMethod method)
    {
        return method.Name.Contains(">b__", StringComparison.Ordinal);
    }

    /// <summary>
    ///     Checks whether a method is a local function, by the name that the C# compiler gives the method, like
    ///     <c>&lt;Sum&gt;g__Add|0_0</c>.
    /// </summary>
    public static bool IsLocalFunction(IMethod method)
    {
        return method.Name.Contains(">g__", StringComparison.Ordinal);
    }

    /// <summary>
    ///     Checks whether a type is the state machine that the C# compiler makes for an async iterator.
    /// </summary>
    public static bool IsAsyncIterator(MetadataFile file, ITypeDefinition type)
    {
        return AsyncAwaitDecompiler.IsCompilerGeneratorAsyncEnumerator((TypeDefinitionHandle)type.MetadataToken, file.Metadata);
    }

    /// <summary>
    ///     Checks whether C# declares a member of a declared type.
    /// </summary>
    public static bool IsDeclared(MetadataFile file, IMember member, DecompilerSettings settings)
    {
        return !member.MetadataToken.IsNil
            && !IsWrittenElsewhere(member)
            && !CSharpDecompiler.MemberIsHidden(file, member.MetadataToken, settings)
            && !IsImplied(file, member, settings)
            && !IsPrimaryConstructorField(member)
            && !IsFieldInitializer(file, member)
            && !IsDefaultConstructor(file, member);
    }

    // finds the class with the call sites of a method's `dynamic` code below C# 4 and the state machine of an async
    // iterator below C# 8, which `MemberIsHidden` hides under every version
    private static bool IsDeclaredWithoutFeature(MetadataFile file, ITypeDefinition type, DecompilerSettings settings)
    {
        if (!settings.Dynamic && type.Name.StartsWith("<>o__", StringComparison.Ordinal))
        {
            return true;
        }

        return settings is { AsyncAwait: true, AsyncEnumerator: false } && IsAsyncIterator(file, type);
    }

    // finds a member that the compiler writes for a record, like `PrintMembers` and `<Clone>$`, but not `Deconstruct`,
    // which C# declares together with the record's constructor, or the method of a lambda, which C# declares when
    // anonymous methods are off
    private static bool IsImplied(MetadataFile file, IMember member, DecompilerSettings settings)
    {
        bool isWrittenAsRecord = member.DeclaringTypeDefinition switch
        {
            { Kind: TypeKind.Class, IsRecord: true } => settings.RecordClasses,
            { Kind: TypeKind.Struct, IsRecord: true } => settings.RecordStructs,
            _ => false,
        };

        return isWrittenAsRecord
            && member.HasAttribute(KnownAttribute.CompilerGenerated)
            && member.Name != "Deconstruct"
            && (member.Name == "<Clone>$" || !CSharpDecompiler.MemberIsHidden(file, member.MetadataToken, _defaultSettings));
    }

    // leaves out the field of a primary constructor's parameter, like `<size>P`, which the decompiler never declares
    private static bool IsPrimaryConstructorField(IMember member)
    {
        return member is IField
            && member.Name.StartsWith('<')
            && member.Name.EndsWith(">P", StringComparison.Ordinal)
            && member.HasAttribute(KnownAttribute.CompilerGenerated);
    }

    // leaves out the accessors because their property or event shows, an enum's value field because C# only shows the
    // constants, and a delegate's members because C# declares a delegate without a body
    private static bool IsWrittenElsewhere(IMember member)
    {
        return member is IMethod { IsAccessor: true }
            or IField { DeclaringTypeDefinition.Kind: TypeKind.Enum, IsConst: false }
            or { DeclaringTypeDefinition.Kind: TypeKind.Delegate };
    }

    // leaves out the static constructor of a `beforefieldinit` type because C# then only made it for field
    // initializers, which the decompiler moves to the fields
    private static bool IsFieldInitializer(MetadataFile file, IMember member)
    {
        if (member is not IMethod { IsConstructor: true, IsStatic: true } || member.DeclaringTypeDefinition is not { } type)
        {
            return false;
        }

        TypeDefinition definition = file.Metadata.GetTypeDefinition((TypeDefinitionHandle)type.MetadataToken);

        return definition.Attributes.HasFlag(TypeAttributes.BeforeFieldInit);
    }

    // leaves out a type's only instance constructor when it takes nothing, has the accessibility of a default
    // constructor, no attributes and a body that ends with the call of the base constructor and nops, because the
    // decompiler moves the field initializers before that call to the fields, drops the nops and then the empty
    // constructor
    private static bool IsDefaultConstructor(MetadataFile file, IMember member)
    {
        if (member is not IMethod { IsConstructor: true, IsStatic: false, Parameters.Count: 0 } constructor
            || constructor.DeclaringTypeDefinition is not { } type
            || type.Methods.Count(method => method.IsConstructor && !method.IsStatic) != 1
            || constructor.Accessibility != (type.IsAbstract ? Accessibility.Protected : Accessibility.Public)
            || constructor.GetAttributes().Any())
        {
            return false;
        }

        MethodDefinition definition = file.Metadata.GetMethodDefinition((MethodDefinitionHandle)constructor.MetadataToken);
        if (definition.RelativeVirtualAddress == 0 || !MethodBodyScanner.HasIl(definition))
        {
            return false;
        }

        byte[]? il = file.GetMethodBody(definition.RelativeVirtualAddress).GetILBytes();
        if (il is null || il.Length == 0 || il[^1] != Return)
        {
            return false;
        }

        // skips the nops before ret, which can't end the call because a method token's last byte is its table
        int callEnd = il.Length - 1;
        while (callEnd > 0 && il[callEnd - 1] == Nop)
        {
            callEnd--;
        }

        if (callEnd < BaseCallSize || il[callEnd - BaseCallSize] != LoadThis || il[callEnd - BaseCallSize + 1] != Call)
        {
            return false;
        }

        // checks that the call isn't `this()` because a constructor that calls another one isn't empty
        MetadataModule module = (MetadataModule)type.ParentModule!;
        int token = BitConverter.ToInt32(il, callEnd - 4);
        IMethod called = module.ResolveMethod(MetadataTokens.EntityHandle(token), default);

        return called is { IsConstructor: true, Parameters.Count: 0 } && !type.Equals(called.DeclaringTypeDefinition);
    }
}
