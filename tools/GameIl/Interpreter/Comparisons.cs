namespace GameIl.Interpreter;

internal enum Relation
{
    Equal,
    NotEqual,
    Greater,
    GreaterOrEqual,
    Less,
    LessOrEqual,
}

/// <summary>The comparison semantics shared by the conditional branches (ECMA-335 Partition III, beq … blt.un).</summary>
internal static class Comparisons
{
    /// <summary>
    /// Whether <c>left relation right</c> holds. The plain forms compare integers as signed and
    /// are false when a float operand is NaN. The <c>.un</c> forms compare integers as unsigned
    /// and are true when the float operands are unordered (a NaN), so e.g. <c>bge.un</c> on floats
    /// is "not less than". int32 compares with int32, int64 with int64, any float with any float
    /// (float32 widens exactly). References compare for (in)equality, and with
    /// <c>bgt.un</c> against null: C# compiles <c>x != null</c> to it ("greater than null, unsigned").
    /// </summary>
    public static bool Holds(Value left, Value right, Relation relation, bool unsignedOrUnordered)
    {
        if (left.IsFloat && right.IsFloat)
        {
            var x = left.AsDouble;
            var y = right.AsDouble;
            return double.IsNaN(x) || double.IsNaN(y) ? unsignedOrUnordered : Matches(x.CompareTo(y), relation);
        }

        return (left.Kind, right.Kind) switch
        {
            (ValueKind.I4, ValueKind.I4) => Matches(
                unsignedOrUnordered ? ((uint)left.AsI4).CompareTo((uint)right.AsI4) : left.AsI4.CompareTo(right.AsI4),
                relation),
            (ValueKind.I8, ValueKind.I8) => Matches(
                unsignedOrUnordered ? ((ulong)left.AsI8).CompareTo((ulong)right.AsI8) : left.AsI8.CompareTo(right.AsI8),
                relation),
            (ValueKind.Ref, ValueKind.Ref) when relation is Relation.Equal or Relation.NotEqual =>
                Matches(ReferenceEquals(left.AsRef, right.AsRef) ? 0 : 1, relation),
            (ValueKind.Ref, ValueKind.Ref) when relation == Relation.Greater && unsignedOrUnordered && right.AsRef is null =>
                left.AsRef is not null,
            _ => throw new InterpreterException($"Cannot compare {left} with {right} ({relation})."),
        };
    }

    /// <summary>The truth of a brtrue/brfalse operand: a non-zero integer or a non-null reference.</summary>
    public static bool IsTrue(Value value) => value.Kind switch
    {
        ValueKind.I4 => value.AsI4 != 0,
        ValueKind.I8 => value.AsI8 != 0,
        ValueKind.Ref => value.AsRef is not null,
        _ => throw new InterpreterException($"brtrue/brfalse need an integer or a reference, got {value}."),
    };

    private static bool Matches(int sign, Relation relation) => relation switch
    {
        Relation.Equal => sign == 0,
        Relation.NotEqual => sign != 0,
        Relation.Greater => sign > 0,
        Relation.GreaterOrEqual => sign >= 0,
        Relation.Less => sign < 0,
        Relation.LessOrEqual => sign <= 0,
        _ => throw new ArgumentOutOfRangeException(nameof(relation), relation, null),
    };
}
