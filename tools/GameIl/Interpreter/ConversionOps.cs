using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>Numeric conversions without overflow checks (ECMA-335 III.3.27, conv.&lt;to type&gt;).</summary>
internal static class ConversionOps
{
    public static void Register(IDictionary<Code, OpcodeHandler> table)
    {
        table.Add(Code.Conv_I4, Convert(ToInt32));
        table.Add(Code.Conv_R4, Convert(ToSingle));
    }

    private static OpcodeHandler Convert(Func<Value, Value> conversion) =>
        (frame, instruction) =>
        {
            frame.Push(conversion(frame.Pop()));
            return instruction.Next;
        };

    /// <summary>
    /// conv.i4: an int64 keeps its low 32 bits; a float is truncated toward zero. ECMA-335 leaves
    /// the result for NaN and out-of-range floats unspecified, so those stop the interpreter.
    /// </summary>
    public static Value ToInt32(Value value) => value.Kind switch
    {
        ValueKind.I4 => value,
        ValueKind.I8 => Value.I4(unchecked((int)value.AsI8)),
        ValueKind.R4 or ValueKind.R8 => Value.I4((int)TruncateInRange(value, int.MinValue, 2147483648d, "conv.i4")),
        _ => throw NotNumeric("conv.i4", value),
    };

    /// <summary>conv.r4: rounds to the nearest float32.</summary>
    public static Value ToSingle(Value value) => value.Kind switch
    {
        ValueKind.I4 => Value.R4(value.AsI4),
        ValueKind.I8 => Value.R4(value.AsI8),
        ValueKind.R4 => value,
        ValueKind.R8 => Value.R4((float)value.AsR8),
        _ => throw NotNumeric("conv.r4", value),
    };

    private static double TruncateInRange(Value value, double minInclusive, double maxExclusive, string opcode)
    {
        var truncated = Math.Truncate(value.AsDouble);
        if (double.IsNaN(truncated) || truncated < minInclusive || truncated >= maxExclusive)
        {
            throw new InterpreterException(
                $"{opcode} of {value}: ECMA-335 leaves the result unspecified for NaN and out-of-range values.");
        }
        return truncated;
    }

    private static InterpreterException NotNumeric(string opcode, Value value) => new($"{opcode} needs a number, got {value}.");
}
