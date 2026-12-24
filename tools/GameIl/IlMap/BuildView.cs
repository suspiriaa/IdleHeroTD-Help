using Mono.Cecil;
using Mono.Cecil.Cil;

namespace GameIl;

/// <summary>
/// One build of the game's assembly as il-map sees it: its types, its methods with a body, who
/// calls whom, and the <c>Type::name</c> names the output uses. A build that defines generic types
/// or methods is refused: calls into them are references il-map does not follow, so a changed
/// generic callee would go unseen.
/// </summary>
public sealed class BuildView
{
    private readonly Dictionary<string, TypeDefinition> typesByName;
    private readonly Dictionary<MethodDefinition, List<MethodDefinition>> overriders;
    private readonly Dictionary<MethodDefinition, int> callSites = new();
    private readonly Dictionary<FieldDefinition, int> fieldUses = new();
    private readonly Dictionary<MethodDefinition, IReadOnlyList<MethodDefinition>> callees;

    private BuildView(GameAssembly assembly)
    {
        Assembly = assembly;
        Types = assembly.AllTypes().ToList();
        RefuseGenerics(assembly.Path, Types);
        Methods = Types.SelectMany(type => type.Methods).Where(method => method.HasBody).ToList();
        typesByName = IndexByName(assembly.Path, Types);
        overriders = FindOverriders(Types);
        callees = Methods.ToDictionary(method => method, ReadCallees);
    }

    public GameAssembly Assembly { get; }

    /// <summary>Every type, nested types included, in metadata order.</summary>
    public IReadOnlyList<TypeDefinition> Types { get; }

    /// <summary>Every method that has a body.</summary>
    public IReadOnlyList<MethodDefinition> Methods { get; }

    public static BuildView Load(GameAssembly assembly) => new(assembly);

    public TypeDefinition? FindType(string fullName) => typesByName.GetValueOrDefault(fullName);

    /// <summary>The one top-level namespaced type of that short name (BigDouble), or null when there is none or several.</summary>
    public TypeDefinition? FindTypeBySimpleName(string name)
    {
        var matches = Types.Where(type => !type.IsNested && type.Namespace.Length > 0 && type.Name == name).Take(2).ToList();
        return matches.Count == 1 ? matches[0] : null;
    }

    /// <summary>Instructions in other methods that call or load <paramref name="method"/>.</summary>
    public int CallSites(MethodDefinition method) => callSites.GetValueOrDefault(method);

    /// <summary>Instructions anywhere that read, write or load the address of <paramref name="field"/>.</summary>
    public int FieldUses(FieldDefinition field) => fieldUses.GetValueOrDefault(field);

    /// <summary>
    /// Whether the game reaches the method: an instruction elsewhere refers to it, or it overrides or
    /// implements another method and is reached through that one. The obfuscator's unused clones are
    /// neither.
    /// </summary>
    public bool IsCalled(MethodDefinition method) =>
        CallSites(method) > 0 || method.HasOverrides || (method.IsVirtual && !method.IsNewSlot);

    /// <summary>
    /// The methods of this build (with a body) that <paramref name="method"/> runs, itself excluded:
    /// the methods it calls or loads, every override of a virtual one, and the static constructor of
    /// each class whose static fields it uses (where their first values come from).
    /// </summary>
    public IReadOnlyList<MethodDefinition> Callees(MethodDefinition method) =>
        callees.TryGetValue(method, out var list) ? list : Array.Empty<MethodDefinition>();

    /// <summary><c>Type::name</c>, or <see cref="OverloadKey"/> when the type has overloads of that name.</summary>
    public static string Key(MethodDefinition method) =>
        method.DeclaringType.Methods.Count(other => other.Name == method.Name) > 1 ? OverloadKey(method) : NameKey(method);

    public static string NameKey(MethodDefinition method) => $"{method.DeclaringType.FullName}::{method.Name}";

    /// <summary>
    /// <c>Type::name(parameter types)</c>; when another overload has the same parameters (legal in IL),
    /// the return type follows: <c>Type::name(parameter types):ReturnType</c>.
    /// </summary>
    public static string OverloadKey(MethodDefinition method)
    {
        var key = $"{NameKey(method)}({ParameterList(method)})";
        var twins = method.DeclaringType.Methods.Count(other => other.Name == method.Name && ParameterList(other) == ParameterList(method));
        return twins > 1 ? $"{key}:{method.ReturnType.FullName}" : key;
    }

    public static string Key(FieldDefinition field) => $"{field.DeclaringType.FullName}::{field.Name}";

    private static string ParameterList(MethodDefinition method) =>
        string.Join(",", method.Parameters.Select(parameter => parameter.ParameterType.FullName));

    private static void RefuseGenerics(string path, IEnumerable<TypeDefinition> types)
    {
        var generic = types.FirstOrDefault(type => type.HasGenericParameters || type.Methods.Any(method => method.HasGenericParameters));
        if (generic is not null)
        {
            throw new GameIlException(
                $"{path} defines generic types or methods (first in {generic.FullName}); il-map does not follow calls into them.");
        }
    }

    private static Dictionary<string, TypeDefinition> IndexByName(string path, IEnumerable<TypeDefinition> types)
    {
        var byName = new Dictionary<string, TypeDefinition>(StringComparer.Ordinal);
        foreach (var type in types)
        {
            if (!byName.TryAdd(type.FullName, type))
            {
                throw new GameIlException($"{path} has two types named {type.FullName}.");
            }
        }
        return byName;
    }

    // Base method → the methods that override or implement it, through the class chain or explicitly.
    private static Dictionary<MethodDefinition, List<MethodDefinition>> FindOverriders(IEnumerable<TypeDefinition> types)
    {
        var found = new Dictionary<MethodDefinition, List<MethodDefinition>>();
        foreach (var method in types.SelectMany(type => type.Methods).Where(method => method.IsVirtual))
        {
            var bases = method.Overrides.OfType<MethodDefinition>().ToList();
            if (!method.IsNewSlot && OverriddenInChain(method) is { } inherited)
            {
                bases.Add(inherited);
            }
            foreach (var overridden in bases)
            {
                (found.TryGetValue(overridden, out var list) ? list : found[overridden] = new()).Add(method);
            }
        }
        return found;
    }

    private static MethodDefinition? OverriddenInChain(MethodDefinition method)
    {
        for (var type = method.DeclaringType.BaseType as TypeDefinition; type is not null; type = type.BaseType as TypeDefinition)
        {
            var match = type.Methods.FirstOrDefault(other => other.IsVirtual && other.Name == method.Name
                && ParameterList(other) == ParameterList(method));
            if (match is not null)
            {
                return match;
            }
        }
        return null;
    }

    private IReadOnlyList<MethodDefinition> ReadCallees(MethodDefinition caller)
    {
        var found = new List<MethodDefinition>();
        var seen = new HashSet<MethodDefinition> { caller };
        void Add(MethodDefinition? target)
        {
            if (target is { HasBody: true } && seen.Add(target))
            {
                found.Add(target);
            }
        }

        foreach (var instruction in caller.Body.Instructions)
        {
            switch (instruction.Operand)
            {
                case MethodReference reference when Defined(reference) is { } target:
                    if (!ReferenceEquals(target, caller))
                    {
                        callSites[target] = CallSites(target) + 1;
                    }
                    Add(target);
                    AddOverriders(target, Add);
                    break;
                case FieldDefinition field:
                    fieldUses[field] = FieldUses(field) + 1;
                    if (IsStaticFieldAccess(instruction.OpCode.Code))
                    {
                        Add(field.DeclaringType.Methods.FirstOrDefault(method => method.IsConstructor && method.IsStatic));
                    }
                    break;
            }
        }
        return found;
    }

    // Every override of a virtual method, and their overrides in turn.
    private void AddOverriders(MethodDefinition method, Action<MethodDefinition> add)
    {
        var pending = new Stack<MethodDefinition>(new[] { method });
        var visited = new HashSet<MethodDefinition>();
        while (pending.Count > 0)
        {
            if (!overriders.TryGetValue(pending.Pop(), out var list))
            {
                continue;
            }
            foreach (var overrider in list.Where(visited.Add))
            {
                add(overrider);
                pending.Push(overrider);
            }
        }
    }

    private static bool IsStaticFieldAccess(Code code) => code is Code.Ldsfld or Code.Stsfld or Code.Ldsflda;

    // Operands that name a method of this module are its definitions (generic instances wrap one).
    private static MethodDefinition? Defined(MethodReference reference) => reference switch
    {
        MethodDefinition definition => definition,
        GenericInstanceMethod generic => generic.ElementMethod as MethodDefinition,
        _ => null,
    };
}
