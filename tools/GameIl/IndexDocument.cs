using System.Text.Encodings.Web;
using System.Text.Json;

namespace GameIl;

/// <summary>The shape of index.json (property names are camelCase on disk).</summary>
public sealed record IndexDocument(
    string AssemblySha256,
    IReadOnlyDictionary<string, string?> Roles,
    IReadOnlyDictionary<string, EnumEntry> Enums,
    IReadOnlyDictionary<string, AmountMethodEntry> AmountMethods,
    IReadOnlyDictionary<string, IReadOnlyList<string>>? ExcludedSiblings = null)
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public string ToJson() => JsonSerializer.Serialize(this, JsonOptions) + "\n";

    public static IndexDocument Read(string path)
    {
        if (!File.Exists(path))
        {
            throw new GameIlException($"Index file not found: {path}");
        }

        try
        {
            return JsonSerializer.Deserialize<IndexDocument>(File.ReadAllText(path), JsonOptions)
                ?? throw new GameIlException($"Index file is empty: {path}");
        }
        catch (JsonException error)
        {
            throw new GameIlException($"Index file is not valid: {path} ({error.Message})");
        }
    }

    /// <summary>Reads index.json and checks that it was built for <paramref name="assembly"/>.</summary>
    public static IndexDocument ReadFor(string path, GameAssembly assembly)
    {
        var document = Read(path);
        if (document.AssemblySha256 != assembly.ComputeSha256())
        {
            throw new GameIlException("The index was built for a different assembly (SHA-256 mismatch); run 'index' again.");
        }
        return document;
    }
}

public sealed record EnumMemberEntry(string Name, long Value);

public sealed record EnumEntry(string Type, IReadOnlyList<EnumMemberEntry> Members);

public sealed record AmountMethodEntry(string DeclaringType, string Name, int CallSites);
