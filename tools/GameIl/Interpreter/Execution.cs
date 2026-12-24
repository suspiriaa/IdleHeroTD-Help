using Mono.Cecil;
using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>
/// One <see cref="IlInterpreter.Invoke"/>: runs method bodies instruction by instruction with
/// their real control flow, interprets calls into the same module recursively and hands
/// everything else to the <see cref="Interpreter.Context"/>.
/// </summary>
internal sealed class Execution
{
    private readonly ModuleDefinition module;
    private int instructionsLeft = IlInterpreter.MaxInstructions;

    public Execution(ModuleDefinition module, Context context)
    {
        this.module = module;
        Context = context;
    }

    public Context Context { get; }

    /// <summary>Interprets a method of the module; returns <c>null</c> for a void method.</summary>
    public Value? Call(MethodDefinition method, Value[] arguments, int depth)
    {
        if (depth > IlInterpreter.MaxCallDepth)
        {
            throw new InterpreterException(
                $"Call depth limit ({IlInterpreter.MaxCallDepth}) exceeded entering {method.FullName}; runaway recursion.");
        }
        RequireInterpretable(method);

        var frame = new Frame(this, method, Bind(method, arguments), depth);
        var instruction = method.Body.Instructions.FirstOrDefault();
        while (instruction is not null)
        {
            instruction = Step(frame, instruction);
        }
        if (!frame.HasReturned)
        {
            throw new InterpreterException($"{method.FullName} ran past its last instruction without ret.");
        }
        return frame.Result;
    }

    /// <summary>A call instruction's target: the module's own methods are interpreted, the rest go to the context.</summary>
    public Value? Dispatch(MethodReference target, Value[] arguments, int depth)
    {
        if (target is MethodDefinition local && local.Module == module)
        {
            return Call(local, arguments, depth);
        }
        if (target.DeclaringType.Scope == module)
        {
            throw new InterpreterException($"Calls to generic instantiations in the assembly are not supported: {target.FullName}.");
        }

        var result = Context.CallExternal(target, arguments);
        return target.ReturnType.MetadataType == MetadataType.Void
            ? null
            : ClrTypes.Coerce(result, ClrTypes.ReturnTypeOf(target), $"The result of {target.FullName}");
    }

    /// <summary>
    /// leave: empties the stack, runs the finally handler of every try block that contains the
    /// leave instruction but not its target (Cecil lists handlers innermost first, as ECMA-335
    /// requires), then continues at the target.
    /// </summary>
    public Instruction Leave(Frame frame, Instruction leave, Instruction target)
    {
        frame.ClearStack();
        foreach (var handler in frame.Method.Body.ExceptionHandlers)
        {
            if (handler.HandlerType == ExceptionHandlerType.Finally
                && Encloses(handler.TryStart, handler.TryEnd, leave)
                && !Encloses(handler.TryStart, handler.TryEnd, target))
            {
                RunFinally(frame, handler);
            }
        }
        return target;
    }

    private void RunFinally(Frame frame, ExceptionHandler handler)
    {
        frame.BeginFinally();
        var instruction = handler.HandlerStart;
        while (true)
        {
            var next = Step(frame, instruction);
            if (frame.FinallyEnded)
            {
                frame.FinallyEnded = false;
                return;
            }
            if (next is null || !Encloses(handler.HandlerStart, handler.HandlerEnd, next))
            {
                throw new InterpreterException(
                    $"Control left the finally handler at IL_{handler.HandlerStart.Offset:X4} of {frame.Method.FullName} without endfinally.");
            }
            instruction = next;
        }
    }

    // Whether instruction lies in [start, end); a null end is the end of the method body.
    private static bool Encloses(Instruction start, Instruction? end, Instruction instruction) =>
        instruction.Offset >= start.Offset && (end is null || instruction.Offset < end.Offset);

    private Instruction? Step(Frame frame, Instruction instruction)
    {
        if (--instructionsLeft < 0)
        {
            throw new InterpreterException(
                $"Instruction budget ({IlInterpreter.MaxInstructions}) exhausted; the code does not terminate.");
        }
        if (!OpcodeTable.TryGet(instruction.OpCode.Code, out var handler))
        {
            throw new UnsupportedOpcodeException(instruction.OpCode, frame.Method, instruction.Offset);
        }

        try
        {
            return handler(frame, instruction);
        }
        catch (InterpreterException error) when (error.Location is null)
        {
            error.Location = InterpreterException.LocationOf(frame.Method, instruction.Offset);
            throw;
        }
    }

    private static void RequireInterpretable(MethodDefinition method)
    {
        if (!method.HasBody)
        {
            throw new InterpreterException($"{method.FullName} has no IL body (abstract, extern or runtime-implemented).");
        }
        if (method.HasGenericParameters || method.DeclaringType.HasGenericParameters)
        {
            throw new InterpreterException($"Generic methods are not supported: {method.FullName}.");
        }
    }

    // Checks the argument count and stores each argument as its parameter's type.
    private static Value[] Bind(MethodDefinition method, Value[] arguments)
    {
        var thisSlots = method.HasThis ? 1 : 0;
        if (arguments.Length != method.Parameters.Count + thisSlots)
        {
            throw new InterpreterException(
                $"{method.FullName} takes {method.Parameters.Count + thisSlots} argument(s), got {arguments.Length}.");
        }
        if (method.HasThis && arguments[0].Kind != ValueKind.Ref)
        {
            throw new InterpreterException($"'this' of {method.FullName} must be a reference, got {arguments[0]}.");
        }

        var bound = (Value[])arguments.Clone();
        foreach (var parameter in method.Parameters)
        {
            var slot = parameter.Index + thisSlots;
            bound[slot] = ClrTypes.Coerce(arguments[slot], parameter.ParameterType, $"Parameter '{parameter.Name}' of {method.FullName}");
        }
        return bound;
    }
}
