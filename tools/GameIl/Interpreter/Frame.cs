using Mono.Cecil;

namespace GameIl.Interpreter;

/// <summary>The state of one method activation: arguments, locals and the evaluation stack.</summary>
internal sealed class Frame
{
    private readonly Stack<Value> stack = new();
    private readonly Value[] arguments;
    private readonly Value?[] locals;
    private int finallyDepth;

    public Frame(Execution execution, MethodDefinition method, Value[] arguments, int depth)
    {
        Execution = execution;
        Method = method;
        Depth = depth;
        this.arguments = arguments;
        locals = new Value?[method.Body.Variables.Count];
    }

    public Execution Execution { get; }

    public MethodDefinition Method { get; }

    /// <summary>0 for the method <see cref="IlInterpreter.Invoke"/> was given, +1 per nested call.</summary>
    public int Depth { get; }

    public bool HasReturned { get; private set; }

    /// <summary>The returned value; <c>null</c> for a void method.</summary>
    public Value? Result { get; private set; }

    public void Push(Value value) => stack.Push(value);

    public Value Pop() =>
        stack.Count > 0 ? stack.Pop() : throw new InterpreterException("Evaluation stack underflow.");

    /// <summary>Pops <paramref name="count"/> values and returns them in push order.</summary>
    public Value[] PopMany(int count)
    {
        var values = new Value[count];
        for (var i = count - 1; i >= 0; i--)
        {
            values[i] = Pop();
        }
        return values;
    }

    /// <summary>Argument by slot; slot 0 is <c>this</c> for an instance method.</summary>
    public Value Argument(int slot) =>
        slot >= 0 && slot < arguments.Length
            ? arguments[slot]
            : throw new InterpreterException($"Argument slot {slot} does not exist ({arguments.Length} arguments).");

    public int ArgumentSlot(ParameterDefinition parameter) =>
        parameter == Method.Body.ThisParameter ? 0 : parameter.Index + (Method.HasThis ? 1 : 0);

    /// <summary>A local's value; a local read before any store holds its type's zero (locals are zero-initialised).</summary>
    public Value LoadLocal(int index) => locals[RequireLocal(index)] ?? ClrTypes.ZeroOf(Method.Body.Variables[index].VariableType);

    public void StoreLocal(int index, Value value)
    {
        var variable = Method.Body.Variables[RequireLocal(index)];
        locals[index] = ClrTypes.Coerce(value, variable.VariableType, $"Local V_{index}");
    }

    /// <summary>Whether a finally handler run by <see cref="Execution.Leave"/> is executing.</summary>
    public bool InFinally => finallyDepth > 0;

    public void Return(Value? result)
    {
        if (stack.Count != 0)
        {
            throw new InterpreterException($"ret leaves {stack.Count} value(s) on the evaluation stack.");
        }
        Result = result;
        HasReturned = true;
    }

    /// <summary>leave empties the evaluation stack (ECMA-335 III.3.46).</summary>
    public void ClearStack() => stack.Clear();

    /// <summary>Marks the start of a finally handler run by <see cref="Execution.Leave"/>.</summary>
    public void BeginFinally() => finallyDepth++;

    /// <summary>endfinally: the innermost running finally handler is done.</summary>
    public void EndFinally()
    {
        if (finallyDepth == 0)
        {
            throw new InterpreterException("endfinally outside a finally handler.");
        }
        finallyDepth--;
        FinallyEnded = true;
    }

    /// <summary>Set by endfinally; read and reset by the loop running the handler.</summary>
    public bool FinallyEnded { get; set; }

    private int RequireLocal(int index) =>
        index >= 0 && index < locals.Length
            ? index
            : throw new InterpreterException($"Local V_{index} does not exist ({locals.Length} locals).");
}
