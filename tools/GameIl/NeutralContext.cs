using GameIl.Interpreter;
using Mono.Cecil;

namespace GameIl;

/// <summary>One instance field the code read during a run: which one, under which key, and which list indices.</summary>
public sealed class FieldRead
{
    public FieldRead(string key, FieldReference field, NeutralField entry)
    {
        Key = key;
        Field = field;
        Entry = entry;
    }

    /// <summary><c>&lt;owner&gt;.&lt;field&gt;</c>, e.g. <c>heroData.combatStyle</c>.</summary>
    public string Key { get; }

    public FieldReference Field { get; }

    public NeutralField Entry { get; }

    /// <summary>The indices read from it, when it is an all-false list.</summary>
    public SortedSet<int> Indices { get; } = new();
}

/// <summary>
/// The interpreter's outside world, read from a <see cref="NeutralTable"/>: instance fields by
/// field name (whatever object they are read from), static fields by field name, calls into other
/// assemblies by <c>Type::method</c>. Objects and lists are stubs; within one run, reading the same
/// field twice gives the same stub. Anything the table does not list is an
/// <see cref="UnknownExternalException"/>.
/// <para>
/// A run (<see cref="BeginRun"/>) may probe one field: that field takes the probe value instead of
/// its neutral one. Every instance field read is recorded (<see cref="Reads"/>). Because fields are
/// keyed by name, one name read from two owner types is an error for the context's lifetime.
/// </para>
/// </summary>
public sealed class NeutralContext : Context
{
    private const string ListTypeName = "System.Collections.Generic.List`1";

    private readonly NeutralTable table;
    private readonly Func<TypeReference, string> ownerName;
    private readonly Dictionary<string, object> stubs = new();
    private readonly Dictionary<string, FieldRead> reads = new();
    private readonly Dictionary<string, TypeReference> ownerByFieldName = new();
    private FieldProbe? probe;

    /// <param name="ownerName">The owner part of a field's key; the declaring type's full name when not given.</param>
    public NeutralContext(NeutralTable table, Func<TypeReference, string>? ownerName = null)
    {
        var unknown = table.ExternalCalls.FirstOrDefault(call => !ExternalSemantics.Known.ContainsKey(call.Value));
        if (unknown.Key is not null)
        {
            throw new GameIlException(
                $"Neutral table: externalCalls.{unknown.Key} names the semantics \"{unknown.Value}\", which is not implemented "
                + $"(implemented: {string.Join(", ", ExternalSemantics.Known.Keys)}).");
        }
        this.table = table;
        this.ownerName = ownerName ?? (type => type.FullName);
    }

    /// <summary>The instance fields read since <see cref="BeginRun"/>, by field name.</summary>
    public IReadOnlyCollection<FieldRead> Reads => reads.Values;

    /// <summary>The <c>externalCalls</c> key of a method: declaring type without generic arguments, <c>::</c>, method name.</summary>
    public static string ExternalCallKey(MethodReference method) =>
        $"{method.DeclaringType.GetElementType().FullName}::{method.Name}";

    /// <summary>Starts a new run: fresh stubs, no reads, and <paramref name="fieldProbe"/> (if any) in effect.</summary>
    public void BeginRun(FieldProbe? fieldProbe = null)
    {
        if (fieldProbe is not null && !table.Fields.ContainsKey(fieldProbe.FieldName))
        {
            throw new GameIlException($"Cannot probe field '{fieldProbe.FieldName}': it is not in the neutral table.");
        }
        stubs.Clear();
        reads.Clear();
        probe = fieldProbe;
    }

    public override Value ReadField(Value target, FieldReference field)
    {
        if (target.AsRef is not StubObject)
        {
            throw new InterpreterException($"Field {Member(field)} is read from {target}, which is not a stub of the game's world.");
        }
        RequireSingleOwner(field);
        if (!table.Fields.TryGetValue(field.Name, out var entry))
        {
            throw new UnknownExternalException(
                Member(field), $"Field '{field.Name}' ({Member(field)}) is not in neutral table (\"fields\").");
        }

        if (!reads.TryGetValue(field.Name, out var read))
        {
            read = new FieldRead($"{ownerName(field.DeclaringType)}.{field.Name}", field, entry);
            reads.Add(field.Name, read);
        }
        // The read is recorded first: code that needs unmodeled data may depend on it.
        if (entry.Neutral.Form == NeutralForm.Unmodeled)
        {
            throw new UnmodeledFieldException(read.Key, Member(field));
        }
        return probe is { } active && active.FieldName == field.Name
            ? MaterializeProbe(active.Value, field, read)
            : Materialize(entry.Neutral, field, $"field '{field.Name}'", read);
    }

    public override Value ReadStatic(FieldReference field)
    {
        if (!table.Statics.TryGetValue(field.Name, out var neutral))
        {
            throw new UnknownExternalException(
                Member(field), $"Static field '{field.Name}' ({Member(field)}) is not in neutral table (\"statics\").");
        }
        if (neutral.Form == NeutralForm.Unmodeled)
        {
            throw new UnmodeledFieldException($"{ownerName(field.DeclaringType)}.{field.Name}", Member(field));
        }
        return Materialize(neutral, field, $"static field '{field.Name}'", read: null);
    }

    public override Value CallExternal(MethodReference method, Value[] arguments)
    {
        var key = ExternalCallKey(method);
        if (!table.ExternalCalls.TryGetValue(key, out var semantics))
        {
            throw new UnknownExternalException(
                key, $"External call {key} ({method.FullName}) is not in neutral table (\"externalCalls\").");
        }
        return ExternalSemantics.Known[semantics](method, arguments);
    }

    private static string Member(FieldReference field) => $"{field.DeclaringType.FullName}::{field.Name}";

    // The table keys fields by name, so a name must mean one field: the first owner type that is
    // seen reading it is the only one allowed.
    private void RequireSingleOwner(FieldReference field)
    {
        if (!ownerByFieldName.TryGetValue(field.Name, out var owner))
        {
            ownerByFieldName.Add(field.Name, field.DeclaringType);
            return;
        }
        if (owner.FullName != field.DeclaringType.FullName)
        {
            throw new InterpreterException(
                $"Field name '{field.Name}' is read from two owner types ({owner.FullName} and {field.DeclaringType.FullName}); "
                + "the neutral table keys fields by name, so its entry would be ambiguous.");
        }
    }

    // A table value as a value of the field's type. The table and the IL must agree: a number for
    // a numeric field (an integer for an integer field), an object form for a reference field, a
    // list form for a List<T> field ("falseList" only for List<bool>).
    private Value Materialize(NeutralValue neutral, FieldReference field, string what, FieldRead? read) => neutral.Form switch
    {
        NeutralForm.Number => Number(neutral.Number, field, what, neutral.ToString()),
        NeutralForm.Object when ClrTypes.KindOf(field.FieldType) == ValueKind.Ref && ListElementType(field) is null =>
            Value.Ref(CachedStub(field, () => new StubObject(what))),
        NeutralForm.EmptyList when ListElementType(field) is not null =>
            Value.Ref(CachedStub(field, () => StubList.Exact(what, []))),
        NeutralForm.FalseList when ListElementType(field)?.MetadataType == MetadataType.Boolean =>
            Value.Ref(CachedStub(field, () => StubList.AllFalse(what, new HashSet<int>(), RecordIndex(read)))),
        _ => throw Mismatch(neutral.ToString(), field, what),
    };

    private Value MaterializeProbe(ProbeValue value, FieldReference field, FieldRead read)
    {
        var what = $"field '{field.Name}' (probe {value.Describe()})";
        return value switch
        {
            NumberProbe number => Number(number.Number, field, what, value.Describe()),
            SingleElementListProbe single when ListElementType(field) is { } element && ClrTypes.KindOf(element) == ValueKind.I4 =>
                Value.Ref(CachedStub(field, () => StubList.Exact(what, [Value.I4(single.Member)]))),
            TrueAtIndexProbe index when ListElementType(field)?.MetadataType == MetadataType.Boolean =>
                Value.Ref(CachedStub(field, () => StubList.AllFalse(what, new HashSet<int> { index.Index }, RecordIndex(read)))),
            _ => throw Mismatch(value.Describe(), field, what),
        };
    }

    private static Value Number(double number, FieldReference field, string what, string shown) => ClrTypes.KindOf(field.FieldType) switch
    {
        ValueKind.I4 when IsIntegral(number, int.MinValue, 2147483648d) => Value.I4((int)number),
        ValueKind.I8 when IsIntegral(number, long.MinValue, 9223372036854775808d) => Value.I8((long)number),
        ValueKind.R4 => Value.R4((float)number),
        ValueKind.R8 => Value.R8(number),
        _ => throw Mismatch(shown, field, what),
    };

    private static Action<int>? RecordIndex(FieldRead? read) => read is null ? null : index => read.Indices.Add(index);

    private object CachedStub(FieldReference field, Func<object> create)
    {
        var key = Member(field);
        if (!stubs.TryGetValue(key, out var stub))
        {
            stub = create();
            stubs.Add(key, stub);
        }
        return stub;
    }

    /// <summary>The element type when the field is a <c>List&lt;T&gt;</c>; otherwise <c>null</c>.</summary>
    public static TypeReference? ListElementType(FieldReference field) =>
        field.FieldType is GenericInstanceType { GenericArguments.Count: 1 } list && list.ElementType.FullName == ListTypeName
            ? list.GenericArguments[0]
            : null;

    private static bool IsIntegral(double number, double minInclusive, double maxExclusive) =>
        number == Math.Floor(number) && number >= minInclusive && number < maxExclusive;

    private static InterpreterException Mismatch(string shown, FieldReference field, string what) =>
        new($"The neutral table gives {what} the value {shown}, which its type {field.FieldType.FullName} cannot hold.");
}
