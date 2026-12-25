using System.Collections.Generic;
using System.Linq;
using Underanalyzer;
using UndertaleModLib;
using UndertaleModLib.Decompiler;
using UndertaleModLib.Models;

namespace Decomp.GameMaker;

/// <summary>
///     Finds the functions and the strings that a game's bytecode uses without decompiling it.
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
    public List<FunctionUser> FindUsers(UndertaleCode function)
    {
        HashSet<string?> names = [function.Name?.Content];
        HashSet<int> scriptNumbers = [];
        for (int number = 0; number < data.Scripts.Count; number++)
        {
            if (data.Scripts[number] is { } script && script.Code == function)
            {
                names.Add(script.Name?.Content);
                scriptNumbers.Add(number);
            }
        }

        // whether the bytecode pushes a script as the script's number
        bool hasScriptNumbers = !data.IsVersionAtLeast(2, 3);
        UndertaleCode declarer = function.ParentEntry ?? function;
        List<FunctionUser> users = [];

        for (int index = 0; index < data.Code.Count; index++)
        {
            if (data.Code[index] is not { ParentEntry: null } code)
            {
                continue;
            }

            bool usesFunction = code.Instructions.Any(instruction => FindFunctionName(instruction) is { } name && names.Contains(name))
                || (hasScriptNumbers && ExecutesScript(code, scriptNumbers));
            if (usesFunction || (hasScriptNumbers && CanUseScript(code, scriptNumbers)))
            {
                users.Add(new(index, NeedsCheck: !usesFunction || code == declarer));
            }
        }

        return users;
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
        return instruction.Kind == UndertaleInstruction.Opcode.PushI && numbers.Contains(instruction.ValueShort);
    }

    // adds the strings of a code entry and of the functions in the entry, which share the instructions of the entry
    private static void AddStrings(UndertaleCode code, Dictionary<UndertaleCode, int> indexes, List<CodeStrings> listed)
    {
        ILookup<uint, UndertaleCode> functions = code.ChildEntries.ToLookup(function => function.Offset);
        Dictionary<int, List<string>> strings = [];

        // the entries around the instruction, each with the address after its last instruction
        Stack<(int Index, long End)> around = new([(indexes[code], long.MaxValue)]);
        uint address = 0;
        long branchTarget = 0;

        foreach (UndertaleInstruction instruction in code.Instructions)
        {
            while (address >= around.Peek().End)
            {
                around.Pop();
            }

            // a branch before the first instruction of a function jumps over the function
            foreach (UndertaleCode function in functions[address].Where(indexes.ContainsKey))
            {
                around.Push((indexes[function], branchTarget));
            }

            if (instruction.ValueString?.Resource?.Content is { } text)
            {
                int index = around.Peek().Index;
                if (!strings.TryGetValue(index, out List<string>? texts))
                {
                    texts = [];
                    strings.Add(index, texts);
                    listed.Add(new([.. around.Select(entry => entry.Index)], texts));
                }

                texts.Add(text);
            }

            if (instruction.Kind == UndertaleInstruction.Opcode.B)
            {
                branchTarget = address + (instruction.JumpOffset * 4L);
            }

            address += instruction.CalculateInstructionSize() * 4;
        }
    }
}
