using System.Text.Json;

namespace GameIl;

/// <summary>One amount the app uses: a synergy (effect, slot) or a milestone (effect, index).</summary>
public sealed record AmountCell(string Kind, string Effect, int Slot)
{
    public string Label => $"{Kind} {Effect}#{Slot}";
}

/// <summary>
/// The cells the master data uses: every hero's synergies[].(upgradeName, slot) and every hero's
/// milestoneUpgrades[index].name, each distinct cell once. The shape is checked strictly.
/// </summary>
public static class MasterCells
{
    public static IReadOnlyList<AmountCell> Read(string path)
    {
        if (!File.Exists(path))
        {
            throw new GameIlException($"Master data not found: {path}");
        }

        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(path));
            return Cells(document.RootElement, path);
        }
        catch (JsonException error)
        {
            throw new GameIlException($"Master data {path} is not valid JSON ({error.Message})");
        }
    }

    // Distinct cells in the order the master data first uses them.
    private static List<AmountCell> Cells(JsonElement root, string source)
    {
        var cells = new OrderedCells();
        var heroes = Array(root, "heroes", "the root", source);
        for (var heroIndex = 0; heroIndex < heroes.Count; heroIndex++)
        {
            var where = $"heroes[{heroIndex}]";
            var synergies = Array(heroes[heroIndex], "synergies", where, source);
            for (var i = 0; i < synergies.Count; i++)
            {
                var synergyWhere = $"{where}.synergies[{i}]";
                cells.Add(new AmountCell(
                    AmountKinds.Synergy,
                    String(synergies[i], "upgradeName", synergyWhere, source),
                    Integer(synergies[i], "slot", synergyWhere, source)));
            }

            var milestones = Array(heroes[heroIndex], "milestoneUpgrades", where, source);
            for (var i = 0; i < milestones.Count; i++)
            {
                cells.Add(new AmountCell(AmountKinds.Milestone, String(milestones[i], "name", $"{where}.milestoneUpgrades[{i}]", source), i));
            }
        }
        return cells.Items;
    }

    private sealed class OrderedCells
    {
        private readonly HashSet<AmountCell> seen = new();

        public List<AmountCell> Items { get; } = new();

        public void Add(AmountCell cell)
        {
            if (seen.Add(cell))
            {
                Items.Add(cell);
            }
        }
    }

    private static List<JsonElement> Array(JsonElement owner, string name, string where, string source) =>
        Property(owner, name, where, source) is { ValueKind: JsonValueKind.Array } array
            ? array.EnumerateArray().ToList()
            : throw Invalid(source, $"{where}.{name} must be an array.");

    private static string String(JsonElement owner, string name, string where, string source) =>
        Property(owner, name, where, source) is { ValueKind: JsonValueKind.String } text && !string.IsNullOrWhiteSpace(text.GetString())
            ? text.GetString()!
            : throw Invalid(source, $"{where}.{name} must be a non-empty string.");

    private static int Integer(JsonElement owner, string name, string where, string source) =>
        Property(owner, name, where, source) is { ValueKind: JsonValueKind.Number } number && number.TryGetInt32(out var value)
            ? value
            : throw Invalid(source, $"{where}.{name} must be an integer.");

    private static JsonElement Property(JsonElement owner, string name, string where, string source)
    {
        if (owner.ValueKind != JsonValueKind.Object)
        {
            throw Invalid(source, $"{where} must be an object.");
        }
        return owner.TryGetProperty(name, out var value) ? value : throw Invalid(source, $"{where} has no \"{name}\".");
    }

    private static GameIlException Invalid(string source, string problem) => new($"Master data {source}: {problem}");
}
