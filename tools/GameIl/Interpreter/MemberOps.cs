using Mono.Cecil;
using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>Field loads, calls and return.</summary>
internal static class MemberOps
{
    public static void Register(IDictionary<Code, OpcodeHandler> table)
    {
        table.Add(Code.Ldfld, LoadField);
        table.Add(Code.Ldsfld, LoadStaticField);
        table.Add(Code.Call, (frame, instruction) => Call(frame, instruction, isVirtual: false));
        table.Add(Code.Callvirt, (frame, instruction) => Call(frame, instruction, isVirtual: true));
        table.Add(Code.Constrained, ConstrainedPrefix);
        table.Add(Code.Ret, Return);
    }

    // Every object the interpreter sees is a stub of the game's world, so its fields come from the context.
    private static Instruction? LoadField(Frame frame, Instruction instruction)
    {
        var field = Operands.Of<FieldReference>(instruction);
        var target = frame.Pop();
        if (target.Kind != ValueKind.Ref)
        {
            throw new InterpreterException($"ldfld {field.FullName} on {target}: fields of value types on the stack are not supported.");
        }
        if (target.AsRef is null)
        {
            throw new InterpreterException($"ldfld {field.FullName} on null (the game would throw NullReferenceException).");
        }
        frame.Push(frame.Execution.Context.ReadField(target, field));
        return instruction.Next;
    }

    private static Instruction? LoadStaticField(Frame frame, Instruction instruction)
    {
        frame.Push(frame.Execution.Context.ReadStatic(Operands.Of<FieldReference>(instruction)));
        return instruction.Next;
    }

    // callvirt is call plus a null check on the instance and virtual dispatch. The interpreter
    // never knows the runtime type of a stub, so it only interprets a callvirt into the assembly
    // when the target cannot be overridden; calls into other assemblies go to the context.
    private static Instruction? Call(Frame frame, Instruction instruction, bool isVirtual)
    {
        var target = Operands.Of<MethodReference>(instruction);
        var arguments = frame.PopMany(target.Parameters.Count + (target.HasThis ? 1 : 0));
        if (isVirtual)
        {
            RequireInstance(target, arguments);
            RequireNoOverride(target);
        }

        var result = frame.Execution.Dispatch(target, arguments, frame.Depth + 1);
        if (target.ReturnType.MetadataType != MetadataType.Void)
        {
            frame.Push(result ?? throw new InterpreterException($"{target.FullName} returned no value."));
        }
        return instruction.Next;
    }

    private static void RequireInstance(MethodReference target, Value[] arguments)
    {
        if (!target.HasThis)
        {
            throw new InterpreterException($"callvirt {target.FullName}: the target is static.");
        }
        if (arguments[0].Kind != ValueKind.Ref || arguments[0].AsRef is null)
        {
            throw new InterpreterException($"callvirt {target.FullName} on {arguments[0]} (the game would throw NullReferenceException).");
        }
    }

    private static void RequireNoOverride(MethodReference target)
    {
        if (target is MethodDefinition { IsVirtual: true, IsFinal: false, DeclaringType.IsSealed: false } method)
        {
            throw new InterpreterException(
                $"callvirt {method.FullName} may dispatch to an override; the runtime type of a stub is unknown.");
        }
    }

    // "constrained. T" only prefixes a callvirt whose instance is the address of a T. The
    // interpreter's addresses are references to context-owned objects (ClrTypes.IsHeldByReference),
    // so the callvirt that follows goes to the context like any call into another assembly.
    private static Instruction? ConstrainedPrefix(Frame frame, Instruction instruction)
    {
        var constraint = Operands.Of<TypeReference>(instruction);
        if (instruction.Next?.OpCode.Code != Code.Callvirt || !ClrTypes.IsHeldByReference(constraint))
        {
            throw new InterpreterException(
                $"constrained. {constraint.FullName} is only modelled before a callvirt on a struct held by reference.");
        }
        return instruction.Next;
    }

    private static Instruction? Return(Frame frame, Instruction instruction)
    {
        // Checked first: in a finally block the stack holds no return value to pop.
        if (frame.InFinally)
        {
            throw new InterpreterException("ret inside a finally handler is invalid IL.");
        }
        var method = frame.Method;
        var result = method.ReturnType.MetadataType == MetadataType.Void
            ? (Value?)null
            : ClrTypes.Coerce(frame.Pop(), method.ReturnType, $"The return value of {method.FullName}");
        frame.Return(result);
        return null;
    }
}
