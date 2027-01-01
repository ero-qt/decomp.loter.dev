using ICSharpCode.Decompiler;
using ICSharpCode.Decompiler.IL.Transforms;
using ICSharpCode.Decompiler.Metadata;
using ICSharpCode.Decompiler.TypeSystem;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;

namespace Decomp.Dotnet;

/// <summary>
///     Finds the compiler's nested types and methods that C# only declares because other C# uses them by their names,
///     like a local function below C# 7 or the closure of a state machine when async methods are off.
/// </summary>
internal sealed class GeneratedReferences
{
    /// <summary>
    ///     Represents a method whose code C# writes in the declaration of <c>Type</c>. The code calls local functions
    ///     by their names when <c>UsesNames</c> is true and declares them otherwise.
    /// </summary>
    private readonly record struct WrittenMethod(
        IMethod Method,
        ITypeDefinition Type,
        bool UsesNames)
    {
        /// <summary>
        ///     Checks whether the code is in the declaration of a type, which includes the types nested in it, because
        ///     the decompiler only declares a type's local functions and state machines for code in that declaration.
        /// </summary>
        public bool IsIn(ITypeDefinition? declaringType)
        {
            ITypeDefinition? type = Type;
            while (type is not null && !type.Equals(declaringType))
            {
                type = type.DeclaringTypeDefinition;
            }

            return type is not null;
        }
    }

    private readonly PEFile _file;
    private readonly ITypeDefinition _type;
    private readonly DecompilerSettings _settings;

    private readonly HashSet<EntityHandle> _referenced = [];

    private readonly Queue<WrittenMethod> _methods = new();
    private readonly HashSet<WrittenMethod> _addedMethods = [];

    private GeneratedReferences(PEFile file, ITypeDefinition type, DecompilerSettings settings)
    {
        _file = file;
        _type = type;
        _settings = settings;
    }

    /// <summary>
    ///     Finds the methods of a type and the types nested in it at any depth that its C# uses by their names. Finds
    ///     none in a type whose metadata or IL the engine can't read.
    /// </summary>
    public static HashSet<EntityHandle> Find(PEFile file, ITypeDefinition type, DecompilerSettings settings)
    {
        // catches every exception because the decompiler throws many types for broken metadata
        try
        {
            // only searches the types with an async iterator in C# 7 to 7.3 because searching every type slows the
            // listing of a large file down
            if (settings is { AsyncAwait: true, YieldReturn: true, AnonymousMethods: true, LocalFunctions: true }
                && (settings.AsyncEnumerator || !HasAsyncIterator(file, type)))
            {
                return [];
            }

            GeneratedReferences references = new(file, type, settings);
            references.AddReferences();

            return references._referenced;
        }
        catch (Exception)
        {
            return [];
        }
    }

    // checks for the state machine of an async iterator in a type and in the closures of its local functions
    private static bool HasAsyncIterator(PEFile file, ITypeDefinition type)
    {
        return type.NestedTypes.Any(nestedType => DeclarationRules.IsClosure(nestedType)
            ? HasAsyncIterator(file, nestedType)
            : DeclarationRules.IsAsyncIterator(file, nestedType));
    }

    private static IEnumerable<IType> ListFieldTypes(ITypeDefinition type)
    {
        return type.Fields.Select(field => field.Type);
    }

    // takes the closure of a `ref` parameter, which a local function gets its captured variables through
    private static ITypeDefinition? GetDefinition(IType type)
    {
        return (type is ByReferenceType reference ? reference.ElementType : type).GetDefinition();
    }

    private static IMethod? ResolveMethod(MetadataModule module, int token)
    {
        IMethod? method = module.ResolveMethod(MetadataTokens.EntityHandle(token), default).MemberDefinition as IMethod;

        return module.Equals(method?.ParentModule) ? method : null;
    }

    private void AddReferences()
    {
        // the decompiler only replaces a call of `<>n__0`, which calls a base method, while async methods are on
        if (!_settings.AsyncAwait)
        {
            IEnumerable<IMethod> baseCalls = _type.Methods.Where(method => method.Name.StartsWith("<>n__", StringComparison.Ordinal));
            _referenced.UnionWith(baseCalls.Select(method => method.MetadataToken));
        }

        AddDeclaredTypes(_type);

        // starts from every method and accessor of a type with local functions below C# 7 because C# then calls the
        // local functions by their names
        IEnumerable<IMethod> closureMethods = _type.NestedTypes.Where(DeclarationRules.IsClosure).SelectMany(closure => closure.Methods);
        if (!_settings.LocalFunctions && _type.Methods.Concat(closureMethods).Any(DeclarationRules.IsLocalFunction))
        {
            IEnumerable<IMethod> methods = _type.Methods.Where(method => !DeclarationRules.IsLocalFunction(method));
            foreach (IMethod method in methods.Concat(_type.GetAccessors(null, GetMemberOptions.IgnoreInheritedMembers)))
            {
                AddMethod(new(method, _type, UsesNames: true));
            }
        }

        // adds the closure around a state machine because the state machine's method has an attribute with both
        foreach (ITypeDefinition closure in _type.NestedTypes.Where(DeclarationRules.IsClosure))
        {
            IEnumerable<IType> fieldTypes = closure.NestedTypes.Where(IsStateMachine).SelectMany(ListFieldTypes);
            if (fieldTypes.Any(fieldType => closure.Equals(fieldType.GetDefinition())))
            {
                AddType(closure);
            }
        }

        while (_methods.TryDequeue(out WrittenMethod caller))
        {
            AddStateMachine(caller);

            foreach (IMethod called in ListGeneratedMethods(caller.Method))
            {
                if (!caller.UsesNames || DeclarationRules.IsLambda(called))
                {
                    AddMethod(caller with { Method = called });
                }
                // includes the local functions in every closure of the type below C# 7 because C# then calls the local
                // functions by their names
                else if ((caller.IsIn(called.DeclaringTypeDefinition)
                        || (!_settings.LocalFunctions && _type.Equals(called.DeclaringTypeDefinition!.DeclaringTypeDefinition)))
                    && _referenced.Add(called.MetadataToken))
                {
                    // adds the closure around a local function because C# declares the local function in the closure
                    AddClosures(called.Parameters.Select(parameter => parameter.Type).Append(called.DeclaringType));
                    AddMethod(new(called, called.DeclaringTypeDefinition!, UsesNames: true));
                }
            }
        }
    }

    // adds a type's closures and state machines that C# declares even when no other C# uses them by their names
    private void AddDeclaredTypes(ITypeDefinition type)
    {
        foreach (ITypeDefinition nestedType in type.NestedTypes)
        {
            if ((DeclarationRules.IsClosure(nestedType) || IsStateMachine(nestedType)) && DeclarationRules.IsDeclared(_file, nestedType, _settings))
            {
                AddType(nestedType);
            }
        }
    }

    // adds a closure or a state machine with everything that its C# uses
    private void AddType(ITypeDefinition type)
    {
        if (!_referenced.Add(type.MetadataToken))
        {
            return;
        }

        AddDeclaredTypes(type);
        AddClosures(ListFieldTypes(type));

        // the decompiler doesn't declare local functions below C# 7 or in the code of a type that it takes for a local
        // function's closure
        bool usesNames = !_settings.LocalFunctions
            || LocalFunctionDecompiler.IsLocalFunctionDisplayClass(_file, (TypeDefinitionHandle)type.MetadataToken);
        foreach (IMethod method in type.Methods.Where(method => !DeclarationRules.IsClosure(type) || DeclarationRules.IsLambda(method)))
        {
            AddMethod(new(method, type, usesNames));
        }
    }

    private void AddClosures(IEnumerable<IType> types)
    {
        foreach (ITypeDefinition type in types.Select(GetDefinition).OfType<ITypeDefinition>())
        {
            if (DeclarationRules.IsClosure(type) && _type.Equals(type.DeclaringTypeDefinition))
            {
                AddType(type);
            }
        }
    }

    private void AddMethod(WrittenMethod method)
    {
        if (_addedMethods.Add(method))
        {
            _methods.Enqueue(method);
        }
    }

    // adds the state machine of a lambda or a local function by its name, like `<<Sum>g__Add|0>d` for `<Sum>g__Add|0`,
    // or its methods when C# writes the state machine as the code of the lambda or the local function
    private void AddStateMachine(WrittenMethod caller)
    {
        string namePrefix = $"<{caller.Method.Name.Replace('.', '-')}>d";
        foreach (ITypeDefinition nestedType in caller.Method.DeclaringTypeDefinition!.NestedTypes)
        {
            if (!nestedType.Name.StartsWith(namePrefix, StringComparison.Ordinal))
            {
                continue;
            }

            if (!IsStateMachine(nestedType))
            {
                foreach (IMethod method in nestedType.Methods)
                {
                    AddMethod(caller with { Method = method });
                }
            }
            else if (caller.IsIn(nestedType.DeclaringTypeDefinition))
            {
                AddType(nestedType);
            }
        }
    }

    // checks for a state machine, or for the class with the call sites of `dynamic` code below C# 4, that C# declares
    // as a type because a setting is off or the version of C# is too old
    private bool IsStateMachine(ITypeDefinition type)
    {
        return !DeclarationRules.IsClosure(type) && DeclarationRules.IsShownBySetting(_file, type, _settings);
    }

    // lists the local functions that a method calls and the lambdas that C# writes in the method, by the names that the
    // C# compiler gives them, like `<Sum>g__Add|0_0` and `<Sum>b__0`
    private IEnumerable<IMethod> ListGeneratedMethods(IMethod method)
    {
        // leaves out the constructor that the type system adds to a struct, which doesn't have a token, and an `extern`
        // local function, which doesn't have a body
        if (method.MetadataToken.IsNil || !method.HasBody)
        {
            return [];
        }

        MethodDefinitionHandle handle = (MethodDefinitionHandle)method.MetadataToken;
        MethodBodyBlock body = _file.GetMethodBody(_file.Metadata.GetMethodDefinition(handle).RelativeVirtualAddress);
        List<TokenInstruction> instructions = [];
        MethodBodyScanner.ReadMethodBody(handle, body, instructions);

        MetadataModule module = (MetadataModule)method.ParentModule!;

        // leaves out a local function that the method only makes a delegate of because C# then doesn't declare it,
        // apart from a local function in a closure below C# 7
        return instructions
            .Where(instruction => instruction.OpCode is ILOpCode.Call or ILOpCode.Callvirt or ILOpCode.Ldftn)
            .Select(instruction => (instruction.OpCode, Method: ResolveMethod(module, instruction.Token)))
            .Where(reference => reference.Method is { } called && (reference.OpCode == ILOpCode.Ldftn
                ? (_settings.AnonymousMethods && DeclarationRules.IsLambda(called))
                    || (!_settings.LocalFunctions
                        && DeclarationRules.IsLocalFunction(called)
                        && DeclarationRules.IsClosure(called.DeclaringTypeDefinition!))
                : DeclarationRules.IsLocalFunction(called)))
            .Select(reference => reference.Method!);
    }
}
