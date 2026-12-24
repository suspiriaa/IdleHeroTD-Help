using System.Globalization;
using Mono.Cecil;

namespace GameIl;

/// <summary>
/// What the tool knows about an assembly after resolving it by structure: the role classes, the
/// three enums derived from them, and the two amount methods. Obfuscated names never appear in
/// the code; they only come out as the values of this index.
/// </summary>
public sealed class AssemblyIndex
{
    public const string HeroIdEnum = "heroId";
    public const string CombatStyleEnum = "combatStyle";
    public const string HeroUpgradeEnum = "heroUpgrade";

    private readonly GameAssembly assembly;

    private AssemblyIndex(
        GameAssembly assembly,
        IReadOnlyDictionary<string, TypeDefinition?> roles,
        IReadOnlyDictionary<string, TypeDefinition> enums,
        IReadOnlyDictionary<string, AmountMethod> amountMethods,
        IReadOnlyDictionary<string, IReadOnlyList<string>> excludedSiblings,
        IReadOnlyList<string> notes)
    {
        this.assembly = assembly;
        Roles = roles;
        ExcludedSiblings = excludedSiblings;
        Enums = enums;
        AmountMethods = amountMethods;
        Notes = notes;
    }

    /// <summary>Role name to class; <c>null</c> for a role that is not required and was not found.</summary>
    public IReadOnlyDictionary<string, TypeDefinition?> Roles { get; }

    /// <summary>Per role with Without fields, the classes those fields kept out (<see cref="RoleResolver.ExcludedSiblings"/>).</summary>
    public IReadOnlyDictionary<string, IReadOnlyList<string>> ExcludedSiblings { get; }

    /// <summary>Enum key (<c>heroId</c>, <c>combatStyle</c>, <c>heroUpgrade</c>) to enum type.</summary>
    public IReadOnlyDictionary<string, TypeDefinition> Enums { get; }

    /// <summary>Amount kind (<c>synergy</c>, <c>milestone</c>) to its method.</summary>
    public IReadOnlyDictionary<string, AmountMethod> AmountMethods { get; }

    /// <summary>Non-fatal findings (a role left unresolved, an enum derived from a fallback source).</summary>
    public IReadOnlyList<string> Notes { get; }

    public static AssemblyIndex Build(GameAssembly assembly)
    {
        var notes = new List<string>();
        var roles = RoleResolver.Resolve(assembly, notes);
        var hero = roles[RoleNames.Hero]
            ?? throw new GameIlException($"Role '{RoleNames.Hero}' did not resolve.");

        var enums = new Dictionary<string, TypeDefinition>
        {
            [HeroIdEnum] = AsEnum(assembly, RequireField(hero, "heroId").FieldType, "hero.heroId"),
            [CombatStyleEnum] = ResolveCombatStyleEnum(assembly, roles, notes),
            [HeroUpgradeEnum] = AsEnum(
                assembly,
                ElementType(RequireField(hero, "listMilestoneUpgrades")),
                "hero.listMilestoneUpgrades element"),
        };

        var amountMethods = AmountMethodResolver.Resolve(assembly, hero, enums[HeroUpgradeEnum]);
        return new AssemblyIndex(assembly, roles, enums, amountMethods, RoleResolver.ExcludedSiblings(assembly), notes);
    }

    public IndexDocument ToDocument() => new(
        assembly.ComputeSha256(),
        Roles.ToDictionary(role => role.Key, role => role.Value?.FullName),
        Enums.ToDictionary(entry => entry.Key, entry => ToEntry(entry.Value)),
        AmountMethods.ToDictionary(entry => entry.Key, entry => ToEntry(entry.Value)),
        ExcludedSiblings);

    private static EnumEntry ToEntry(TypeDefinition enumType) => new(
        enumType.FullName,
        enumType.Fields
            .Where(field => field.IsStatic && field.HasConstant)
            .Select(field => new EnumMemberEntry(
                field.Name, Convert.ToInt64(field.Constant, CultureInfo.InvariantCulture)))
            .ToList());

    private static AmountMethodEntry ToEntry(AmountMethod amount) =>
        new(amount.Method.DeclaringType.FullName, amount.Method.Name, amount.CallSites);

    // The combat-style enum comes from the style cell; a build without a resolvable cell still
    // has the same enum on the hero data, so fall back to that (and say so).
    private static TypeDefinition ResolveCombatStyleEnum(
        GameAssembly assembly, IReadOnlyDictionary<string, TypeDefinition?> roles, List<string> notes)
    {
        if (roles[RoleNames.CombatStyleCell] is { } cell)
        {
            return AsEnum(assembly, RequireField(cell, "combatStyle").FieldType, "combatStyleCell.combatStyle");
        }
        if (roles[RoleNames.HeroData] is { } heroData)
        {
            notes.Add($"role '{RoleNames.CombatStyleCell}' is unresolved; the combatStyle enum is derived from heroData.combatStyle.");
            return AsEnum(assembly, RequireField(heroData, "combatStyle").FieldType, "heroData.combatStyle");
        }
        throw new GameIlException(
            $"Cannot derive the combatStyle enum: neither '{RoleNames.CombatStyleCell}' nor '{RoleNames.HeroData}' resolved.");
    }

    private static FieldDefinition RequireField(TypeDefinition owner, string name) =>
        RoleResolver.FindField(owner, name)
            ?? throw new GameIlException($"Class {owner.FullName} has no serialized field '{name}'.");

    private static TypeReference ElementType(FieldDefinition field) => field.FieldType switch
    {
        GenericInstanceType { GenericArguments.Count: 1 } list => list.GenericArguments[0],
        ArrayType array => array.ElementType,
        _ => throw new GameIlException(
            $"Field {field.DeclaringType.FullName}::{field.Name} is {field.FieldType.FullName}, not a list or array."),
    };

    private static TypeDefinition AsEnum(GameAssembly assembly, TypeReference reference, string source)
    {
        var type = reference as TypeDefinition ?? assembly.FindType(reference.FullName);
        return type is { IsEnum: true }
            ? type
            : throw new GameIlException($"{source} is {reference.FullName}, which is not an enum of this assembly.");
    }
}
