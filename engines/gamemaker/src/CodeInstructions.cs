using System.Collections.Generic;
using System.Linq;
using UndertaleModLib.Models;
using static UndertaleModLib.Models.UndertaleInstruction;

namespace Decomp.GameMaker;

/// <summary>
///     Lists the instructions of a code entry, which the functions in the entry share.
/// </summary>
internal static class CodeInstructions
{
    /// <summary>
    ///     Returns whether an instruction gets or sets a variable or an element of its array.
    /// </summary>
    public static bool TakesVariable(UndertaleInstruction instruction)
    {
        return instruction.Kind switch
        {
            Opcode.Pop => instruction.Type1 != DataType.Int16,
            Opcode.Push or Opcode.PushLoc or Opcode.PushGlb or Opcode.PushBltn => instruction.Type1 == DataType.Variable,
            _ => false,
        };
    }

    /// <summary>
    ///     Lists each instruction with the indexes of the functions and the entry around it, from the innermost to the
    ///     outermost. Reading the next instruction changes <c>Around</c>.
    /// </summary>
    public static IEnumerable<(UndertaleInstruction Instruction, Stack<int> Around)> Enumerate(
        UndertaleCode code,
        Dictionary<UndertaleCode, int> indexes)
    {
        ILookup<uint, UndertaleCode> functions = code.ChildEntries.ToLookup(function => function.Offset);
        Stack<int> around = new([indexes[code]]);

        // the address after the last instruction of each function around the instruction
        Stack<long> ends = [];
        uint address = 0;
        long branchTarget = 0;

        foreach (UndertaleInstruction instruction in code.Instructions)
        {
            while (ends.TryPeek(out long end) && address >= end)
            {
                ends.Pop();
                around.Pop();
            }

            // a branch before the first instruction of a function jumps over the function
            foreach (UndertaleCode function in functions[address].Where(indexes.ContainsKey))
            {
                around.Push(indexes[function]);
                ends.Push(branchTarget);
            }

            yield return (instruction, around);

            if (instruction.Kind == Opcode.B)
            {
                branchTarget = address + (instruction.JumpOffset * 4L);
            }

            address += instruction.CalculateInstructionSize() * 4;
        }
    }
}
