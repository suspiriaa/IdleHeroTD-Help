using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace GameIl;

/// <summary>
/// amounts.json: per kind, effect and slot the neutral amount; the same cells' dependencies
/// (<c>changes</c>, <c>reads</c>, <c>unresolved</c>) with <c>dependenciesComplete</c> and a note
/// explaining them; and the SHA-256 of the neutral table used. Kinds are synergy then milestone;
/// effects and slots keep the order of <c>ordered</c>, so a stable cell order gives a stable file.
/// </summary>
public static class AmountsDocument
{
    public static readonly IReadOnlyList<string> Kinds = [AmountKinds.Synergy, AmountKinds.Milestone];

    /// <summary>
    /// Always false: single-input probing cannot reach inputs that act only behind two or more
    /// simultaneous non-neutral gates (see <see cref="DependencyNotes"/>), so an input absent from
    /// every list is not proof that it has no effect on the amount.
    /// </summary>
    public const bool DependenciesComplete = false;

    public const string DependencyNotes =
        "Per cell: reads = every context field the amount method read in the neutral run or in any single-input probe run, "
        + "so the amount may depend on it (it also lists inputs that act only together with one other non-neutral input, "
        + "and multipliers whose effect rounding hides); changes = inputs whose probe values, each tried alone with every "
        + "other input neutral, changed the amount (observed by single-input probing); unresolved = probes that could not "
        + "finish because they needed data marked \"unmodeled\" in the neutral table (input = the probed input, needs = the "
        + "unmodeled field it reached). Inputs reached only when two or more other inputs are non-neutral at the same time "
        + "(e.g. behind onMapNum == 6 && astralMapPerks == misc, or placementNum >= 0 && statHighestWave >= 25000) are read "
        + "in none of these runs and can be absent from all three lists.";

    public static string ToJson(IReadOnlyList<KeyValuePair<AmountCell, CellResult>> ordered, string neutralContextSha256)
    {
        using var buffer = new MemoryStream();
        var options = new JsonWriterOptions { Indented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
        using (var writer = new Utf8JsonWriter(buffer, options))
        {
            writer.WriteStartObject();
            foreach (var kind in Kinds)
            {
                WriteCells(writer, kind, ordered, (cellWriter, name, result) => cellWriter.WriteNumber(name, result.Amount));
            }
            writer.WriteStartObject("dependencies");
            foreach (var kind in Kinds)
            {
                WriteCells(writer, kind, ordered, WriteDependencies);
            }
            writer.WriteEndObject();
            writer.WriteBoolean("dependenciesComplete", DependenciesComplete);
            writer.WriteString("dependencyNotes", DependencyNotes);
            writer.WriteString("neutralContextSha256", neutralContextSha256);
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buffer.ToArray()) + "\n";
    }

    private static void WriteCells(
        Utf8JsonWriter writer,
        string kind,
        IReadOnlyList<KeyValuePair<AmountCell, CellResult>> ordered,
        Action<Utf8JsonWriter, string, CellResult> writeCell)
    {
        writer.WriteStartObject(kind);
        foreach (var effect in ordered.Where(entry => entry.Key.Kind == kind).GroupBy(entry => entry.Key.Effect))
        {
            writer.WriteStartObject(effect.Key);
            foreach (var (cell, result) in effect)
            {
                writeCell(writer, cell.Slot.ToString(CultureInfo.InvariantCulture), result);
            }
            writer.WriteEndObject();
        }
        writer.WriteEndObject();
    }

    private static void WriteDependencies(Utf8JsonWriter writer, string name, CellResult result)
    {
        writer.WriteStartObject(name);
        WriteStrings(writer, "changes", result.Changes);
        WriteStrings(writer, "reads", result.Reads);
        writer.WriteStartArray("unresolved");
        foreach (var probe in result.Unresolved)
        {
            writer.WriteStartObject();
            writer.WriteString("input", probe.Input);
            writer.WriteString("needs", probe.Needs);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
        writer.WriteEndObject();
    }

    private static void WriteStrings(Utf8JsonWriter writer, string name, IEnumerable<string> values)
    {
        writer.WriteStartArray(name);
        foreach (var value in values)
        {
            writer.WriteStringValue(value);
        }
        writer.WriteEndArray();
    }
}
