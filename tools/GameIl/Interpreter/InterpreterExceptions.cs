using System.Globalization;
using Mono.Cecil;
using Mono.Cecil.Cil;

namespace GameIl.Interpreter;

/// <summary>
/// The interpreter cannot produce a value without guessing. The CLI reports it with its type
/// name and exits with <see cref="GameIlException.FailureExitCode"/>.
/// </summary>
public class InterpreterException : GameIlException
{
    private readonly string reason;

    public InterpreterException(string reason)
        : base(reason)
    {
        this.reason = reason;
    }

    /// <summary>The method and IL offset where the problem showed up; set once, by the innermost frame.</summary>
    public string? Location { get; internal set; }

    public override string Message => Location is null ? reason : $"{reason} (at {Location})";

    public static string LocationOf(MethodDefinition method, int offset) =>
        $"{method.FullName} IL_{offset.ToString("X4", CultureInfo.InvariantCulture)}";
}

/// <summary>The method uses an opcode outside the interpreter's opcode set.</summary>
public sealed class UnsupportedOpcodeException : InterpreterException
{
    public UnsupportedOpcodeException(OpCode opcode, MethodDefinition method, int offset)
        : base($"Opcode '{opcode.Name}' is not supported by the interpreter.")
    {
        OpCode = opcode;
        Method = method;
        Offset = offset;
        Location = LocationOf(method, offset);
    }

    public OpCode OpCode { get; }

    public MethodDefinition Method { get; }

    public int Offset { get; }
}

/// <summary>
/// The code reads a field or calls a method of the outside world that the context has no value
/// for. There is deliberately no default value.
/// </summary>
public sealed class UnknownExternalException : InterpreterException
{
    public UnknownExternalException(string member, string reason)
        : base(reason)
    {
        Member = member;
    }

    public UnknownExternalException(string member)
        : this(member, $"{member} is not in neutral table.")
    {
    }

    /// <summary>The field or method, e.g. <c>FxDataManager::secretBonus</c>.</summary>
    public string Member { get; }
}
