namespace GameIl;

/// <summary>The type mapping and the method matching of one il-map run.</summary>
public sealed record IlMapping(TypeMap Types, MethodMatching Methods);

/// <summary>
/// Maps types by structure, then methods by body. The methods can map types the structure could
/// not (<see cref="TypeEvidence.MatchByMethodVotes"/>); each such pass maps the types again and
/// the methods with them, until no type is added (at most <see cref="MaxPasses"/> passes).
/// </summary>
public static class IlMapper
{
    public const int MaxPasses = 4;

    public static IlMapping Map(BuildView oldBuild, BuildView newBuild)
    {
        var types = TypeMatcher.Match(oldBuild, newBuild);
        var methods = MethodMatcher.Match(oldBuild, newBuild, types);
        for (var pass = 1; pass < MaxPasses; pass++)
        {
            if (TypeEvidence.MatchByMethodVotes(types, methods.UniqueMatches()) == 0)
            {
                break;
            }
            TypeMatcher.Extend(types);
            methods = MethodMatcher.Match(oldBuild, newBuild, types);
        }
        return new IlMapping(types, methods);
    }
}
