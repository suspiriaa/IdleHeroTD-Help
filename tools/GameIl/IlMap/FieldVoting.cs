using Mono.Cecil;

namespace GameIl;

/// <summary>
/// How il-map tells obfuscated fields apart across builds: by place where a type's obfuscated fields
/// line up (<see cref="TypeMap.FieldPlaces"/>), otherwise by vote (<see cref="FieldVoting"/>). The
/// tokens are what the normaliser writes after <c>?F</c>: the place (<c>?F2</c>) or <c>=</c> and the
/// new field's name (<c>?F=hca</c>); a field with neither stays <c>?F</c>.
/// </summary>
public sealed class FieldMatch
{
    private readonly HashSet<FieldDefinition> votedImage;

    public FieldMatch(
        FieldPlaces places,
        IReadOnlyDictionary<FieldDefinition, FieldDefinition> voted,
        IReadOnlyDictionary<FieldDefinition, IReadOnlyDictionary<FieldDefinition, int>> votes)
    {
        Places = places;
        Voted = voted;
        Votes = votes;
        votedImage = voted.Values.ToHashSet();
    }

    public static FieldMatch ByPlace(FieldPlaces places) => new(places, new Dictionary<FieldDefinition, FieldDefinition>(),
        new Dictionary<FieldDefinition, IReadOnlyDictionary<FieldDefinition, int>>());

    public FieldPlaces Places { get; }

    /// <summary>Old field → new field, for the fields without a place whose votes agreed.</summary>
    public IReadOnlyDictionary<FieldDefinition, FieldDefinition> Voted { get; }

    /// <summary>Every vote cast for an old field without a place: new field → number of votes.</summary>
    public IReadOnlyDictionary<FieldDefinition, IReadOnlyDictionary<FieldDefinition, int>> Votes { get; }

    public string? OldToken(FieldDefinition field) =>
        Places.Old.TryGetValue(field, out var place) ? place.ToString(System.Globalization.CultureInfo.InvariantCulture)
        : Voted.TryGetValue(field, out var mapped) ? "=" + mapped.Name
        : null;

    public string? NewToken(FieldDefinition field) =>
        Places.New.TryGetValue(field, out var place) ? place.ToString(System.Globalization.CultureInfo.InvariantCulture)
        : votedImage.Contains(field) ? "=" + field.Name
        : null;

    public bool SameVotedFields(FieldMatch other) =>
        Voted.Count == other.Voted.Count
        && Voted.All(pair => other.Voted.TryGetValue(pair.Key, out var mapped) && mapped == pair.Value);
}

/// <summary>
/// Maps obfuscated fields that have no place by the methods that use them. In every pair of methods
/// whose bodies read the same, the instruction at the same position uses the counterpart field, so
/// each such instruction is a vote: old field → new field. A field maps when all its votes name one
/// new field, there are at least <see cref="MinimumVotes"/>, and no other old field votes for that
/// new field. A field with conflicting votes, or too few, stays without a name; its votes are kept
/// for the report.
/// </summary>
public static class FieldVoting
{
    public const int MinimumVotes = 2;

    public static FieldMatch Vote(FieldPlaces places, IReadOnlyDictionary<MethodDefinition, MethodDefinition> sameBody)
    {
        var votes = new Dictionary<FieldDefinition, Dictionary<FieldDefinition, int>>();
        foreach (var (oldMethod, newMethod) in sameBody)
        {
            var oldCode = oldMethod.Body.Instructions;
            var newCode = newMethod.Body.Instructions;
            for (var index = 0; index < Math.Min(oldCode.Count, newCode.Count); index++)
            {
                if (oldCode[index].Operand is FieldDefinition oldField && newCode[index].Operand is FieldDefinition newField
                    && IsUnplaced(oldField, places.Old) && IsUnplaced(newField, places.New))
                {
                    var targets = votes.TryGetValue(oldField, out var known) ? known : votes[oldField] = new();
                    targets[newField] = targets.GetValueOrDefault(newField) + 1;
                }
            }
        }

        var voters = votes.Values.SelectMany(targets => targets.Keys).GroupBy(field => field).ToDictionary(group => group.Key, group => group.Count());
        var voted = votes
            .Where(pair => pair.Value.Count == 1 && pair.Value.Values.Single() >= MinimumVotes && voters[pair.Value.Keys.Single()] == 1)
            .ToDictionary(pair => pair.Key, pair => pair.Value.Keys.Single());
        return new FieldMatch(places, voted, votes.ToDictionary(pair => pair.Key, pair => (IReadOnlyDictionary<FieldDefinition, int>)pair.Value));
    }

    private static bool IsUnplaced(FieldDefinition field, IReadOnlyDictionary<FieldDefinition, int> placed) =>
        ObfuscatedNames.IsObfuscated(field.Name) && !placed.ContainsKey(field);
}
