using Mono.Cecil;

namespace GameIl.Interpreter;

/// <summary>
/// A concrete CIL interpreter for the game's amount methods: it executes a method body with its
/// real control flow (no pattern matching on the IL text) under ECMA-335 semantics, over the
/// value model in <see cref="Value"/>. Methods of the same assembly are interpreted
/// recursively; fields of game objects, statics and calls into other assemblies come from the
/// <see cref="Context"/>. Anything it cannot evaluate exactly (an opcode outside
/// <see cref="OpcodeTable"/>, a value the context does not know) stops it with an
/// <see cref="InterpreterException"/>; it never substitutes a default.
/// </summary>
public static class IlInterpreter
{
    /// <summary>Nested calls allowed below the invoked method; deeper means runaway recursion.</summary>
    public const int MaxCallDepth = 64;

    /// <summary>Instructions one invocation may execute; more means a loop that does not end.</summary>
    public const int MaxInstructions = 1_000_000;

    /// <summary>
    /// Runs <paramref name="method"/> with <paramref name="args"/> (starting with the instance
    /// for an instance method) and returns its return value.
    /// </summary>
    public static Value Invoke(MethodDefinition method, Value[] args, Context ctx)
    {
        var result = new Execution(method.Module, ctx).Call(method, args, depth: 0);
        return result ?? throw new InterpreterException($"{method.FullName} returns void; there is no value.");
    }
}
