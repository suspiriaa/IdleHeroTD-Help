using Mono.Cecil;

namespace GameIl.Interpreter;

/// <summary>How declared types (of locals, parameters, fields, return values) map to value kinds.</summary>
internal static class ClrTypes
{
    // Anti-cheat wrappers (ACTk) of other assemblies whose value is the scalar they hide. The
    // game converts them with op_Implicit, which the neutral table maps to identity.
    private static readonly IReadOnlyDictionary<string, ValueKind> ScalarWrapperStructs = new Dictionary<string, ValueKind>
    {
        ["CodeStage.AntiCheat.ObscuredTypes.ObscuredInt"] = ValueKind.I4,
    };

    // Structs of other assemblies held as a reference to a context-owned object (e.g. the
    // enumerator a foreach over a List<T> keeps in a local). The code only reaches them through
    // the local's address (ldloca) and calls into their assembly, so one shared object behaves
    // like the struct in its local.
    private static readonly IReadOnlySet<string> StructsHeldByReference = new HashSet<string>
    {
        "System.Collections.Generic.List`1/Enumerator",
    };

    /// <summary>
    /// The kind a value of <paramref name="type"/> has on the evaluation stack. Small integers,
    /// booleans and chars widen to int32; enums of this assembly use their underlying type;
    /// <c>ObscuredInt</c> is the int32 it hides; a <c>List&lt;T&gt;.Enumerator</c> is a reference.
    /// Other value types (structs, enums of other assemblies) have no value model.
    /// </summary>
    public static ValueKind KindOf(TypeReference type) => type.MetadataType switch
    {
        MetadataType.Boolean or MetadataType.Char
            or MetadataType.SByte or MetadataType.Byte
            or MetadataType.Int16 or MetadataType.UInt16
            or MetadataType.Int32 or MetadataType.UInt32 => ValueKind.I4,
        MetadataType.Int64 or MetadataType.UInt64 => ValueKind.I8,
        MetadataType.Single => ValueKind.R4,
        MetadataType.Double => ValueKind.R8,
        MetadataType.String or MetadataType.Object or MetadataType.Class or MetadataType.Array => ValueKind.Ref,
        MetadataType.GenericInstance when !type.IsValueType => ValueKind.Ref,
        _ when IsHeldByReference(type) => ValueKind.Ref,
        _ when ScalarWrapperStructs.TryGetValue(type.FullName, out var wrapped) => wrapped,
        MetadataType.ValueType when LocalEnum(type) is { } enumType => KindOf(UnderlyingType(enumType)),
        _ => throw new InterpreterException($"The interpreter has no value model for type {type.FullName}."),
    };

    /// <summary>
    /// The enum definition <paramref name="type"/> names when it is an enum of the module it is
    /// referenced from; <c>null</c> otherwise (other assemblies are never loaded).
    /// </summary>
    public static TypeDefinition? LocalEnum(TypeReference type)
    {
        var definition = type as TypeDefinition
            ?? (type.Module is { } module && type.Scope == module && !type.IsGenericParameter ? type.Resolve() : null);
        return definition is { IsEnum: true } ? definition : null;
    }

    /// <summary>Whether a value of this struct type is modelled as a reference to a context-owned object (so ldloca can address it).</summary>
    public static bool IsHeldByReference(TypeReference type) =>
        type.IsValueType && StructsHeldByReference.Contains(type.GetElementType().FullName);

    /// <summary>The zero value of a type: what an unassigned local holds.</summary>
    public static Value ZeroOf(TypeReference type) => KindOf(type) switch
    {
        ValueKind.I4 => Value.I4(0),
        ValueKind.I8 => Value.I8(0),
        ValueKind.R4 => Value.R4(0f),
        ValueKind.R8 => Value.R8(0d),
        _ => Value.Null,
    };

    /// <summary>
    /// Checks that <paramref name="value"/> can be stored as <paramref name="type"/> (a local, an
    /// argument, a return value). A float stored as float32 is rounded to float32 and vice versa
    /// (ECMA-335 III.1.1.1); any other mismatch is an error. Narrowing an int32 to a smaller
    /// integer type is not modelled: compiled C# always narrows explicitly with conv.*.
    /// </summary>
    public static Value Coerce(Value value, TypeReference type, string what)
    {
        var kind = KindOf(type);
        if (value.Kind == kind)
        {
            return value;
        }
        return (kind, value.Kind) switch
        {
            (ValueKind.R4, ValueKind.R8) => Value.R4((float)value.AsR8),
            (ValueKind.R8, ValueKind.R4) => Value.R8(value.AsR4),
            _ => throw new InterpreterException($"{what} has type {type.FullName} but receives {value}."),
        };
    }

    /// <summary>
    /// The declared return type of a method reference with the generic parameters of its
    /// declaring type substituted: <c>List`1&lt;bool&gt;::get_Item</c> returns <c>bool</c>, not <c>!0</c>.
    /// </summary>
    public static TypeReference ReturnTypeOf(MethodReference method)
    {
        var returnType = method.ReturnType;
        if (returnType is GenericParameter { Type: GenericParameterType.Type } parameter
            && method.DeclaringType is GenericInstanceType declaring
            && parameter.Position < declaring.GenericArguments.Count)
        {
            return declaring.GenericArguments[parameter.Position];
        }
        if (returnType.ContainsGenericParameter && !IsHeldByReference(returnType))
        {
            throw new InterpreterException($"Cannot resolve the generic return type {returnType.FullName} of {method.FullName}.");
        }
        return returnType;
    }

    private static TypeReference UnderlyingType(TypeDefinition enumType) =>
        enumType.Fields.FirstOrDefault(field => !field.IsStatic)?.FieldType
            ?? throw new InterpreterException($"Enum {enumType.FullName} has no underlying value field.");
}
