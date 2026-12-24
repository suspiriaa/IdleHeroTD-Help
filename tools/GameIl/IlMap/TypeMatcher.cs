using System.Globalization;
using Mono.Cecil;

namespace GameIl;

/// <summary>Old build type → new build type, for the types whose full name can change.</summary>
public sealed class TypeMap
{
    private readonly Dictionary<TypeDefinition, TypeDefinition> oldToNew = new();
    private readonly HashSet<TypeDefinition> image = new();

    public TypeMap(BuildView oldBuild, BuildView newBuild)
    {
        OldBuild = oldBuild;
        NewBuild = newBuild;
    }

    public BuildView OldBuild { get; }

    public BuildView NewBuild { get; }

    public TypeDefinition? Mapped(TypeDefinition oldType) => oldToNew.GetValueOrDefault(oldType);

    public bool IsMapped(TypeDefinition oldType) => oldToNew.ContainsKey(oldType);

    public bool IsImage(TypeDefinition newType) => image.Contains(newType);

    public bool TryAdd(TypeDefinition oldType, TypeDefinition newType)
    {
        if (oldToNew.ContainsKey(oldType) || image.Contains(newType))
        {
            return false;
        }
        oldToNew[oldType] = newType;
        image.Add(newType);
        return true;
    }

    /// <summary>The new build's type for an old one: the mapped type, or for a readable name the type of that name.</summary>
    public TypeDefinition? Counterpart(TypeDefinition oldType) =>
        ObfuscatedNames.IsRenamed(oldType) ? Mapped(oldType) : NewBuild.FindType(oldType.FullName);

    /// <summary>Whether a new build type is the counterpart of some old type.</summary>
    public bool IsClaimed(TypeDefinition newType) =>
        ObfuscatedNames.IsRenamed(newType) ? IsImage(newType) : OldBuild.FindType(newType.FullName) is not null;

    /// <summary>Old build naming: a mapped type is written with its new name, an unmapped one as <c>?T</c>.</summary>
    /// <summary>The full new build name of a method, as <see cref="BuildNaming.MethodName"/> writes it.</summary>
    public static string QualifiedName(MethodDefinition method) => $"{method.DeclaringType.FullName}::{method.Name}";

    public BuildNaming OldNaming(Func<MethodDefinition, string?> methodName, FieldMatch? fields = null) =>
        new(type => Mapped(type)?.FullName, methodName, fields is null ? null : fields.OldToken);

    /// <summary>New build naming: a type that some old type maps to keeps its name, any other renamed type is <c>?T</c>.</summary>
    public BuildNaming NewNaming(Func<MethodDefinition, string?> methodName, FieldMatch? fields = null) =>
        new(type => IsImage(type) ? type.FullName : null, methodName, fields is null ? null : fields.NewToken);

    /// <summary>
    /// The places of the obfuscated fields of every old type and its counterpart whose obfuscated
    /// fields have the same types in the same order. Only there can an obfuscated field be told
    /// from its siblings across builds; elsewhere it stays <c>?F</c>.
    /// </summary>
    public FieldPlaces FieldPlaces()
    {
        var oldNames = new IlNormalizer(OldNaming(_ => null));
        var newNames = new IlNormalizer(NewNaming(_ => null));
        var oldPlaces = new Dictionary<FieldDefinition, int>();
        var newPlaces = new Dictionary<FieldDefinition, int>();
        foreach (var oldType in OldBuild.Types)
        {
            var oldFields = oldType.Fields.Where(field => ObfuscatedNames.IsObfuscated(field.Name)).ToList();
            if (oldFields.Count == 0 || Counterpart(oldType) is not { } newType)
            {
                continue;
            }
            var newFields = newType.Fields.Where(field => ObfuscatedNames.IsObfuscated(field.Name)).ToList();
            if (oldFields.Select(field => oldNames.Type(field.FieldType)).SequenceEqual(newFields.Select(field => newNames.Type(field.FieldType))))
            {
                for (var place = 0; place < oldFields.Count; place++)
                {
                    oldPlaces[oldFields[place]] = place;
                    newPlaces[newFields[place]] = place;
                }
            }
        }
        return new FieldPlaces(oldPlaces, newPlaces);
    }
}

/// <summary>Obfuscated field → its place among its type's obfuscated fields, for each build.</summary>
public sealed record FieldPlaces(IReadOnlyDictionary<FieldDefinition, int> Old, IReadOnlyDictionary<FieldDefinition, int> New);

/// <summary>
/// Maps the old build's renamed types onto the new build. A readable class nested in a mapped one
/// keeps its name. A structural type (obfuscated or compiler-generated name) is mapped by its
/// fingerprint (kind, base type, declaring type, sorted <c>field:type</c> list, sorted method
/// signatures; volatile names left out, renamed types as mapped so far); when the fingerprint does
/// not match one type on each side, by its set of field names (at least two), which must then match
/// one type on each side; then by a nearly equal set of field names (<see cref="TypeEvidence"/>). Repeats
/// until nothing new maps; a type that never matches one-to-one stays unmapped.
/// </summary>
public static class TypeMatcher
{
    public static TypeMap Match(BuildView oldBuild, BuildView newBuild)
    {
        var map = new TypeMap(oldBuild, newBuild);
        Extend(map);
        return map;
    }

    /// <summary>Adds every mapping the structure allows, given the types mapped so far; returns how many.</summary>
    public static int Extend(TypeMap map)
    {
        var oldStructural = map.OldBuild.Types.Where(ObfuscatedNames.IsStructural).ToList();
        var newStructural = map.NewBuild.Types.Where(ObfuscatedNames.IsStructural).ToList();
        var oldNested = map.OldBuild.Types.Where(type => ObfuscatedNames.IsRenamed(type) && !ObfuscatedNames.IsStructural(type)).ToList();

        int added;
        var total = 0;
        do
        {
            added = MatchNestedByName(map, oldNested);
            var oldNames = new IlNormalizer(map.OldNaming(_ => null));
            var newNames = new IlNormalizer(map.NewNaming(_ => null));
            added += MatchByKey(map, oldStructural, newStructural, type => Fingerprint(type, oldNames), type => Fingerprint(type, newNames));
            added += MatchByKey(map, oldStructural, newStructural, FieldNames, FieldNames);
            added += TypeEvidence.MatchByNearFieldNames(map, oldStructural, newStructural);
            total += added;
        }
        while (added > 0);
        return total;
    }

    // A readable class nested in a renamed one (cp/LegacyObscuredData) keeps its name inside the mapped class.
    private static int MatchNestedByName(TypeMap map, IEnumerable<TypeDefinition> oldNested)
    {
        var added = 0;
        foreach (var oldType in oldNested.Where(type => !map.IsMapped(type)))
        {
            var newOuter = map.Counterpart(oldType.DeclaringType);
            var match = newOuter?.NestedTypes.SingleOrDefault(nested => nested.Name == oldType.Name);
            if (match is not null && map.TryAdd(oldType, match))
            {
                added++;
            }
        }
        return added;
    }

    // Maps each unmapped old type whose key belongs to it alone in the old build and to exactly one
    // still unmapped type of the new build. A null key never matches.
    private static int MatchByKey(
        TypeMap map,
        IReadOnlyList<TypeDefinition> oldTypes,
        IReadOnlyList<TypeDefinition> newTypes,
        Func<TypeDefinition, string?> oldKey,
        Func<TypeDefinition, string?> newKey)
    {
        var oldByKey = GroupByKey(oldTypes, oldKey);
        var newByKey = GroupByKey(newTypes, newKey);
        var added = 0;
        foreach (var (key, olds) in oldByKey)
        {
            if (olds.Count == 1 && !map.IsMapped(olds[0])
                && newByKey.TryGetValue(key, out var news) && news.Count == 1
                && map.TryAdd(olds[0], news[0]))
            {
                added++;
            }
        }
        return added;
    }

    private static Dictionary<string, List<TypeDefinition>> GroupByKey(
        IEnumerable<TypeDefinition> types, Func<TypeDefinition, string?> key)
    {
        var groups = new Dictionary<string, List<TypeDefinition>>(StringComparer.Ordinal);
        foreach (var type in types)
        {
            if (key(type) is { } value)
            {
                if (!groups.TryGetValue(value, out var group))
                {
                    groups[value] = group = new List<TypeDefinition>();
                }
                group.Add(type);
            }
        }
        return groups;
    }

    private static string Fingerprint(TypeDefinition type, IlNormalizer names)
    {
        var fields = type.Fields
            .Select(field => $"{(field.IsStatic ? "static " : "")}{ObfuscatedNames.StableMemberName(field.Name, ObfuscatedNames.UnknownField)}"
                + $":{names.Type(field.FieldType)}{Constant(field)}")
            .Order(StringComparer.Ordinal);
        var methods = type.Methods
            .Select(method => $"{ObfuscatedNames.StableMemberName(method.Name, ObfuscatedNames.UnknownMethod)} {names.Signature(method)}")
            .Order(StringComparer.Ordinal);
        var interfaces = type.Interfaces.Select(entry => names.Type(entry.InterfaceType)).Order(StringComparer.Ordinal);

        return string.Join("\n", new[]
        {
            Kind(type),
            ObfuscatedNames.StableMemberName(type.Name, ObfuscatedNames.UnknownType),
            type.DeclaringType is null ? "-" : names.Type(type.DeclaringType),
            type.BaseType is null ? "-" : names.Type(type.BaseType),
            "interfaces", string.Join(",", interfaces),
            "fields", string.Join("\n", fields),
            "methods", string.Join("\n", methods),
        });
    }

    // The set of field names that stay from build to build; a type with fewer than two has no key
    // (one shared field name is too little to tell a type apart).
    private static string? FieldNames(TypeDefinition type)
    {
        var names = ReadableFieldNames(type).Order(StringComparer.Ordinal).ToList();
        return names.Count < MinimumFieldNames ? null : string.Join(",", names);
    }

    private const int MinimumFieldNames = 2;

    /// <summary>The names of a type's fields that stay from build to build (obfuscated ones left out).</summary>
    public static HashSet<string> ReadableFieldNames(TypeDefinition type) => type.Fields
        .Where(field => !ObfuscatedNames.IsObfuscated(field.Name))
        .Select(field => ObfuscatedNames.StableMemberName(field.Name, ObfuscatedNames.UnknownField))
        .ToHashSet(StringComparer.Ordinal);

    public static string Kind(TypeDefinition type) =>
        (type.IsEnum ? "enum" : type.IsInterface ? "interface" : type.IsValueType ? "struct" : "class")
        + (type.IsAbstract ? " abstract" : "") + (type.IsSealed ? " sealed" : "");

    private static string Constant(FieldDefinition field) =>
        field.HasConstant ? "=" + Convert.ToString(field.Constant, CultureInfo.InvariantCulture) : "";
}
