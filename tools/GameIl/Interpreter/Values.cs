using System.Globalization;

namespace GameIl.Interpreter;

/// <summary>
/// The evaluation-stack types the interpreter models (ECMA-335 I.12.3.2.1 without native ints
/// and managed pointers). There is no boolean: like the CLI, booleans and enums are <see cref="I4"/>.
/// <see cref="R4"/> and <see cref="R8"/> together are the CLI's F type; keeping float32 apart lets
/// float32 arithmetic stay float32, as the game's compiled code computes it.
/// </summary>
public enum ValueKind
{
    I4,
    I8,
    R4,
    R8,
    Ref,
}

/// <summary>One value on the evaluation stack, in an argument or in a local.</summary>
public readonly struct Value
{
    private readonly long integer;
    private readonly double real;
    private readonly object? reference;

    private Value(ValueKind kind, long integer, double real, object? reference)
    {
        Kind = kind;
        this.integer = integer;
        this.real = real;
        this.reference = reference;
    }

    public ValueKind Kind { get; }

    public static Value Null => Ref(null);

    public bool IsFloat => Kind is ValueKind.R4 or ValueKind.R8;

    public int AsI4 => Kind == ValueKind.I4 ? (int)integer : throw WrongKind("an int32");

    public long AsI8 => Kind == ValueKind.I8 ? integer : throw WrongKind("an int64");

    public float AsR4 => Kind == ValueKind.R4 ? (float)real : throw WrongKind("a float32");

    public double AsR8 => Kind == ValueKind.R8 ? real : throw WrongKind("a float64");

    /// <summary>Either float kind, widened exactly to double.</summary>
    public double AsDouble => IsFloat ? real : throw WrongKind("a float");

    public object? AsRef => Kind == ValueKind.Ref ? reference : throw WrongKind("a reference");

    public static Value I4(int value) => new(ValueKind.I4, value, 0, null);

    public static Value I8(long value) => new(ValueKind.I8, value, 0, null);

    public static Value R4(float value) => new(ValueKind.R4, 0, value, null);

    public static Value R8(double value) => new(ValueKind.R8, 0, value, null);

    public static Value Ref(object? target) => new(ValueKind.Ref, 0, 0, target);

    public override string ToString() => Kind switch
    {
        ValueKind.I4 => $"int32 {AsI4.ToString(CultureInfo.InvariantCulture)}",
        ValueKind.I8 => $"int64 {AsI8.ToString(CultureInfo.InvariantCulture)}",
        ValueKind.R4 => $"float32 {AsR4.ToString("R", CultureInfo.InvariantCulture)}",
        ValueKind.R8 => $"float64 {AsR8.ToString("R", CultureInfo.InvariantCulture)}",
        _ => reference is null ? "null" : $"ref {reference}",
    };

    /// <summary>
    /// Value identity as the CLI compares it: same kind and same bits for numbers (a NaN is
    /// identical to itself, so a result compares equal to itself), same object for references.
    /// </summary>
    public bool IsIdenticalTo(Value other) => Kind == other.Kind && Kind switch
    {
        ValueKind.I4 or ValueKind.I8 => integer == other.integer,
        ValueKind.R4 or ValueKind.R8 => BitConverter.DoubleToInt64Bits(real) == BitConverter.DoubleToInt64Bits(other.real),
        _ => ReferenceEquals(reference, other.reference),
    };

    private InterpreterException WrongKind(string expected) => new($"Expected {expected} value, got {this}.");
}

/// <summary>
/// Stands in for an object of the game, which the interpreter never constructs: the hero passed
/// to an amount method, or an object read from a field. Reading a field of a stub asks the
/// <see cref="Context"/>. (Lists of the game's world are separate stand-ins owned by the context.)
/// </summary>
public sealed class StubObject
{
    public StubObject(string origin)
    {
        Origin = origin;
    }

    /// <summary>Where the stub came from, for error messages (e.g. "field 'heroData'").</summary>
    public string Origin { get; }

    public override string ToString() => $"stub for {Origin}";
}
