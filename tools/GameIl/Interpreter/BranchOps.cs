using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>Unconditional and conditional branches (ECMA-335 Partition III, beq … brtrue), short and long forms.</summary>
internal static class BranchOps
{
    public static void Register(IDictionary<Code, OpcodeHandler> table)
    {
        AddBoth(table, Code.Br, Code.Br_S, (_, instruction) => Target(instruction));
        AddBoth(table, Code.Brtrue, Code.Brtrue_S, BranchWhen(isTrue: true));
        AddBoth(table, Code.Brfalse, Code.Brfalse_S, BranchWhen(isTrue: false));

        AddBoth(table, Code.Beq, Code.Beq_S, BranchIf(Relation.Equal, unsignedOrUnordered: false));
        AddBoth(table, Code.Bne_Un, Code.Bne_Un_S, BranchIf(Relation.NotEqual, unsignedOrUnordered: true));
        AddBoth(table, Code.Bgt, Code.Bgt_S, BranchIf(Relation.Greater, unsignedOrUnordered: false));
        AddBoth(table, Code.Bgt_Un, Code.Bgt_Un_S, BranchIf(Relation.Greater, unsignedOrUnordered: true));
        AddBoth(table, Code.Bge, Code.Bge_S, BranchIf(Relation.GreaterOrEqual, unsignedOrUnordered: false));
        AddBoth(table, Code.Bge_Un, Code.Bge_Un_S, BranchIf(Relation.GreaterOrEqual, unsignedOrUnordered: true));
        AddBoth(table, Code.Blt, Code.Blt_S, BranchIf(Relation.Less, unsignedOrUnordered: false));
        AddBoth(table, Code.Blt_Un, Code.Blt_Un_S, BranchIf(Relation.Less, unsignedOrUnordered: true));
        AddBoth(table, Code.Ble, Code.Ble_S, BranchIf(Relation.LessOrEqual, unsignedOrUnordered: false));
    }

    private static void AddBoth(IDictionary<Code, OpcodeHandler> table, Code longForm, Code shortForm, OpcodeHandler handler)
    {
        table.Add(longForm, handler);
        table.Add(shortForm, handler);
    }

    private static Instruction Target(Instruction instruction) => Operands.Of<Instruction>(instruction);

    // brtrue/brfalse: an integer is true when non-zero, a reference when non-null.
    private static OpcodeHandler BranchWhen(bool isTrue) =>
        (frame, instruction) => Comparisons.IsTrue(frame.Pop()) == isTrue ? Target(instruction) : instruction.Next;

    private static OpcodeHandler BranchIf(Relation relation, bool unsignedOrUnordered) =>
        (frame, instruction) =>
        {
            var right = frame.Pop();
            var left = frame.Pop();
            return Comparisons.Holds(left, right, relation, unsignedOrUnordered) ? Target(instruction) : instruction.Next;
        };
}
