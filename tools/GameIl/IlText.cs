using System.Globalization;
using System.Text;
using Mono.Cecil;
using Mono.Cecil.Cil;

namespace GameIl;

/// <summary>
/// Plain-text IL listing: a <c>METHOD &lt;full name&gt;</c> header, then one
/// <c>OFFS: opcode operand</c> line per instruction (offset in 4 hex digits). Numbers are
/// always written with the invariant culture, so "2.5" never turns into "2,5".
/// </summary>
public static class IlText
{
    private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;

    public static string Dump(MethodDefinition method)
    {
        if (!method.HasBody)
        {
            throw new GameIlException($"Method has no body: {method.FullName}");
        }

        var text = new StringBuilder();
        text.Append("METHOD ").Append(method.FullName).Append('\n');
        foreach (var instruction in method.Body.Instructions)
        {
            text.Append(instruction.Offset.ToString("X4", Invariant)).Append(": ").Append(instruction.OpCode.Name);
            if (instruction.Operand is { } operand)
            {
                text.Append(' ').Append(FormatOperand(operand));
            }
            text.Append('\n');
        }
        return text.ToString();
    }

    private static string FormatOperand(object operand) => operand switch
    {
        MethodReference method => method.FullName,
        FieldReference field => field.FullName,
        TypeReference type => type.FullName,
        VariableDefinition variable => $"V_{variable.Index.ToString(Invariant)}",
        ParameterDefinition parameter => FormatParameter(parameter),
        Instruction target => Label(target),
        Instruction[] targets => string.Join(",", targets.Select(Label)),
        string literal => Quote(literal),
        IFormattable number => number.ToString(null, Invariant),
        _ => Convert.ToString(operand, Invariant) ?? string.Empty,
    };

    private static string Label(Instruction target) => "IL_" + target.Offset.ToString("X4", Invariant);

    private static string FormatParameter(ParameterDefinition parameter)
    {
        if (parameter.Index < 0)
        {
            return "this";
        }
        return string.IsNullOrEmpty(parameter.Name) ? $"A_{parameter.Index.ToString(Invariant)}" : parameter.Name;
    }

    private static string Quote(string value)
    {
        var quoted = new StringBuilder("\"");
        foreach (var c in value)
        {
            quoted.Append(c switch
            {
                '\\' => "\\\\",
                '"' => "\\\"",
                '\n' => "\\n",
                '\r' => "\\r",
                '\t' => "\\t",
                _ when char.IsControl(c) => $"\\u{(int)c:X4}",
                _ => c.ToString(),
            });
        }
        return quoted.Append('"').ToString();
    }
}
