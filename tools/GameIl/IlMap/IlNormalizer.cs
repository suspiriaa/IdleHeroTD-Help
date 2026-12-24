using System.Globalization;
using System.Text;
using Mono.Cecil;
using Mono.Cecil.Cil;

namespace GameIl;

/// <summary>
/// How one build writes the names that change between builds. <see cref="TypeName"/> gives the name
/// for a renamed type and <see cref="MethodName"/> the full <c>Type::name</c> (new build names) for
/// a method with a volatile name, or null when the type or method is not mapped yet (written
/// <c>?T</c> / <c>Type::?M</c>). A mapped method keeps its new class even where that class itself is
/// not mapped, so two unmapped classes' methods of the same short name never read alike.
/// <see cref="FieldToken"/> tells an obfuscated field from its siblings when il-map knows which
/// field it is in the other build (<see cref="FieldMatch"/>): <c>?F2</c> by place, <c>?F=hca</c> by vote.
/// </summary>
public sealed record BuildNaming(
    Func<TypeDefinition, string?> TypeName,
    Func<MethodDefinition, string?> MethodName,
    Func<FieldDefinition, string?>? FieldToken = null)
{
    /// <summary>Nothing is mapped: every renamed type is <c>?T</c>, every volatile method name <c>?M</c>.</summary>
    public static BuildNaming None { get; } = new(_ => null, _ => null);
}

/// <summary>
/// Writes method bodies so that two builds of the same code read the same. Opcodes, constants,
/// strings, branch targets and readable names stay; a renamed type is written with its mapped
/// (new build) name or <c>?T</c>; an obfuscated field becomes <c>Type::?F:fieldType</c>; a called
/// method with a volatile name is written with its mapped name or <c>?M</c>, its signature kept.
/// One line per instruction in the <see cref="IlText"/> notation (opcode names, <c>IL_XXXX</c>
/// labels, invariant numbers, the same string quoting), without the offset column; then a
/// <c>.locals</c> line and one <c>.try</c> line per exception handler.
/// </summary>
public sealed class IlNormalizer
{
    private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;

    private readonly BuildNaming naming;
    private readonly Dictionary<TypeDefinition, string> definedNames = new();

    public IlNormalizer(BuildNaming naming)
    {
        this.naming = naming;
    }

    public string Type(TypeReference type) => type switch
    {
        GenericParameter parameter =>
            (parameter.Type == GenericParameterType.Method ? "!!" : "!") + parameter.Position.ToString(Invariant),
        ArrayType array => $"{Type(array.ElementType)}[{new string(',', Math.Max(array.Rank - 1, 0))}]",
        ByReferenceType reference => Type(reference.ElementType) + "&",
        PointerType pointer => Type(pointer.ElementType) + "*",
        PinnedType pinned => Type(pinned.ElementType) + " pinned",
        RequiredModifierType modifier => $"{Type(modifier.ElementType)} modreq({Type(modifier.ModifierType)})",
        OptionalModifierType modifier => $"{Type(modifier.ElementType)} modopt({Type(modifier.ModifierType)})",
        GenericInstanceType generic => $"{Type(generic.ElementType)}<{string.Join(",", generic.GenericArguments.Select(Type))}>",
        TypeDefinition definition => Defined(definition),
        _ => type.FullName,
    };

    /// <summary>
    /// <c>static|instance ReturnType(ParameterTypes)</c>, without the name; for an explicit
    /// implementation, the methods it implements (<c>IEnumerator.Reset</c> and <c>IDisposable.Dispose</c>
    /// can have the same body).
    /// </summary>
    public string Signature(MethodReference method)
    {
        var signature = $"{(method.HasThis ? "instance" : "static")} {Type(method.ReturnType)}({Parameters(method)})";
        if (method is not MethodDefinition { HasOverrides: true } definition)
        {
            return signature;
        }
        var implemented = definition.Overrides.Select(CalleeName).Order(StringComparer.Ordinal);
        return $"{signature} overrides {string.Join(",", implemented)}";
    }

    public string[] Body(MethodDefinition method)
    {
        var body = method.Body;
        var lines = new List<string>(body.Instructions.Count + 1 + body.ExceptionHandlers.Count);
        foreach (var instruction in body.Instructions)
        {
            lines.Add(instruction.Operand is { } operand
                ? $"{instruction.OpCode.Name} {Operand(operand)}"
                : instruction.OpCode.Name);
        }
        if (body.HasVariables)
        {
            lines.Add(".locals " + string.Join(",", body.Variables.Select(variable => Type(variable.VariableType))));
        }
        lines.AddRange(body.ExceptionHandlers.Select(Handler));
        return lines.ToArray();
    }

    private string Defined(TypeDefinition type)
    {
        if (!definedNames.TryGetValue(type, out var name))
        {
            name = ObfuscatedNames.IsRenamed(type) ? naming.TypeName(type) ?? ObfuscatedNames.UnknownType : type.FullName;
            definedNames[type] = name;
        }
        return name;
    }

    private string Parameters(IMethodSignature method) =>
        string.Join(",", method.Parameters.Select(parameter => Type(parameter.ParameterType)));

    private string Operand(object operand) => operand switch
    {
        MethodReference method => MethodOperand(method),
        FieldReference field => FieldOperand(field),
        TypeReference type => Type(type),
        VariableDefinition variable => "V_" + variable.Index.ToString(Invariant),
        // Parameters by position: the obfuscator renames them too.
        ParameterDefinition parameter => parameter.Index < 0 ? "this" : "A_" + parameter.Index.ToString(Invariant),
        Instruction target => Label(target),
        Instruction[] targets => string.Join(",", targets.Select(Label)),
        string literal => Quote(literal),
        CallSite site => $"{Type(site.ReturnType)}({Parameters(site)})",
        IFormattable number => number.ToString(null, Invariant),
        _ => Convert.ToString(operand, Invariant) ?? string.Empty,
    };

    private string MethodOperand(MethodReference method)
    {
        if (method is GenericInstanceMethod generic)
        {
            return $"{MethodOperand(generic.ElementMethod)}<{string.Join(",", generic.GenericArguments.Select(Type))}>";
        }

        var instance = method.HasThis ? "instance " : string.Empty;
        return $"{instance}{Type(method.ReturnType)} {CalleeName(method)}({Parameters(method)})";
    }

    /// <summary>
    /// <c>Type::name</c> of a called method: a mapped method with a volatile name by its full new name,
    /// an unmapped one as <c>Type::?M</c>, any other by its own name.
    /// </summary>
    private string CalleeName(MethodReference method)
    {
        if (method is MethodDefinition definition && ObfuscatedNames.IsVolatileMember(definition.Name))
        {
            return naming.MethodName(definition) ?? $"{Type(method.DeclaringType)}::{ObfuscatedNames.UnknownMethod}";
        }
        return $"{Type(method.DeclaringType)}::{method.Name}";
    }

    /// <summary>Whether normalised lines read or write an obfuscated field whose place is unknown (<c>Type::?F:fieldType</c>).</summary>
    public static bool ReadsUnplacedField(IEnumerable<string> lines) =>
        lines.Any(line => line.Contains(UnplacedFieldMarker, StringComparison.Ordinal));

    private const string UnplacedFieldMarker = "::" + ObfuscatedNames.UnknownField + ":";

    private string FieldOperand(FieldReference field)
    {
        if (field is FieldDefinition definition && ObfuscatedNames.IsObfuscated(field.Name))
        {
            var token = naming.FieldToken?.Invoke(definition);
            return $"{Type(field.DeclaringType)}::{ObfuscatedNames.UnknownField}{token}:{Type(field.FieldType)}";
        }
        var name = field is FieldDefinition ? ObfuscatedNames.StableMemberName(field.Name, ObfuscatedNames.UnknownField) : field.Name;
        return $"{Type(field.FieldType)} {Type(field.DeclaringType)}::{name}";
    }

    private string Handler(ExceptionHandler handler)
    {
        var catchType = handler.CatchType is null ? "-" : Type(handler.CatchType);
        var filter = handler.FilterStart is null ? "-" : Label(handler.FilterStart);
        return $".try {Label(handler.TryStart)} {Label(handler.TryEnd)} {handler.HandlerType} "
            + $"{Label(handler.HandlerStart)} {Label(handler.HandlerEnd)} {catchType} {filter}";
    }

    // A handler that runs to the end of the method has no end instruction.
    private static string Label(Instruction? target) =>
        target is null ? "end" : "IL_" + target.Offset.ToString("X4", Invariant);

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
