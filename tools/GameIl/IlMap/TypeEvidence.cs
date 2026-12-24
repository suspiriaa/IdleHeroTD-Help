using Mono.Cecil;

namespace GameIl;

/// <summary>
/// Two ways to map a renamed type whose structure changed, so its fingerprint and its exact set
/// of field names no longer match:
/// <list type="bullet">
/// <item>a nearly equal set of readable field names (the hero class lost three fields and gained
/// two of its 275): the two types are each other's closest match, close enough and clearly closer
/// than any other type;</item>
/// <item>the methods' bodies (a class of static helpers has no fields at all): every one of the
/// type's methods whose body matched exactly one new method (at least two) matched one in the same
/// new type, and no other old type has as many there.</item>
/// </list>
/// Both map only still unmapped types of the same kind, never a new type already taken.
/// </summary>
public static class TypeEvidence
{
    private const double NearFieldSimilarity = 0.9;
    private const double NearFieldMargin = 0.05;
    private const int NearFieldMinimum = 5;
    private const int MinimumVotes = 2;

    public static int MatchByNearFieldNames(
        TypeMap map, IReadOnlyList<TypeDefinition> oldTypes, IReadOnlyList<TypeDefinition> newTypes)
    {
        var olds = WithFieldNames(oldTypes.Where(type => !map.IsMapped(type)));
        var news = WithFieldNames(newTypes.Where(type => !map.IsImage(type)));
        var added = 0;
        foreach (var (oldType, oldNames) in olds)
        {
            if (Closest(oldType, oldNames, news) is { } newType
                && Closest(newType, news[newType], olds) == oldType
                && map.TryAdd(oldType, newType))
            {
                added++;
            }
        }
        return added;
    }

    public static int MatchByMethodVotes(TypeMap map, IReadOnlyDictionary<MethodDefinition, MethodDefinition> matches)
    {
        var votes = new Dictionary<TypeDefinition, Dictionary<TypeDefinition, int>>();
        foreach (var (oldMethod, newMethod) in matches)
        {
            var oldType = oldMethod.DeclaringType;
            var newType = newMethod.DeclaringType;
            if (ObfuscatedNames.IsStructural(oldType) && !map.IsMapped(oldType)
                && ObfuscatedNames.IsStructural(newType) && !map.IsImage(newType))
            {
                var targets = votes.TryGetValue(oldType, out var known) ? known : votes[oldType] = new();
                targets[newType] = targets.GetValueOrDefault(newType) + 1;
            }
        }

        var added = 0;
        foreach (var (oldType, targets) in votes)
        {
            var (best, count) = targets.MaxBy(target => target.Value);
            var rival = votes.Where(voter => voter.Key != oldType).Select(voter => voter.Value.GetValueOrDefault(best)).DefaultIfEmpty(0).Max();
            if (count >= MinimumVotes && count == targets.Values.Sum() && count > rival
                && TypeMatcher.Kind(oldType) == TypeMatcher.Kind(best)
                && map.TryAdd(oldType, best))
            {
                added++;
            }
        }
        return added;
    }

    private static Dictionary<TypeDefinition, HashSet<string>> WithFieldNames(IEnumerable<TypeDefinition> types) =>
        types
            .Select(type => (Type: type, Names: TypeMatcher.ReadableFieldNames(type)))
            .Where(entry => entry.Names.Count >= NearFieldMinimum)
            .ToDictionary(entry => entry.Type, entry => entry.Names);

    // The type of the same kind whose field names are closest, when it is close enough and clearly
    // closer than the next one; otherwise null.
    private static TypeDefinition? Closest(
        TypeDefinition type, HashSet<string> names, IReadOnlyDictionary<TypeDefinition, HashSet<string>> others)
    {
        var ranked = others
            .Where(other => TypeMatcher.Kind(other.Key) == TypeMatcher.Kind(type))
            .Select(other => (Type: other.Key, Similarity: Jaccard(names, other.Value)))
            .OrderByDescending(other => other.Similarity)
            .Take(2)
            .ToList();
        if (ranked.Count == 0 || ranked[0].Similarity < NearFieldSimilarity)
        {
            return null;
        }
        var next = ranked.Count > 1 ? ranked[1].Similarity : 0;
        return ranked[0].Similarity - next >= NearFieldMargin ? ranked[0].Type : null;
    }

    private static double Jaccard(HashSet<string> a, HashSet<string> b)
    {
        var shared = a.Count(b.Contains);
        return (double)shared / (a.Count + b.Count - shared);
    }
}
