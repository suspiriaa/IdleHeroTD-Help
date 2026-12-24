using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

internal enum BinaryOperator
{
    Add,
    Multiply,
    Divide,
    Remainder,
}

/// <summary>Binary arithmetic: add, mul, div, rem.</summary>
internal static class ArithmeticOps
{
    public static void Register(IDictionary<Code, OpcodeHandler> table)
    {
        table.Add(Code.Add, Binary(BinaryOperator.Add));
        table.Add(Code.Mul, Binary(BinaryOperator.Multiply));
        table.Add(Code.Div, Binary(BinaryOperator.Divide));
        table.Add(Code.Rem, Binary(BinaryOperator.Remainder));
    }

    private static OpcodeHandler Binary(BinaryOperator op) =>
        (frame, instruction) =>
        {
            var right = frame.Pop();
            var left = frame.Pop();
            frame.Push(Apply(op, left, right));
            return instruction.Next;
        };

    /// <summary>
    /// ECMA-335 III.1.5 (binary numeric operations), without native ints: int32 op int32 is
    /// int32, int64 op int64 is int64, float op float is float. Integer add and mul wrap (these
    /// are the unchecked forms). float32 op float32 is computed in float32, as the game's
    /// compiled code does; a float64 operand makes it float64. Mixed int/float operands are
    /// invalid IL. rem keeps the sign of the dividend (truncated remainder, C#'s %), for floats too.
    /// </summary>
    public static Value Apply(BinaryOperator op, Value left, Value right) => (left.Kind, right.Kind) switch
    {
        (ValueKind.I4, ValueKind.I4) => Value.I4(Int32(op, left.AsI4, right.AsI4)),
        (ValueKind.I8, ValueKind.I8) => Value.I8(Int64(op, left.AsI8, right.AsI8)),
        (ValueKind.R4, ValueKind.R4) => Value.R4(Single(op, left.AsR4, right.AsR4)),
        _ when left.IsFloat && right.IsFloat => Value.R8(Double(op, left.AsDouble, right.AsDouble)),
        _ => throw new InterpreterException($"{op} is not defined for {left} and {right}."),
    };

    private static int Int32(BinaryOperator op, int x, int y) => op switch
    {
        BinaryOperator.Add => unchecked(x + y),
        BinaryOperator.Multiply => unchecked(x * y),
        BinaryOperator.Divide when y == 0 => throw DivideByZero(),
        BinaryOperator.Divide when x == int.MinValue && y == -1 => throw DivideOverflow(),
        BinaryOperator.Divide => x / y,
        BinaryOperator.Remainder when y == 0 => throw DivideByZero(),
        BinaryOperator.Remainder when x == int.MinValue && y == -1 => throw DivideOverflow(),
        BinaryOperator.Remainder => x % y,
        _ => throw new ArgumentOutOfRangeException(nameof(op), op, null),
    };

    private static long Int64(BinaryOperator op, long x, long y) => op switch
    {
        BinaryOperator.Add => unchecked(x + y),
        BinaryOperator.Multiply => unchecked(x * y),
        BinaryOperator.Divide when y == 0 => throw DivideByZero(),
        BinaryOperator.Divide when x == long.MinValue && y == -1 => throw DivideOverflow(),
        BinaryOperator.Divide => x / y,
        BinaryOperator.Remainder when y == 0 => throw DivideByZero(),
        BinaryOperator.Remainder when x == long.MinValue && y == -1 => throw DivideOverflow(),
        BinaryOperator.Remainder => x % y,
        _ => throw new ArgumentOutOfRangeException(nameof(op), op, null),
    };

    private static float Single(BinaryOperator op, float x, float y) => op switch
    {
        BinaryOperator.Add => x + y,
        BinaryOperator.Multiply => x * y,
        BinaryOperator.Divide => x / y,
        BinaryOperator.Remainder => x % y,
        _ => throw new ArgumentOutOfRangeException(nameof(op), op, null),
    };

    private static double Double(BinaryOperator op, double x, double y) => op switch
    {
        BinaryOperator.Add => x + y,
        BinaryOperator.Multiply => x * y,
        BinaryOperator.Divide => x / y,
        BinaryOperator.Remainder => x % y,
        _ => throw new ArgumentOutOfRangeException(nameof(op), op, null),
    };

    // The game would throw here; there is no amount to report.
    private static InterpreterException DivideByZero() => new("Integer division by zero (the game would throw DivideByZeroException).");

    private static InterpreterException DivideOverflow() => new("Integer division overflow (the game would throw ArithmeticException).");
}
