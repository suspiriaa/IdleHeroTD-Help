using GameIl.Interpreter;
using Mono.Cecil;

namespace GameIl;

/// <summary>
/// What a call into another assembly evaluates to, for one <c>externalCalls</c> semantics name.
/// <paramref name="arguments"/> starts with the instance for an instance method. The interpreter
/// coerces the result to the method's declared return type and drops it for a void method.
/// </summary>
public delegate Value ExternalCallSemantics(MethodReference method, Value[] arguments);

/// <summary>
/// The semantics the neutral table may name in <c>externalCalls</c>. Each one is the exact
/// behaviour of the BCL/Unity/ACTk method it is meant for, restricted to the values the neutral
/// context produces; anything else (a wrong argument count, a value that is not a list) is an
/// error, never a default.
/// </summary>
public static class ExternalSemantics
{
    public static readonly IReadOnlyDictionary<string, ExternalCallSemantics> Known = new Dictionary<string, ExternalCallSemantics>
    {
        // UnityEngine.Object's == / != with real (C#) null semantics: the stubs are never destroyed objects.
        ["referenceInequality"] = (method, args) => Bool(!ReferenceEquals(Reference(method, args, 0, 2), Reference(method, args, 1, 2))),
        ["referenceEquality"] = (method, args) => Bool(ReferenceEquals(Reference(method, args, 0, 2), Reference(method, args, 1, 2))),
        // A call made only for its side effect outside the game state (e.g. Debug.Log); only for void methods.
        ["noop"] = Noop,
        // A conversion that keeps the value (ObscuredInt's op_Implicit: the interpreter holds an ObscuredInt as its int).
        ["identity"] = (method, args) => Argument(method, args, 0, 1),
        ["listContains"] = (method, args) => Bool(List(method, args, 2).Elements.Any(element => element.IsIdenticalTo(args[1]))),
        ["listGetItem"] = (method, args) => List(method, args, 2).GetItem(args[1].AsI4),
        ["listCount"] = (method, args) => Value.I4(List(method, args, 1).Elements.Count),
        ["listGetEnumerator"] = (method, args) => Value.Ref(new ListEnumerator(List(method, args, 1))),
        ["enumeratorMoveNext"] = (method, args) => Bool(Enumerator(method, args).MoveNext()),
        ["enumeratorCurrent"] = (method, args) => Enumerator(method, args).Current,
        // UnityEngine.Mathf.Ceil/Floor: (float)Math.Ceiling/Floor(f); the result is exact in float32.
        ["ceil"] = (method, args) => Value.R8(Math.Ceiling(Float(method, args))),
        ["floor"] = (method, args) => Value.R8(Math.Floor(Float(method, args))),
    };

    private static Value Noop(MethodReference method, Value[] args)
    {
        if (method.ReturnType.MetadataType != MetadataType.Void)
        {
            throw new InterpreterException($"The semantics \"noop\" is for void methods; {method.FullName} returns a value.");
        }
        return Value.Null;
    }

    private static Value Bool(bool value) => Value.I4(value ? 1 : 0);

    private static Value Argument(MethodReference method, Value[] args, int index, int count)
    {
        if (args.Length != count)
        {
            throw new InterpreterException($"{method.FullName} received {args.Length} argument(s); its semantics expects {count}.");
        }
        return args[index];
    }

    private static object? Reference(MethodReference method, Value[] args, int index, int count)
    {
        var value = Argument(method, args, index, count);
        return value.Kind == ValueKind.Ref
            ? value.AsRef
            : throw new InterpreterException($"{method.FullName} expects references, got {value}.");
    }

    private static StubList List(MethodReference method, Value[] args, int count) =>
        Reference(method, args, 0, count) as StubList
            ?? throw new InterpreterException($"{method.FullName} is called on {args[0]}, which is not a list of the neutral context.");

    private static ListEnumerator Enumerator(MethodReference method, Value[] args) =>
        Reference(method, args, 0, 1) as ListEnumerator
            ?? throw new InterpreterException($"{method.FullName} is called on {args[0]}, which is not a list enumerator.");

    private static double Float(MethodReference method, Value[] args)
    {
        var value = Argument(method, args, 0, 1);
        return value.IsFloat ? value.AsDouble : throw new InterpreterException($"{method.FullName} expects a float, got {value}.");
    }
}
