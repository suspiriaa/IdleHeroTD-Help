using System.Text.Json.Serialization;
using Mono.Cecil;

namespace GameIl;

public static class IlMapStatus
{
    public const string Identical = "identical";
    public const string CalleesChanged = "calleesChanged";
    public const string Changed = "changed";
    public const string Ambiguous = "ambiguous";
    public const string Missing = "missing";
    public const string Field = "field";
    public const string External = "external";
    public const string Unknown = "unknown";
    public const string Uncalled = "uncalled";
}

/// <summary>
/// A method (or field) of the new build an old name may map to, with its line-set similarity and call
/// sites (a field's: the instructions that use it); for a field il-map could not place, the votes it got.
/// </summary>
public sealed record IlMapCandidate(
    string Name,
    double Similarity,
    int CallSites,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Votes = null);

/// <summary>
/// What became of one old name. <see cref="Overloads"/> is set only for a name the old type has
/// several methods of: one entry per overload, keyed <c>Type::name(parameter types)</c>.
/// <see cref="UnplacedFields"/> is true on a same-body match whose body reads or writes an
/// obfuscated field that could not be placed (written <c>Type::?F:fieldType</c>), so two different
/// fields of that type would read alike: check such a match by hand.
/// </summary>
public sealed record IlMapEntry(
    string Status,
    string? New,
    IReadOnlyList<string> ChangedCallees,
    IReadOnlyList<IlMapCandidate> Candidates,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyDictionary<string, IlMapEntry>? Overloads = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    bool? UnplacedFields = null);

/// <summary>An entry and the new method it names, if any.</summary>
public sealed record MethodOutcome(IlMapEntry Entry, MethodDefinition? NewMethod);

/// <summary>
/// The result of the method rounds and the status of each old method:
/// <list type="bullet">
/// <item><c>identical</c>: one called candidate has the same body, and every method of the old build
/// it reaches through calls does too;</item>
/// <item><c>calleesChanged</c>: same body, but something it reaches does not; those are in <c>changedCallees</c>;</item>
/// <item><c>ambiguous</c>: several candidates have the same body; no new name is picked;</item>
/// <item><c>changed</c>: no candidate has the same body; <c>new</c> is the one whose set of lines is closest (Jaccard);</item>
/// <item><c>missing</c>: no candidate at all;</item>
/// <item><c>uncalled</c>: the old build never reaches the method (one of the obfuscator's clones); it is not mapped.</item>
/// </list>
/// </summary>
public sealed class MethodMatching
{
    private const int ListedCandidates = 3;
    private const int SimilarityDigits = 4;

    private readonly BuildView oldBuild;
    private readonly BuildView newBuild;
    private readonly MatchRound round;
    private readonly Dictionary<MethodDefinition, IReadOnlyList<string>> changedCallees = new();

    public MethodMatching(
        BuildView oldBuild,
        BuildView newBuild,
        MatchRound round,
        int rounds)
    {
        this.oldBuild = oldBuild;
        this.newBuild = newBuild;
        this.round = round;
        Rounds = rounds;
    }

    /// <summary>How many rounds the mapping took to stop changing.</summary>
    public int Rounds { get; }

    /// <summary>The obfuscated fields known by place or by vote, as the statuses were read with them.</summary>
    public FieldMatch Fields => round.Fields;

    /// <summary>Old methods whose body matched exactly one candidate, and that candidate.</summary>
    public IReadOnlyDictionary<MethodDefinition, MethodDefinition> UniqueMatches() => round.UniqueMatches();

    public MethodOutcome Outcome(MethodDefinition oldMethod)
    {
        if (MethodMatcher.IsUnusedClone(oldMethod, oldBuild))
        {
            return new MethodOutcome(new IlMapEntry(IlMapStatus.Uncalled, null, [], []), null);
        }
        var same = round.SameBody(oldMethod);
        if (same.Count == 1)
        {
            var callees = ChangedCallees(oldMethod);
            var status = callees.Count == 0 ? IlMapStatus.Identical : IlMapStatus.CalleesChanged;
            var unplaced = IlNormalizer.ReadsUnplacedField(round.OldLines(oldMethod)) ? true : (bool?)null;
            return new MethodOutcome(
                NameableOrAmbiguous(new IlMapEntry(status, BuildView.NameKey(same[0]), callees, [Candidate(same[0], 1)], UnplacedFields: unplaced), oldMethod, same[0]),
                same[0]);
        }
        if (same.Count > 1)
        {
            var candidates = same.Select(candidate => Candidate(candidate, 1)).OrderBy(c => c.Name, StringComparer.Ordinal).ToList();
            return new MethodOutcome(new IlMapEntry(IlMapStatus.Ambiguous, null, [], candidates), null);
        }

        var ranked = Ranked(oldMethod);
        return ranked.Count == 0
            ? new MethodOutcome(new IlMapEntry(IlMapStatus.Missing, null, [], []), null)
            : new MethodOutcome(
                NameableOrAmbiguous(
                    new IlMapEntry(IlMapStatus.Changed, BuildView.NameKey(ranked[0].Method), [], ranked.Take(ListedCandidates).Select(r => r.Candidate).ToList()),
                    oldMethod,
                    ranked[0].Method),
                ranked[0].Method);
    }

    // The new name is Type::name, which dump-il and the tables can use. When the old name is one method but
    // the new name has overloads, that name stands for several methods and cannot say which one: the entry
    // is ambiguous, and its candidate names the overload (Type::name(parameters)) for a person to read.
    private static IlMapEntry NameableOrAmbiguous(IlMapEntry entry, MethodDefinition oldMethod, MethodDefinition newMethod) =>
        Overloads(oldMethod) == 1 && Overloads(newMethod) > 1 ? entry with { Status = IlMapStatus.Ambiguous, New = null } : entry;

    private static int Overloads(MethodDefinition method) => method.DeclaringType.Methods.Count(other => other.Name == method.Name);

    // The pool ordered by similarity to the old body, then by call sites, then by name.
    private List<(MethodDefinition Method, IlMapCandidate Candidate)> Ranked(MethodDefinition oldMethod)
    {
        var oldSet = round.OldLines(oldMethod).ToHashSet(StringComparer.Ordinal);
        return round.Pool(oldMethod)
            .Select(candidate => (Method: candidate, Candidate: Candidate(candidate, Jaccard(oldSet, round.NewLines(candidate)))))
            .OrderByDescending(entry => entry.Candidate.Similarity)
            .ThenByDescending(entry => entry.Candidate.CallSites)
            .ThenBy(entry => entry.Candidate.Name, StringComparer.Ordinal)
            .ToList();
    }

    private IlMapCandidate Candidate(MethodDefinition newMethod, double similarity) =>
        new(BuildView.Key(newMethod), Math.Round(similarity, SimilarityDigits), newBuild.CallSites(newMethod));

    private static double Jaccard(HashSet<string> oldSet, IEnumerable<string> newLines)
    {
        var newSet = newLines.ToHashSet(StringComparer.Ordinal);
        var shared = newSet.Count(oldSet.Contains);
        var union = oldSet.Count + newSet.Count - shared;
        return union == 0 ? 1 : (double)shared / union;
    }

    /// <summary>
    /// The methods of the old build that <paramref name="oldMethod"/> reaches through calls whose own
    /// body did not match exactly one candidate.
    /// </summary>
    private IReadOnlyList<string> ChangedCallees(MethodDefinition oldMethod)
    {
        if (changedCallees.TryGetValue(oldMethod, out var known))
        {
            return known;
        }

        var visited = new HashSet<MethodDefinition> { oldMethod };
        var pending = new Stack<MethodDefinition>(oldBuild.Callees(oldMethod));
        var changed = new SortedSet<string>(StringComparer.Ordinal);
        while (pending.Count > 0)
        {
            var callee = pending.Pop();
            if (!visited.Add(callee))
            {
                continue;
            }
            if (round.SameBody(callee).Count != 1)
            {
                changed.Add(BuildView.Key(callee));
            }
            foreach (var next in oldBuild.Callees(callee))
            {
                pending.Push(next);
            }
        }
        return changedCallees[oldMethod] = changed.ToList();
    }
}
