using System.Collections.Generic;
using System.Linq;
using Underanalyzer;
using UndertaleModLib;
using UndertaleModLib.Decompiler;
using UndertaleModLib.Models;
using static UndertaleModLib.Models.UndertaleInstruction;

namespace Decomp.GameMaker;

/// <summary>
///     Finds the code that sets each variable of <c>global</c>, without decompiling it.
/// </summary>
internal sealed class GlobalReader(UndertaleData data, GlobalDecompileContext? context, Dictionary<UndertaleCode, int> indexes)
{
    /// <summary>
    ///     Lists the variables that the game's code sets, in the order of the code that sets each first. Leaves out a
    ///     variable when the code only sets elements of its array.
    /// </summary>
    public List<GlobalVariable> Read()
    {
        Dictionary<string, GlobalVariable> globals = [];

        // a native game doesn't have code entries
        foreach (UndertaleCode code in (data.Code ?? []).OfType<UndertaleCode>().Where(code => code.ParentEntry is null))
        {
            foreach ((string name, List<int> codes) in FindSetGlobals(code))
            {
                globals[name] = globals.TryGetValue(name, out GlobalVariable? found)
                    ? found with { SetterCount = found.SetterCount + 1 }
                    : new(name, SetterCount: 1, codes);
            }
        }

        return [.. globals.Values];
    }

    /// <summary>
    ///     Returns whether an instruction takes a variable of <c>global</c> itself and not an element of its array.
    /// </summary>
    public static bool IsPlainGlobal(UndertaleInstruction instruction)
    {
        return CodeInstructions.TakesVariable(instruction)
            && instruction is { TypeInst: InstanceType.Global, ReferenceType: VariableType.Normal };
    }

    // finds the global variables that a code entry and the functions in it set, each with the indexes of the entries
    // around the first place
    private Dictionary<string, List<int>> FindSetGlobals(UndertaleCode code)
    {
        Dictionary<string, List<int>> found = [];

        // skips the search for the functions around each instruction in most entries
        if (!code.Instructions.Any(IsSet))
        {
            return found;
        }

        foreach ((UndertaleInstruction instruction, Stack<int> around) in CodeInstructions.Enumerate(code, indexes))
        {
            if (IsSet(instruction) && ((IGMInstruction)instruction).TryFindVariable(context)?.Name?.Content is { } name)
            {
                found.TryAdd(name, [.. around]);
            }
        }

        return found;
    }

    private static bool IsSet(UndertaleInstruction instruction)
    {
        return instruction.Kind == Opcode.Pop && IsPlainGlobal(instruction);
    }
}
