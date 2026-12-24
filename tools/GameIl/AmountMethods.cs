using Mono.Cecil;

namespace GameIl;

public static class AmountKinds
{
    public const string Synergy = "synergy";
    public const string Milestone = "milestone";
}

/// <summary>An amount method and the number of places in the assembly that call it.</summary>
public sealed record AmountMethod(MethodDefinition Method, int CallSites);

/// <summary>
/// Finds the game's two amount methods by shape: static, returns Int32, and takes
/// (hero, heroUpgrade, Int32) for synergies or (heroUpgrade, Int32, hero) for milestones.
/// The assembly holds unused clones with the same shapes; the real one is the only candidate
/// that something calls.
/// </summary>
public static class AmountMethodResolver
{
    private const string Int32Name = "System.Int32";

    public static IReadOnlyDictionary<string, AmountMethod> Resolve(
        GameAssembly assembly, TypeDefinition hero, TypeDefinition heroUpgrade)
    {
        var shapes = new Dictionary<string, string[]>
        {
            [AmountKinds.Synergy] = [hero.FullName, heroUpgrade.FullName, Int32Name],
            [AmountKinds.Milestone] = [heroUpgrade.FullName, Int32Name, hero.FullName],
        };
        var candidates = shapes.ToDictionary(
            shape => shape.Key,
            shape => assembly.AllMethods().Where(method => HasShape(method, shape.Value)).ToList());

        var callSites = CountCallSites(assembly, candidates.Values.SelectMany(list => list).ToList());

        return shapes.Keys.ToDictionary(
            kind => kind,
            kind => PickCalled(kind, shapes[kind], candidates[kind], callSites));
    }

    private static bool HasShape(MethodDefinition method, string[] parameterTypes) =>
        method.IsStatic
        && method.HasBody
        && method.ReturnType.MetadataType == MetadataType.Int32
        && method.Parameters.Count == parameterTypes.Length
        && method.Parameters.Select(p => p.ParameterType.FullName).SequenceEqual(parameterTypes);

    /// <summary>
    /// Counts instructions that reference each candidate, over every method body of the module.
    /// A candidate calling itself does not count: recursion does not make an unused clone used.
    /// </summary>
    private static Dictionary<MethodDefinition, int> CountCallSites(
        GameAssembly assembly, IReadOnlyCollection<MethodDefinition> candidates)
    {
        var byFullName = candidates.ToDictionary(method => method.FullName);
        var names = candidates.Select(method => method.Name).ToHashSet();
        var counts = candidates.ToDictionary(method => method, _ => 0);

        foreach (var caller in assembly.AllMethods().Where(method => method.HasBody))
        {
            foreach (var instruction in caller.Body.Instructions)
            {
                if (instruction.Operand is MethodReference target
                    && names.Contains(target.Name)
                    && byFullName.TryGetValue(target.FullName, out var candidate)
                    && !ReferenceEquals(caller, candidate))
                {
                    counts[candidate]++;
                }
            }
        }
        return counts;
    }

    private static AmountMethod PickCalled(
        string kind,
        string[] parameterTypes,
        IReadOnlyList<MethodDefinition> candidates,
        IReadOnlyDictionary<MethodDefinition, int> callSites)
    {
        var called = candidates.Where(method => callSites[method] >= 1).ToList();
        if (called.Count == 1)
        {
            return new AmountMethod(called[0], callSites[called[0]]);
        }

        var shape = $"static Int32 ({string.Join(", ", parameterTypes)})";
        if (candidates.Count == 0)
        {
            throw new GameIlException($"Amount method '{kind}' {shape}: no method has this shape.");
        }

        var problem = called.Count == 0 ? "none of the candidates is called" : $"{called.Count} candidates are called";
        var listing = string.Join("; ", candidates.Select(m => $"{m.FullName} ({callSites[m]} call sites)"));
        throw new GameIlException($"Amount method '{kind}' {shape}: {problem}; candidates: {listing}.");
    }
}
