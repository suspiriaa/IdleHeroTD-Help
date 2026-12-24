using System.Globalization;
using GameIl.Interpreter;
using Mono.Cecil;

namespace GameIl;

/// <summary>
/// The values a field the code read is probed with, from its neutral-table entry:
/// <list type="bullet">
/// <item>a number list: each listed number other than the neutral one;</item>
/// <item><c>"enum:all"</c> (an enum field): each member of the field's enum other than the neutral one;</item>
/// <item><c>"enum:each"</c> (a list of an enum, neutral <c>"emptyList"</c>): each member as a single-element list;</item>
/// <item>a <c>"falseList"</c> field takes no <c>probes</c>: each index the run read is probed as true;</item>
/// <item>an <c>"object"</c> field is never probed; an <c>"unmodeled"</c> one cannot be read at all.</item>
/// </list>
/// A number or list field that is read but has no probes cannot be checked for dependence, which
/// is an error rather than "no dependency".
/// </summary>
public static class ProbePlan
{
    public static IReadOnlyList<ProbeValue> For(FieldRead read)
    {
        var entry = read.Entry;
        var form = entry.Neutral.Form;
        switch (form)
        {
            case NeutralForm.Object:
                return entry.Probes is null ? [] : throw Invalid(read, "is an \"object\"; objects are not probed, remove its probes");
            case NeutralForm.FalseList:
                return entry.Probes is null
                    ? read.Indices.Select(index => (ProbeValue)new TrueAtIndexProbe(index)).ToList()
                    : throw Invalid(read, "is a \"falseList\", which is probed at the indices the code reads; remove its probes");
            case NeutralForm.Unmodeled:
                throw Invalid(read, "is \"unmodeled\" and has no value to probe from");
        }

        var probes = entry.Probes
            ?? throw Invalid(read, "is read but has no probes, so whether an amount depends on it cannot be determined");
        return (probes.Mode, form) switch
        {
            (ProbeMode.Values, NeutralForm.Number) => probes.Values
                .Where(value => value != entry.Neutral.Number)
                .Select(value => (ProbeValue)new NumberProbe(value))
                .ToList(),
            (ProbeMode.EnumAll, NeutralForm.Number) => EnumMembers(read, read.Field.FieldType)
                .Where(member => member.Value != entry.Neutral.Number)
                .Select(member => (ProbeValue)new NumberProbe(member.Value, member.Name))
                .ToList(),
            (ProbeMode.EnumEach, NeutralForm.EmptyList) => EnumMembers(read, NeutralContext.ListElementType(read.Field))
                .Select(member => (ProbeValue)new SingleElementListProbe(member.Value, member.Name))
                .ToList(),
            _ => throw Invalid(read, $"has probes {Describe(probes.Mode)}, which do not fit its neutral value {entry.Neutral}"),
        };
    }

    private static IEnumerable<(string Name, int Value)> EnumMembers(FieldRead read, TypeReference? type)
    {
        var enumType = (type is null ? null : ClrTypes.LocalEnum(type))
            ?? throw Invalid(read, $"is {read.Field.FieldType.FullName}; enum probes need an enum of the assembly (or a list of one)");
        return enumType.Fields
            .Where(field => field.IsStatic && field.HasConstant)
            .Select(field => (field.Name, Convert.ToInt32(field.Constant, CultureInfo.InvariantCulture)));
    }

    private static string Describe(ProbeMode mode) => mode switch
    {
        ProbeMode.EnumAll => "\"enum:all\"",
        ProbeMode.EnumEach => "\"enum:each\"",
        _ => "of numbers",
    };

    private static GameIlException Invalid(FieldRead read, string problem) =>
        new($"Neutral table: field '{read.Field.Name}' ({read.Key}) {problem}.");
}
