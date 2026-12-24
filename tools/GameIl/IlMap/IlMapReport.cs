using System.Text.Encodings.Web;
using System.Text.Json;
using Mono.Cecil;

namespace GameIl;

public sealed record IlMapAssembly(string AssemblySha256);

/// <summary>The shape of the il-map output (property names are camelCase on disk).</summary>
public sealed record IlMapDocument(
    IlMapAssembly Old,
    IlMapAssembly New,
    int Rounds,
    IReadOnlyDictionary<string, string?> Types,
    IReadOnlyDictionary<string, IlMapEntry> Methods)
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public string ToJson() => JsonSerializer.Serialize(this, JsonOptions) + "\n";
}

/// <summary>
/// Turns <c>Type::member</c> names into il-map entries. A name may be a method (its overloads are
/// mapped one by one and summed up), a field of the game's assembly, a member of a type that is
/// not in the game's assembly (<c>external</c>), or something the old build does not have (<c>unknown</c>).
/// </summary>
public sealed class IlMapReport
{
    private static readonly string[] StatusOrder = [IlMapStatus.Identical, IlMapStatus.CalleesChanged, IlMapStatus.Changed];

    private readonly BuildView oldBuild;
    private readonly BuildView newBuild;
    private readonly TypeMap types;
    private readonly MethodMatching methods;
    private readonly IlNormalizer oldNames;
    private readonly IlNormalizer newNames;

    public IlMapReport(BuildView oldBuild, BuildView newBuild, TypeMap types, MethodMatching methods)
    {
        this.oldBuild = oldBuild;
        this.newBuild = newBuild;
        this.types = types;
        this.methods = methods;
        oldNames = new IlNormalizer(types.OldNaming(_ => null));
        newNames = new IlNormalizer(types.NewNaming(_ => null));
    }

    /// <summary>Every method name of the old build (with a body), each name once.</summary>
    public IReadOnlyList<string> AllMethodNames() =>
        oldBuild.Methods.Select(BuildView.NameKey).Distinct(StringComparer.Ordinal).ToList();

    public IlMapDocument Document(IEnumerable<string> names)
    {
        var entries = new SortedDictionary<string, IlMapEntry>(StringComparer.Ordinal);
        foreach (var name in names)
        {
            entries[name] = Entry(name);
        }
        return new IlMapDocument(
            new IlMapAssembly(oldBuild.Assembly.ComputeSha256()),
            new IlMapAssembly(newBuild.Assembly.ComputeSha256()),
            methods.Rounds,
            TypeEntries(),
            entries);
    }

    // Every old type whose name can change, and every readable old type the new build lacks.
    private SortedDictionary<string, string?> TypeEntries()
    {
        var entries = new SortedDictionary<string, string?>(StringComparer.Ordinal);
        foreach (var type in oldBuild.Types)
        {
            var counterpart = types.Counterpart(type);
            if (ObfuscatedNames.IsRenamed(type) || counterpart is null)
            {
                entries[type.FullName] = counterpart?.FullName;
            }
        }
        return entries;
    }

    public IlMapEntry Entry(string name)
    {
        var separator = name.LastIndexOf("::", StringComparison.Ordinal);
        if (separator <= 0)
        {
            throw GameIlException.Usage($"'{name}' is not a Type::member name.");
        }
        var typeName = name[..separator];
        var member = name[(separator + 2)..];

        if (oldBuild.FindType(typeName) is { } type)
        {
            return MemberEntry(type, member, name);
        }
        // Evidence may name a namespaced game type by its short name (BigDouble for BreakInfinity.BigDouble);
        // the new name keeps that spelling.
        if (oldBuild.FindTypeBySimpleName(typeName) is { } named)
        {
            var entry = MemberEntry(named, member, $"{named.FullName}::{member}");
            return entry with { New = Respell(entry.New, named.FullName, typeName) };
        }
        // A namespaced type the game's assembly lacks belongs to another assembly (System.Math, UnityEngine.Mathf).
        return typeName.Split('/')[0].Contains('.')
            ? new IlMapEntry(IlMapStatus.External, name, [], [])
            : Unknown;
    }

    private static string? Respell(string? name, string fullName, string shortName) =>
        name is not null && name.StartsWith(fullName + "::", StringComparison.Ordinal) ? shortName + name[fullName.Length..] : name;

    private IlMapEntry MemberEntry(TypeDefinition type, string member, string name)
    {
        var overloads = type.Methods
            .Where(method => method.HasBody && (method.Name == member || BuildView.OverloadKey(method) == name))
            .ToList();
        return overloads.Count switch
        {
            1 => methods.Outcome(overloads[0]).Entry,
            > 1 => Combined(overloads),
            _ => type.Fields.FirstOrDefault(field => field.Name == member) is { } field ? FieldEntry(field) : Unknown,
        };
    }

    private static IlMapEntry Unknown => new(IlMapStatus.Unknown, null, [], []);

    /// <summary>
    /// Several methods share the name: when every overload maps to one new name, that is the mapping
    /// (with the weakest status among them); otherwise the name is ambiguous.
    /// </summary>
    private IlMapEntry Combined(IReadOnlyList<MethodDefinition> overloads)
    {
        var outcomes = overloads.ToDictionary(BuildView.OverloadKey, methods.Outcome);
        var entries = outcomes.ToDictionary(pair => pair.Key, pair => pair.Value.Entry);
        var changedCallees = entries.Values.SelectMany(entry => entry.ChangedCallees).Distinct().Order(StringComparer.Ordinal).ToList();
        var candidates = entries.Values
            .SelectMany(entry => entry.Candidates.Take(1))
            .DistinctBy(candidate => candidate.Name)
            .ToList();

        // A clone the old build never calls has no counterpart to agree on.
        var targets = outcomes.Values
            .Where(outcome => outcome.Entry.Status != IlMapStatus.Uncalled)
            .Select(outcome => outcome.NewMethod is { } method ? BuildView.NameKey(method) : null)
            .Distinct()
            .ToList();
        if (targets is [{ } single])
        {
            var status = entries.Values
                .Where(entry => entry.Status != IlMapStatus.Uncalled)
                .Select(entry => entry.Status)
                .MaxBy(status => Array.IndexOf(StatusOrder, status))!;
            var unplaced = entries.Values.Any(entry => entry.UnplacedFields == true) ? true : (bool?)null;
            return new IlMapEntry(status, single, changedCallees, candidates, entries, unplaced);
        }
        return new IlMapEntry(IlMapStatus.Ambiguous, null, changedCallees, candidates, entries);
    }

    /// <summary>
    /// A field keeps its readable name in the counterpart type. An obfuscated field is found by its
    /// place (<see cref="TypeMap.FieldPlaces"/>) or by the votes of the methods that use it
    /// (<see cref="FieldVoting"/>). Where neither settles it, the votes are listed, or without
    /// votes the counterpart's obfuscated fields of the same type, and none is picked.
    /// </summary>
    private IlMapEntry FieldEntry(FieldDefinition field)
    {
        var fields = methods.Fields;
        if (fields.Voted.TryGetValue(field, out var voted))
        {
            return new IlMapEntry(IlMapStatus.Field, BuildView.Key(voted), [], [FieldCandidate(voted, 1, fields.Votes[field][voted])]);
        }
        if (fields.Votes.TryGetValue(field, out var votes))
        {
            var listed = votes.OrderByDescending(vote => vote.Value).ThenBy(vote => BuildView.Key(vote.Key), StringComparer.Ordinal)
                .Select(vote => FieldCandidate(vote.Key, 0, vote.Value)).ToList();
            return new IlMapEntry(IlMapStatus.Ambiguous, null, [], listed);
        }
        if (types.Counterpart(field.DeclaringType) is not { } newType)
        {
            return new IlMapEntry(IlMapStatus.Field, null, [], []);
        }

        IReadOnlyList<FieldDefinition> matches;
        var places = fields.Places;
        if (ObfuscatedNames.IsObfuscated(field.Name))
        {
            matches = places.Old.TryGetValue(field, out var place)
                ? newType.Fields.Where(f => places.New.TryGetValue(f, out var other) && other == place).ToList()
                : newType.Fields.Where(f => ObfuscatedNames.IsObfuscated(f.Name) && newNames.Type(f.FieldType) == oldNames.Type(field.FieldType)).ToList();
            if (!places.Old.ContainsKey(field) && matches.Count > 0)
            {
                return new IlMapEntry(IlMapStatus.Ambiguous, null, [], matches.Select(f => FieldCandidate(f, 0)).ToList());
            }
        }
        else
        {
            var stable = ObfuscatedNames.StableMemberName(field.Name, ObfuscatedNames.UnknownField);
            matches = newType.Fields.Where(f => ObfuscatedNames.StableMemberName(f.Name, ObfuscatedNames.UnknownField) == stable).ToList();
        }

        return matches.Count switch
        {
            0 => new IlMapEntry(IlMapStatus.Missing, null, [], []),
            1 => new IlMapEntry(IlMapStatus.Field, BuildView.Key(matches[0]), [], [FieldCandidate(matches[0], 1)]),
            _ => new IlMapEntry(IlMapStatus.Ambiguous, null, [], matches.Select(f => FieldCandidate(f, 0)).ToList()),
        };
    }

    // For a field, the call sites are the instructions that read, write or load its address.
    private IlMapCandidate FieldCandidate(FieldDefinition field, double similarity, int? votes = null) =>
        new(BuildView.Key(field), similarity, newBuild.FieldUses(field), votes);
}
