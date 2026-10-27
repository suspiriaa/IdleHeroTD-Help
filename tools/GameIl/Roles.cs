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
}

/// <summary>
/// A game class identified by structure: the serialized field names it must declare. The game's
/// class names are obfuscated and change between builds; its serialized field names do not.
/// </summary>
/// <param name="ZeroMatchesIsError">
/// When false, a role that matches no class is left unresolved (<c>null</c> in index.json) and the
/// consumer that needs it reports the role by name.
/// </param>
public sealed record RoleSignature(string Name, IReadOnlyList<string> Fields, bool ZeroMatchesIsError);

public static class RoleResolver
{
    public static readonly IReadOnlyList<RoleSignature> Signatures =
    [
        new(RoleNames.Hero, ["heroName", "synergyHero1", "listMilestoneUpgrades"], ZeroMatchesIsError: true),
        new(RoleNames.HeroData, ["heroId", "combatStyle", "rank"], ZeroMatchesIsError: false),
        new(RoleNames.HeroManager, ["milestoneRequiredLevels"], ZeroMatchesIsError: false),
        new(RoleNames.DataManager, ["listHeroDataActive", "listHeroDataPrefabs"], ZeroMatchesIsError: false),
        new(RoleNames.CombatStyleCell, ["combatStyle", "rankReq", "checkboxButton"], ZeroMatchesIsError: false),
        new(RoleNames.SynergyCell, ["synergyNum", "rankReq"], ZeroMatchesIsError: false),
    ];

    /// <summary>
    /// Resolves every role to its single matching class. More than one match is always an error;
    /// no match is an error only for roles marked so, the others resolve to <c>null</c> with a note.
    /// </summary>
    public static IReadOnlyDictionary<string, TypeDefinition?> Resolve(GameAssembly assembly, ICollection<string> notes)
    {
        // Roles are Unity components (MonoBehaviours), and Unity only attaches top-level classes.
        // Nested types such as the serializable data classes inside HeroData repeat its fields
        // without being components, so only top-level classes are candidates.
        var candidates = assembly.Module.Types.Where(type => type.IsClass && !type.IsValueType).ToList();

        var roles = new Dictionary<string, TypeDefinition?>();
        foreach (var signature in Signatures)
        {
            var matches = candidates.Where(type => Declares(type, signature.Fields)).ToList();
            roles[signature.Name] = matches.Count switch
            {
                1 => matches[0],
                0 when !signature.ZeroMatchesIsError => NoteUnresolved(signature, notes),
                0 => throw new GameIlException(
                    $"Role '{signature.Name}' matches no class (fields: {string.Join(", ", signature.Fields)})."),
                _ => throw new GameIlException(
                    $"Role '{signature.Name}' is ambiguous: {matches.Count} classes declare the fields "
                    + $"({string.Join(", ", signature.Fields)}): {string.Join(", ", matches.Select(m => m.FullName))}."),
            };
        }
        return roles;
    }

    public static FieldDefinition? FindField(TypeDefinition type, string name) =>
        type.Fields.FirstOrDefault(field => !field.IsStatic && field.Name == name);

    private static bool Declares(TypeDefinition type, IReadOnlyList<string> fieldNames) =>
        fieldNames.All(name => FindField(type, name) is not null);

    private static TypeDefinition? NoteUnresolved(RoleSignature signature, ICollection<string> notes)
    {
        notes.Add($"role '{signature.Name}' matches no class (fields: {string.Join(", ", signature.Fields)}); written as null.");
        return null;
    }
}
