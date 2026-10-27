using Mono.Cecil;

namespace GameIl.Interpreter;

/// <summary>
/// The world outside the interpreted code: everything the interpreter cannot compute from the IL
/// of the assembly itself. Calls to methods of the same assembly never come here; the
/// interpreter runs them. An implementation must not invent values: anything it does not know
/// is an <see cref="UnknownExternalException"/>.
/// </summary>
public abstract class Context
{
    /// <summary>The value of an instance field of <paramref name="target"/>, a non-null reference.</summary>
    public abstract Value ReadField(Value target, FieldReference field);

    /// <summary>The value of a static field.</summary>
    public abstract Value ReadStatic(FieldReference field);

    /// <summary>
    /// The result of calling a method of another assembly. <paramref name="arguments"/> starts
    /// with the instance for an instance method. The result is ignored for a void method.
    /// </summary>
    public abstract Value CallExternal(MethodReference method, Value[] arguments);
}
