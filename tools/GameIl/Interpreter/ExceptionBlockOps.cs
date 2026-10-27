using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>
/// Leaving protected blocks (ECMA-335 III.3.46 leave, III.3.35 endfinally). The interpreter never
/// raises a game exception, so only the normal exit path exists: <c>leave</c> empties the
/// evaluation stack, runs the <c>finally</c> handlers of every try block it exits (innermost
/// first) and jumps to its target.
/// </summary>
internal static class ExceptionBlockOps
{
    public static void Register(IDictionary<Code, OpcodeHandler> table)
    {
        OpcodeHandler leave = (frame, instruction) => frame.Execution.Leave(frame, instruction, Operands.Of<Instruction>(instruction));
        table.Add(Code.Leave, leave);
        table.Add(Code.Leave_S, leave);
        table.Add(Code.Endfinally, (frame, _) =>
        {
            frame.EndFinally();
            return null;
        });
    }
}
