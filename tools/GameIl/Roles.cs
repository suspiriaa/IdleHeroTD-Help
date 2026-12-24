using Mono.Cecil;

namespace GameIl;

public static class RoleNames
{
    public const string Hero = "hero";
    public const string HeroData = "heroData";
    public const string HeroManager = "heroManager";
    public const string DataManager = "dataManager";
    public const string CombatStyleCell = "combatStyleCell";
    public const string SynergyCell = "synergyCell";
    public const string MapIconList = "mapIconList";
    public const string EnemyManager = "enemyManager";

    // One cell of an upgrade tree panel. The tech cell class holds both the tech and the supreme
    // tech cells; its isSupremeCell field tells them apart.
    public const string ResearchCell = "researchCell";
    public const string PrestigeCell = "prestigeCell";
    public const string TechCell = "techCell";
    public const string TournamentCell = "tournamentCell";
    public const string WeeklyCell = "weeklyCell";
    public const string UltimusCell = "ultimusCell";
    public const string GemsCell = "gemsCell";
    public const string MasteryCell = "masteryCell";
}

/// <summary>
/// A game class identified by structure: the serialized field names it must declare. The game's
/// class names are obfuscated and change between builds; its serialized field names do not.
/// </summary>
/// <param name="Fields">
/// Field names, each optionally with the full name of its type after a colon
/// (<c>baseCost:System.Single</c>) when classes with the same field names differ only in a type.
/// </param>
/// <param name="ZeroMatchesIsError">
/// When false, a role that matches no class is left unresolved (<c>null</c> in index.json) and the
/// consumer that needs it reports the role by name.
/// </param>
/// <param name="Without">
/// Field names the class must not declare, for a class whose fields are all repeated by a sibling
/// class that has one more.
/// </param>
public sealed record RoleSignature(
    string Name,
    IReadOnlyList<string> Fields,
    bool ZeroMatchesIsError,
    IReadOnlyList<string>? Without = null)
{
    /// <summary>The signature as the messages show it, e.g. <c>a, b:System.Int32; without c</c>.</summary>
    public string Describe() =>
        string.Join(", ", Fields) + (Without is { Count: > 0 } ? $"; without {string.Join(", ", Without)}" : "");
}

public static class RoleResolver
{
    // The upgrade cell classes share most of their fields (the same upgrade, cost and UI fields),
    // so each cell signature names what sets its class apart in the game: a field only it has, the
    // float baseCost of the research cells, or a field it lacks where a sibling class repeats all
    // of its fields and adds one (the ultimus cells add tokenColor to the tournament cell fields).
    public static readonly IReadOnlyList<RoleSignature> Signatures =
    [
        new(RoleNames.Hero, ["heroName", "synergyHero1", "listMilestoneUpgrades"], ZeroMatchesIsError: true),
        new(RoleNames.HeroData, ["heroId", "combatStyle", "rank"], ZeroMatchesIsError: false),
        new(RoleNames.HeroManager, ["milestoneRequiredLevels"], ZeroMatchesIsError: false),
        new(RoleNames.DataManager, ["listHeroDataActive", "listHeroDataPrefabs"], ZeroMatchesIsError: false),
        new(RoleNames.CombatStyleCell, ["combatStyle", "rankReq", "checkboxButton"], ZeroMatchesIsError: false),
        new(RoleNames.SynergyCell, ["synergyNum", "rankReq"], ZeroMatchesIsError: false),
        new(RoleNames.MapIconList, ["mapIcon0", "mapIcon6", "listMapIcons"], ZeroMatchesIsError: false),
        new(RoleNames.EnemyManager, ["pathForest", "pathSnow", "pathAstral"], ZeroMatchesIsError: false),
        // v17.1 also ships a second research panel that no button opens (its cells add upgCategory);
        // the research cells are those of the panel the upgrades tabs open.
        new(RoleNames.ResearchCell, ["upgradeNum", "waveReq", "baseCost:System.Single"], ZeroMatchesIsError: false,
            Without: ["upgCategory"]),
        new(RoleNames.PrestigeCell, ["upgradeNum", "baseCost", "overrideFormulaEndGameUpgrade"], ZeroMatchesIsError: false),
        new(RoleNames.TechCell, ["upgradeNum", "isSupremeCell", "prevReqCell1", "prevReqLevel1"], ZeroMatchesIsError: false),
        new(RoleNames.TournamentCell, ["upgradeNum", "waveReq", "baseCost", "multCost:System.Int32"], ZeroMatchesIsError: false,
            Without: ["tokenColor"]),
        new(RoleNames.WeeklyCell, ["upgradeNum", "waveReq", "baseCost"], ZeroMatchesIsError: false, Without: ["multCost"]),
        new(RoleNames.UltimusCell, ["upgradeNum", "tokenColor", "baseCost", "multCost"], ZeroMatchesIsError: false),
        // Since v17.1 the mastery cells have a wave requirement and a max cover too; they keep stopCostIncreaseAtLevel.
        new(RoleNames.GemsCell, ["upgrade", "baseCost", "waveReq", "maxCover"], ZeroMatchesIsError: false,
            Without: ["upgradeNum", "stopCostIncreaseAtLevel"]),
        new(RoleNames.MasteryCell, ["upgrade", "baseCost", "stopCostIncreaseAtLevel"], ZeroMatchesIsError: false),
    ];

    /// <summary>
    /// Resolves every role to its single matching class. More than one match is always an error;
    /// no match is an error only for roles marked so, the others resolve to <c>null</c> with a note.
    /// </summary>
    public static IReadOnlyDictionary<string, TypeDefinition?> Resolve(GameAssembly assembly, ICollection<string> notes)
    {
        var candidates = Candidates(assembly);

        var roles = new Dictionary<string, TypeDefinition?>();
        foreach (var signature in Signatures)
        {
            var matches = candidates.Where(type => Matches(type, signature)).ToList();
            roles[signature.Name] = matches.Count switch
            {
                1 => matches[0],
                0 when !signature.ZeroMatchesIsError => NoteUnresolved(signature, notes),
                0 => throw new GameIlException(
                    $"Role '{signature.Name}' matches no class (fields: {signature.Describe()})."),
                _ => throw new GameIlException(
                    $"Role '{signature.Name}' is ambiguous: {matches.Count} classes declare the fields "
                    + $"({signature.Describe()}): {string.Join(", ", matches.Select(m => m.FullName))}."),
            };
        }
        return roles;
    }

    /// <summary>
    /// For each role with Without fields, the classes those fields kept out: they declare every field of the
    /// role and one of its Without fields (full names, sorted). Such a class may hold another role (the
    /// ultimus cell beside the tournament cell); when it holds none, the extractors check that it lies
    /// dormant in the scene, so a game that starts to use it in place of the role's class stops the pipeline.
    /// </summary>
    public static IReadOnlyDictionary<string, IReadOnlyList<string>> ExcludedSiblings(GameAssembly assembly)
    {
        var candidates = Candidates(assembly);
        return Signatures
            .Where(signature => signature.Without is { Count: > 0 })
            .ToDictionary(
                signature => signature.Name,
                signature => (IReadOnlyList<string>)candidates
                    .Where(type => signature.Fields.All(spec => Declares(type, spec)) && !Matches(type, signature))
                    .Select(type => type.FullName)
                    .Order(StringComparer.Ordinal)
                    .ToList());
    }

    // Roles are Unity components (MonoBehaviours), and Unity only attaches top-level classes.
    // Nested types such as the serializable data classes inside HeroData repeat its fields
    // without being components, so only top-level classes are candidates.
    private static List<TypeDefinition> Candidates(GameAssembly assembly) =>
        assembly.Module.Types.Where(type => type.IsClass && !type.IsValueType).ToList();

    public static FieldDefinition? FindField(TypeDefinition type, string name) =>
        type.Fields.FirstOrDefault(field => !field.IsStatic && field.Name == name);

    private static bool Matches(TypeDefinition type, RoleSignature signature) =>
        signature.Fields.All(spec => Declares(type, spec))
        && (signature.Without ?? []).All(name => FindField(type, name) is null);

    // A field spec is "name" or "name:Type.FullName".
    private static bool Declares(TypeDefinition type, string spec)
    {
        var separator = spec.IndexOf(':');
        var name = separator < 0 ? spec : spec[..separator];
        var field = FindField(type, name);
        return field is not null && (separator < 0 || field.FieldType.FullName == spec[(separator + 1)..]);
    }

    private static TypeDefinition? NoteUnresolved(RoleSignature signature, ICollection<string> notes)
    {
        notes.Add($"role '{signature.Name}' matches no class (fields: {signature.Describe()}); written as null.");
        return null;
    }
}
