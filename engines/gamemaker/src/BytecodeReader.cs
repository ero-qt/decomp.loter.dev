using System;
using System.Collections.Generic;
using System.Linq;
using Underanalyzer;
using UndertaleModLib;
using UndertaleModLib.Decompiler;
using UndertaleModLib.Models;

namespace Decomp.GameMaker;

/// <summary>
///     Finds the functions, the global variables, the assets and the strings that a game's bytecode uses without
///     decompiling it.
/// </summary>
internal sealed class BytecodeReader(UndertaleData data, GlobalDecompileContext? context)
{
    // the functions of GameMaker that take a script besides `script_execute`
    private static readonly HashSet<string> _scriptFunctions =
    [
        "layer_script_begin",
        "layer_script_end",
        "script_exists",
        "script_get_name",
    ];

    /// <summary>
    ///     Finds the code entries whose bytecode calls or pushes the function of a code entry. Leaves out the entries
    ///     that another entry declares as a function, because their bytecode is in that entry.
    /// </summary>
    public List<CodeUser> FindUsers(UndertaleCode function)
    {
        HashSet<string?> names = [function.Name?.Content];
        HashSet<int> scriptNumbers = [];
        foreach ((int number, UndertaleScript? script) in (data.Scripts ?? []).Index())
        {
            if (script is not null && script.Code == function)
            {
                names.Add(script.Name?.Content);
                scriptNumbers.Add(number);
            }
        }

        // whether the bytecode pushes a script as the script's number
        bool hasScriptNumbers = !data.IsVersionAtLeast(2, 3);
        UndertaleCode declarer = function.ParentEntry ?? function;

        return FindCodes(code =>
        {
            bool usesFunction = code.Instructions.Any(instruction => FindFunctionName(instruction) is { } name && names.Contains(name))
                || (hasScriptNumbers && ExecutesScript(code, scriptNumbers));

            return usesFunction || (hasScriptNumbers && CanUseScript(code, scriptNumbers)) ? !usesFunction || code == declarer : null;
        });
    }

    /// <summary>
    ///     Finds the code entries whose bytecode uses the global variable with the name. An entry with another variable
    ///     of the name, like an element of an array, needs a check, because the instruction doesn't show the instance.
    /// </summary>
    public List<CodeUser> FindGlobalUsers(string name)
    {
        return FindCodes(code =>
        {
            bool? needsCheck = null;

            foreach (UndertaleInstruction instruction in code.Instructions.Where(CodeInstructions.TakesVariable))
            {
                if (((IGMInstruction)instruction).TryFindVariable(context)?.Name?.Content != name)
                {
                    continue;
                }

                if (GlobalReader.IsPlainGlobal(instruction))
                {
                    return false;
                }

                needsCheck = true;
            }

            return needsCheck;
        });
    }

    /// <summary>
    ///     Finds the code entries whose bytecode can use the resource, the object, the room or the timeline with the
    ///     name. Each entry needs a check, because the bytecode only has a number that can be the number of something
    ///     else.
    /// </summary>
    public List<CodeUser> FindAssetUsers(string name)
    {
        HashSet<int> numbers = FindAssetNumbers(name);

        return FindCodes(code => code.Instructions.Any(instruction => CanUseAsset(instruction, numbers)) ? true : null);
    }

    /// <summary>
    ///     Lists the strings that each code entry pushes itself, without the strings of the functions in it. Leaves out
    ///     an entry without strings.
    /// </summary>
    public List<CodeStrings> ListStrings()
    {
        List<CodeStrings> listed = [];

        // a native game doesn't have code entries
        if (data.Code is null)
        {
            return listed;
        }

        Dictionary<UndertaleCode, int> indexes = [];
        for (int index = 0; index < data.Code.Count; index++)
        {
            if (data.Code[index] is { } code)
            {
                indexes[code] = index;
            }
        }

        foreach (UndertaleCode code in indexes.Keys.Where(code => code.ParentEntry is null))
        {
            AddStrings(code, indexes, listed);
        }

        return listed;
    }

    // lists the code entries that `readNeedsCheck` returns a value for. Leaves out the entries that another entry
    // declares as a function, because their bytecode is in that entry
    private List<CodeUser> FindCodes(Func<UndertaleCode, bool?> readNeedsCheck)
    {
        List<CodeUser> users = [];

        // a native game doesn't have code entries
        foreach ((int index, UndertaleCode? code) in (data.Code ?? []).Index())
        {
            if (code is { ParentEntry: null } && readNeedsCheck(code) is { } needsCheck)
            {
                users.Add(new(index, needsCheck));
            }
        }

        return users;
    }

    // finds the places of the name in the game's lists, because the bytecode has an asset as its place in the list
    private HashSet<int> FindAssetNumbers(string name)
    {
        IEnumerable<UndertaleNamedResource?>?[] lists =
        [
            data.Sprites,
            data.Backgrounds,
            data.Sounds,
            data.Fonts,
            data.Paths,
            data.Shaders,
            data.Sequences,
            data.AnimationCurves,
            data.ParticleSystems,
            data.GameObjects,
            data.Rooms,
            data.Timelines,
        ];

        return
        [
            .. from list in lists
               from asset in (list ?? []).Index()
               where asset.Item?.Name?.Content == name
               select asset.Index,
        ];
    }

    // returns whether an instruction can use an asset with one of the numbers: as a reference, which the game pushes
    // since 2023.8, as a pushed number before that or as the object of a variable like `obj_player.hp`
    private bool CanUseAsset(UndertaleInstruction instruction, HashSet<int> numbers)
    {
        return instruction switch
        {
            { ValueVariable: not null } =>
                instruction.ReferenceType == UndertaleInstruction.VariableType.Normal && numbers.Contains((int)instruction.TypeInst),
            // the highest byte is the asset's type
            { Kind: UndertaleInstruction.Opcode.Break, ExtendedKind: (short)IGMInstruction.ExtendedOpcode.PushReference, ValueFunction: null } =>
                numbers.Contains(instruction.IntArgument & 0xffffff),
            _ => !data.IsVersionAtLeast(2023, 8) && IsPushedNumber(instruction, numbers),
        };
    }

    // finds the name of a call's function like the decompiler, which reads the name from the call when the game's list of
    // functions leaves out the call
    private string? FindFunctionName(UndertaleInstruction instruction)
    {
        IGMFunction? function = instruction.Kind == UndertaleInstruction.Opcode.Call
            ? ((IGMInstruction)instruction).TryFindFunction(context)
            : instruction.ValueFunction;

        return function?.Name?.Content;
    }

    // returns whether a code entry calls `script_execute` with a script's number as the first argument, which is the
    // last value before the call
    private bool ExecutesScript(UndertaleCode code, HashSet<int> scriptNumbers)
    {
        bool isScript = false;

        foreach (UndertaleInstruction instruction in code.Instructions)
        {
            if (isScript && FindFunctionName(instruction) == "script_execute")
            {
                return true;
            }

            bool isConverted = isScript && instruction.Kind == UndertaleInstruction.Opcode.Conv;
            isScript = isConverted || IsPushedNumber(instruction, scriptNumbers);
        }

        return false;
    }

    // returns whether a code entry pushes a script's number and calls another function that takes a script. The number
    // can still be the number of something else, like an object
    private bool CanUseScript(UndertaleCode code, HashSet<int> scriptNumbers)
    {
        return code.Instructions.Any(instruction => IsPushedNumber(instruction, scriptNumbers))
            && code.Instructions.Any(instruction => FindFunctionName(instruction) is { } name && _scriptFunctions.Contains(name));
    }

    private static bool IsPushedNumber(UndertaleInstruction instruction, HashSet<int> numbers)
    {
        // a game before bytecode 15 doesn't have `PushI`
        return instruction is
            {
                Kind: UndertaleInstruction.Opcode.PushI or UndertaleInstruction.Opcode.Push,
                Type1: UndertaleInstruction.DataType.Int16,
            }
            && numbers.Contains(instruction.ValueShort);
    }

    // adds the strings of a code entry and of the functions in the entry, which share the instructions of the entry
    private static void AddStrings(UndertaleCode code, Dictionary<UndertaleCode, int> indexes, List<CodeStrings> listed)
    {
        Dictionary<int, List<string>> strings = [];

        foreach ((UndertaleInstruction instruction, Stack<int> around) in CodeInstructions.Enumerate(code, indexes))
        {
            if (instruction.ValueString?.Resource?.Content is not { } text)
            {
                continue;
            }

            int index = around.Peek();
            if (!strings.TryGetValue(index, out List<string>? texts))
            {
                texts = [];
                strings.Add(index, texts);
                listed.Add(new([.. around], texts));
            }

            texts.Add(text);
        }
    }
}
