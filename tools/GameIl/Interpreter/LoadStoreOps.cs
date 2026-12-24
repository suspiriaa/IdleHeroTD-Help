using Mono.Cecil;
using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>Arguments, locals and constants (ECMA-335 Partition III: ldarg, ldloc, stloc, ldc).</summary>
internal static class LoadStoreOps
{
    public static void Register(IDictionary<Code, OpcodeHandler> table)
    {
        table.Add(Code.Ldarg_0, LoadArgument(0));
        table.Add(Code.Ldarg_1, LoadArgument(1));
        table.Add(Code.Ldarg_2, LoadArgument(2));
        table.Add(Code.Ldarg_3, LoadArgument(3));
        table.Add(Code.Ldarg_S, LoadArgumentOperand);
        table.Add(Code.Ldarg, LoadArgumentOperand);

        table.Add(Code.Ldloc_0, LoadLocal(0));
        table.Add(Code.Ldloc_1, LoadLocal(1));
        table.Add(Code.Ldloc_2, LoadLocal(2));
        table.Add(Code.Ldloc_3, LoadLocal(3));
        table.Add(Code.Ldloc_S, LoadLocalOperand);
        table.Add(Code.Ldloc, LoadLocalOperand);

        table.Add(Code.Stloc_0, StoreLocal(0));
        table.Add(Code.Stloc_1, StoreLocal(1));
        table.Add(Code.Stloc_2, StoreLocal(2));
        table.Add(Code.Stloc_3, StoreLocal(3));
        table.Add(Code.Stloc_S, StoreLocalOperand);
        table.Add(Code.Stloc, StoreLocalOperand);

        table.Add(Code.Ldloca_S, LoadLocalAddress);
        table.Add(Code.Ldloca, LoadLocalAddress);

        table.Add(Code.Ldnull, Constant(Value.Null));
        // A string is only ever passed on (e.g. to a logging call); it is its own reference.
        table.Add(Code.Ldstr, (frame, instruction) => Push(frame, instruction, Value.Ref(Operands.Of<string>(instruction))));

        table.Add(Code.Ldc_I4_M1, Constant(Value.I4(-1)));
        table.Add(Code.Ldc_I4_0, Constant(Value.I4(0)));
        table.Add(Code.Ldc_I4_1, Constant(Value.I4(1)));
        table.Add(Code.Ldc_I4_2, Constant(Value.I4(2)));
        table.Add(Code.Ldc_I4_3, Constant(Value.I4(3)));
        table.Add(Code.Ldc_I4_4, Constant(Value.I4(4)));
        table.Add(Code.Ldc_I4_5, Constant(Value.I4(5)));
        table.Add(Code.Ldc_I4_6, Constant(Value.I4(6)));
        table.Add(Code.Ldc_I4_7, Constant(Value.I4(7)));
        table.Add(Code.Ldc_I4_8, Constant(Value.I4(8)));
        // The ldc.i4.s operand is a signed byte, sign-extended to int32: "ldc.i4.s -1" pushes -1, not 255.
        table.Add(Code.Ldc_I4_S, (frame, instruction) => Push(frame, instruction, Value.I4(Operands.Of<sbyte>(instruction))));
        table.Add(Code.Ldc_I4, (frame, instruction) => Push(frame, instruction, Value.I4(Operands.Of<int>(instruction))));
        table.Add(Code.Ldc_R4, (frame, instruction) => Push(frame, instruction, Value.R4(Operands.Of<float>(instruction))));
    }

    private static Instruction? Push(Frame frame, Instruction instruction, Value value)
    {
        frame.Push(value);
        return instruction.Next;
    }

    private static OpcodeHandler Constant(Value value) =>
        (frame, instruction) => Push(frame, instruction, value);

    private static OpcodeHandler LoadArgument(int slot) =>
        (frame, instruction) => Push(frame, instruction, frame.Argument(slot));

    private static Instruction? LoadArgumentOperand(Frame frame, Instruction instruction) =>
        Push(frame, instruction, frame.Argument(frame.ArgumentSlot(Operands.Of<ParameterDefinition>(instruction))));

    private static OpcodeHandler LoadLocal(int index) =>
        (frame, instruction) => Push(frame, instruction, frame.LoadLocal(index));

    private static Instruction? LoadLocalOperand(Frame frame, Instruction instruction) =>
        Push(frame, instruction, frame.LoadLocal(Operands.Of<VariableDefinition>(instruction).Index));

    private static OpcodeHandler StoreLocal(int index) =>
        (frame, instruction) =>
        {
            frame.StoreLocal(index, frame.Pop());
            return instruction.Next;
        };

    private static Instruction? StoreLocalOperand(Frame frame, Instruction instruction)
    {
        frame.StoreLocal(Operands.Of<VariableDefinition>(instruction).Index, frame.Pop());
        return instruction.Next;
    }

    // Addresses are modelled only for structs held by reference (ClrTypes.IsHeldByReference): the
    // local holds a reference to the one context-owned object, so its address is that reference.
    private static Instruction? LoadLocalAddress(Frame frame, Instruction instruction)
    {
        var variable = Operands.Of<VariableDefinition>(instruction);
        if (!ClrTypes.IsHeldByReference(variable.VariableType))
        {
            throw new InterpreterException(
                $"ldloca of V_{variable.Index} ({variable.VariableType.FullName}): addresses are only modelled for structs held by reference.");
        }
        return Push(frame, instruction, frame.LoadLocal(variable.Index));
    }
}
