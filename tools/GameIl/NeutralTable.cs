using System.Globalization;
using System.Text.Json;

namespace GameIl;

public enum NeutralForm
{
    Number,
    Object,
    EmptyList,
    FalseList,

    /// <summary>Structural or asset data (scene objects, prefab tables) the interpreter cannot honestly construct; reading it is refused.</summary>
    Unmodeled,
}

/// <summary>A neutral value: a number, or <c>"object"</c> / <c>"emptyList"</c> / <c>"falseList"</c> / <c>"unmodeled"</c>.</summary>
public sealed record NeutralValue(NeutralForm Form, double Number = 0)
{
    public override string ToString() => Form == NeutralForm.Number
        ? Number.ToString("R", CultureInfo.InvariantCulture)
        : JsonNamingPolicy.CamelCase.ConvertName(Form.ToString());
}

public enum ProbeMode
{
    /// <summary>Probe each listed number (a numeric field).</summary>
    Values,

    /// <summary><c>"enum:each"</c>: a list of an enum (neutral <c>"emptyList"</c>) holding each member alone in turn.</summary>
    EnumEach,

    /// <summary><c>"enum:all"</c>: an enum field set to each of its members in turn.</summary>
    EnumAll,
}

/// <summary>The values a field is probed with to find what an amount depends on (see <see cref="ProbePlan"/>).</summary>
public sealed record Probes(ProbeMode Mode, IReadOnlyList<double> Values);

/// <summary>One <c>fields</c> entry: the field's neutral value, its probes and the reason for the neutral value.</summary>
public sealed record NeutralField(string Name, NeutralValue Neutral, Probes? Probes, string Why);

/// <summary>
/// The neutral context file: the value of every game field, static and external call the amount
/// methods may touch, chosen so that it adds no bonus. Shape:
/// <code>
/// { "fields": { "&lt;field&gt;": { "neutral": &lt;number | "object" | "emptyList" | "falseList" | "unmodeled"&gt;,
///                            "probes": [&lt;numbers&gt;] | "enum:each" | "enum:all",   (optional)
///                            "why": "&lt;reason&gt;" } },
///   "statics": { "&lt;static field&gt;": &lt;neutral value&gt; },
///   "externalCalls": { "&lt;Type::method&gt;": "&lt;semantics&gt;" } }
/// </code>
/// Loading validates the shape strictly; nothing is defaulted.
/// </summary>
public sealed class NeutralTable
{
    private static readonly string[] SectionNames = ["fields", "statics", "externalCalls"];
    private static readonly string[] FieldEntryNames = ["neutral", "probes", "why"];

    private NeutralTable(
        IReadOnlyDictionary<string, NeutralField> fields,
        IReadOnlyDictionary<string, NeutralValue> statics,
        IReadOnlyDictionary<string, string> externalCalls)
    {
        Fields = fields;
        Statics = statics;
        ExternalCalls = externalCalls;
    }

    /// <summary>Instance fields by field name.</summary>
    public IReadOnlyDictionary<string, NeutralField> Fields { get; }

    /// <summary>Static fields by field name.</summary>
    public IReadOnlyDictionary<string, NeutralValue> Statics { get; }

    /// <summary>Semantics name by <c>Type::method</c> (type full name without generic arguments).</summary>
    public IReadOnlyDictionary<string, string> ExternalCalls { get; }

    public static NeutralTable Load(string path)
    {
        if (!File.Exists(path))
        {
            throw new GameIlException($"Neutral table not found: {path}");
        }

        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(path));
            return Parse(document.RootElement, path);
        }
        catch (JsonException error)
        {
            throw new GameIlException($"Neutral table {path} is not valid JSON ({error.Message})");
        }
    }

    private static NeutralTable Parse(JsonElement root, string source)
    {
        var sections = Entries(root, "the root", source, SectionNames);
        var missing = SectionNames.FirstOrDefault(name => !sections.ContainsKey(name));
        if (missing is not null)
        {
            throw Invalid(source, $"the root has no \"{missing}\" section.");
        }

        var fields = Entries(sections["fields"], "\"fields\"", source).ToDictionary(
            entry => entry.Key,
            entry => ParseField(entry.Key, entry.Value, source));
        var statics = Entries(sections["statics"], "\"statics\"", source).ToDictionary(
            entry => entry.Key,
            entry => ParseNeutral(entry.Value, $"statics.{entry.Key}", source));
        var externalCalls = Entries(sections["externalCalls"], "\"externalCalls\"", source).ToDictionary(
            entry => entry.Key,
            entry => ParseExternalCall(entry.Key, entry.Value, source));
        return new NeutralTable(fields, statics, externalCalls);
    }

    private static NeutralField ParseField(string name, JsonElement element, string source)
    {
        var where = $"fields.{name}";
        var entries = Entries(element, where, source, FieldEntryNames);
        if (!entries.TryGetValue("neutral", out var neutral))
        {
            throw Invalid(source, $"{where} has no \"neutral\" value.");
        }
        if (!entries.TryGetValue("why", out var why) || why.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(why.GetString()))
        {
            throw Invalid(source, $"{where} needs a non-empty \"why\" string.");
        }

        var probes = entries.TryGetValue("probes", out var probesElement) ? ParseProbes(probesElement, $"{where}.probes", source) : null;
        var neutralValue = ParseNeutral(neutral, $"{where}.neutral", source);
        if (neutralValue.Form == NeutralForm.Unmodeled && probes is not null)
        {
            throw Invalid(source, $"{where} is \"unmodeled\"; it has no value to probe from, so it takes no \"probes\".");
        }
        return new NeutralField(name, neutralValue, probes, why.GetString()!);
    }

    private static NeutralValue ParseNeutral(JsonElement element, string where, string source) => element.ValueKind switch
    {
        JsonValueKind.Number => new NeutralValue(NeutralForm.Number, element.GetDouble()),
        JsonValueKind.String => element.GetString() switch
        {
            "object" => new NeutralValue(NeutralForm.Object),
            "emptyList" => new NeutralValue(NeutralForm.EmptyList),
            "falseList" => new NeutralValue(NeutralForm.FalseList),
            "unmodeled" => new NeutralValue(NeutralForm.Unmodeled),
            var other => throw Invalid(source, $"{where} is \"{other}\"; expected a number, \"object\", \"emptyList\", \"falseList\" or \"unmodeled\"."),
        },
        _ => throw Invalid(source, $"{where} is {element.ValueKind}; expected a number, \"object\", \"emptyList\", \"falseList\" or \"unmodeled\"."),
    };

    private static Probes ParseProbes(JsonElement element, string where, string source)
    {
        if (element.ValueKind == JsonValueKind.String)
        {
            return element.GetString() switch
            {
                "enum:each" => new Probes(ProbeMode.EnumEach, []),
                "enum:all" => new Probes(ProbeMode.EnumAll, []),
                var other => throw Invalid(source, $"{where} is \"{other}\"; expected a list of numbers, \"enum:each\" or \"enum:all\"."),
            };
        }
        if (element.ValueKind != JsonValueKind.Array || element.GetArrayLength() == 0
            || element.EnumerateArray().Any(item => item.ValueKind != JsonValueKind.Number))
        {
            throw Invalid(source, $"{where} must be a non-empty list of numbers, \"enum:each\" or \"enum:all\".");
        }
        return new Probes(ProbeMode.Values, element.EnumerateArray().Select(item => item.GetDouble()).ToList());
    }

    private static string ParseExternalCall(string key, JsonElement element, string source)
    {
        var separator = key.IndexOf("::", StringComparison.Ordinal);
        if (separator <= 0 || separator + 2 >= key.Length)
        {
            throw Invalid(source, $"externalCalls key \"{key}\" is not of the form Type::method.");
        }
        if (element.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(element.GetString()))
        {
            throw Invalid(source, $"externalCalls.{key} must be a non-empty semantics name.");
        }
        return element.GetString()!;
    }

    // The members of a JSON object; duplicate names, and names outside allowedNames when given, are errors.
    private static Dictionary<string, JsonElement> Entries(
        JsonElement element, string where, string source, IReadOnlyCollection<string>? allowedNames = null)
    {
        if (element.ValueKind != JsonValueKind.Object)
        {
            throw Invalid(source, $"{where} must be a JSON object.");
        }

        var entries = new Dictionary<string, JsonElement>();
        foreach (var property in element.EnumerateObject())
        {
            if (allowedNames is not null && !allowedNames.Contains(property.Name))
            {
                throw Invalid(source, $"{where} has an unknown entry \"{property.Name}\" (allowed: {string.Join(", ", allowedNames)}).");
            }
            if (!entries.TryAdd(property.Name, property.Value))
            {
                throw Invalid(source, $"{where} lists \"{property.Name}\" twice.");
            }
        }
        return entries;
    }

    private static GameIlException Invalid(string source, string problem) => new($"Neutral table {source}: {problem}");
}
