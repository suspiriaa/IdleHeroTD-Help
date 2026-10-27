using System.Diagnostics.CodeAnalysis;
using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>
/// Executes one instruction. Returns the next instruction to execute: <c>instruction.Next</c> to
/// fall through, a branch target to jump, or <c>null</c> after <c>ret</c>.
/// </summary>
internal delegate Instruction? OpcodeHandler(Frame frame, Instruction instruction);

/// <summary>
/// The opcodes the interpreter supports, one handler each. The set is deliberately only the
/// opcodes the analysed methods use, plus the other encodings of those same opcodes (short and
/// long branch forms; the ldarg/ldloc/stloc/ldc.i4 macro, short and long forms), which the
/// compiler picks by operand size alone. Anything else is an
/// <see cref="UnsupportedOpcodeException"/>. To support another opcode, add its handler to the
/// group it belongs to.
/// </summary>
internal static class OpcodeTable
{
    private static readonly IReadOnlyDictionary<Code, OpcodeHandler> Handlers = Build();

    public static bool TryGet(Code code, [MaybeNullWhen(false)] out OpcodeHandler handler) =>
        Handlers.TryGetValue(code, out handler);

    private static Dictionary<Code, OpcodeHandler> Build()
    {
        var table = new Dictionary<Code, OpcodeHandler>();
        LoadStoreOps.Register(table);
        BranchOps.Register(table);
        ArithmeticOps.Register(table);
        ConversionOps.Register(table);
        MemberOps.Register(table);
        ExceptionBlockOps.Register(table);
        return table;
    }
}

internal static class Operands
{
    /// <summary>The instruction's operand as <typeparamref name="T"/> (Cecil boxes numeric operands with their exact type).</summary>
    public static T Of<T>(Instruction instruction)
        where T : notnull =>
        instruction.Operand is T operand
            ? operand
            : throw new InterpreterException(
                $"{instruction.OpCode.Name} has an operand of type {instruction.Operand?.GetType().Name ?? "null"}, expected {typeof(T).Name}.");
}
