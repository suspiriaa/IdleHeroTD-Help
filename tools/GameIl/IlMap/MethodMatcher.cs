using Mono.Cecil;

namespace GameIl;

/// <summary>
/// Maps the old build's methods onto the new build by normalised body. An old method's candidates
/// are the methods of its type's counterpart (or, for a type without one, of the new types no old
/// type claims) with the same normalised signature; for a volatile name only methods with a
/// volatile name that the game reaches (<see cref="BuildView.IsCalled"/>; unused clones never
/// are), for a readable name only the method of that name. A candidate with the same body maps.
/// The first round writes every called method with a volatile name as <c>?M</c>; each later round
/// writes the ones the previous round mapped by name, so a body that calls a different method no
/// longer reads the same; likewise for the obfuscated fields the previous round's same-body pairs
/// voted for (<see cref="FieldVoting"/>). Rounds repeat until the mapping stops changing; a mapping still changing
/// after <see cref="MaxRounds"/> rounds is an error, since its statuses would not agree with the
/// names its bodies were read with.
/// </summary>
public static class MethodMatcher
{
    public const int MaxRounds = 5;

    public static MethodMatching Match(BuildView oldBuild, BuildView newBuild, TypeMap types)
    {
        var pools = Pools(oldBuild, newBuild, types);
        var places = types.FieldPlaces();
        var fields = FieldMatch.ByPlace(places);
        var map = new Dictionary<MethodDefinition, MethodDefinition>();
        MatchRound? round = null;
        var rounds = 0;
        var converged = false;
        while (rounds < MaxRounds && !converged)
        {
            rounds++;
            round = new MatchRound(oldBuild, types, fields, pools, map);
            var next = round.UniqueMatches();
            var nextFields = FieldVoting.Vote(places, next);
            converged = next.Count == map.Count && next.All(pair => map.TryGetValue(pair.Key, out var mapped) && mapped == pair.Value)
                && nextFields.SameVotedFields(fields);
            map = next;
            fields = nextFields;
        }
        if (!converged)
        {
            throw new GameIlException($"The method mapping still changed after {MaxRounds} rounds; nothing is written.");
        }
        return new MethodMatching(oldBuild, newBuild, round!, rounds);
    }

    private static Dictionary<MethodDefinition, IReadOnlyList<MethodDefinition>> Pools(
        BuildView oldBuild, BuildView newBuild, TypeMap types)
    {
        var oldNames = new IlNormalizer(types.OldNaming(_ => null));
        var newNames = new IlNormalizer(types.NewNaming(_ => null));
        var byTypeAndSignature = new Dictionary<(TypeDefinition, string), List<MethodDefinition>>();
        var unclaimedBySignature = new Dictionary<string, List<MethodDefinition>>(StringComparer.Ordinal);
        foreach (var method in newBuild.Methods)
        {
            var signature = newNames.Signature(method);
            AddTo(byTypeAndSignature, (method.DeclaringType, signature), method);
            if (!types.IsClaimed(method.DeclaringType))
            {
                AddTo(unclaimedBySignature, signature, method);
            }
        }

        var pools = new Dictionary<MethodDefinition, IReadOnlyList<MethodDefinition>>();
        foreach (var method in oldBuild.Methods)
        {
            if (IsUnusedClone(method, oldBuild))
            {
                pools[method] = Array.Empty<MethodDefinition>();
                continue;
            }
            var signature = oldNames.Signature(method);
            var scope = types.Counterpart(method.DeclaringType) is { } counterpart
                ? byTypeAndSignature.GetValueOrDefault((counterpart, signature))
                : unclaimedBySignature.GetValueOrDefault(signature);
            pools[method] = scope?.Where(candidate => Fits(method, candidate, newBuild)).ToList()
                ?? (IReadOnlyList<MethodDefinition>)Array.Empty<MethodDefinition>();
        }
        return pools;
    }

    /// <summary>A method with a volatile name the build never reaches: one of the obfuscator's clones.</summary>
    public static bool IsUnusedClone(MethodDefinition method, BuildView build) =>
        ObfuscatedNames.IsVolatileMember(method.Name) && !build.IsCalled(method);

    private static bool Fits(MethodDefinition oldMethod, MethodDefinition candidate, BuildView newBuild) =>
        ObfuscatedNames.IsVolatileMember(oldMethod.Name)
            ? ObfuscatedNames.IsVolatileMember(candidate.Name) && newBuild.IsCalled(candidate)
            : candidate.Name == oldMethod.Name;

    private static void AddTo<TKey>(Dictionary<TKey, List<MethodDefinition>> groups, TKey key, MethodDefinition method)
        where TKey : notnull
    {
        if (!groups.TryGetValue(key, out var group))
        {
            groups[key] = group = new List<MethodDefinition>();
        }
        group.Add(method);
    }
}

/// <summary>One round: every old body and the candidates' bodies written with the mapping so far.</summary>
public sealed class MatchRound
{
    private readonly IReadOnlyDictionary<MethodDefinition, IReadOnlyList<MethodDefinition>> pools;
    private readonly IlNormalizer newNames;
    private readonly Dictionary<MethodDefinition, string[]> oldLines = new();
    private readonly Dictionary<MethodDefinition, string[]> newLines = new();
    private readonly Dictionary<MethodDefinition, IReadOnlyList<MethodDefinition>> sameBody = new();

    public MatchRound(
        BuildView oldBuild,
        TypeMap types,
        FieldMatch fields,
        IReadOnlyDictionary<MethodDefinition, IReadOnlyList<MethodDefinition>> pools,
        IReadOnlyDictionary<MethodDefinition, MethodDefinition> map)
    {
        this.pools = pools;
        Fields = fields;
        var image = map.Values.ToHashSet();
        var oldNames = new IlNormalizer(types.OldNaming(
            method => map.TryGetValue(method, out var mapped) ? TypeMap.QualifiedName(mapped) : null, fields));
        newNames = new IlNormalizer(types.NewNaming(
            method => image.Contains(method) ? TypeMap.QualifiedName(method) : null, fields));

        foreach (var method in oldBuild.Methods)
        {
            var lines = oldNames.Body(method);
            oldLines[method] = lines;
            sameBody[method] = pools[method].Where(candidate => lines.AsSpan().SequenceEqual(NewLines(candidate))).ToList();
        }
    }

    /// <summary>The field names this round's bodies were read with.</summary>
    public FieldMatch Fields { get; }

    public string[] OldLines(MethodDefinition oldMethod) => oldLines[oldMethod];

    public string[] NewLines(MethodDefinition newMethod)
    {
        if (!newLines.TryGetValue(newMethod, out var lines))
        {
            newLines[newMethod] = lines = newNames.Body(newMethod);
        }
        return lines;
    }

    /// <summary>The candidates whose body reads the same as the old method's.</summary>
    public IReadOnlyList<MethodDefinition> SameBody(MethodDefinition oldMethod) => sameBody[oldMethod];

    /// <summary>Old methods with exactly one same-body candidate, and that candidate.</summary>
    public Dictionary<MethodDefinition, MethodDefinition> UniqueMatches() =>
        sameBody.Where(pair => pair.Value.Count == 1).ToDictionary(pair => pair.Key, pair => pair.Value[0]);

    public IReadOnlyList<MethodDefinition> Pool(MethodDefinition oldMethod) => pools[oldMethod];
}
