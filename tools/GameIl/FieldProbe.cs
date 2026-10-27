using System.Globalization;

namespace GameIl;

/// <summary>A non-neutral value one field is set to while every other field stays neutral.</summary>
public abstract record ProbeValue
{
    public abstract string Describe();
}

/// <summary>A number (for an enum, one member's value; <paramref name="Name"/> is the member).</summary>
public sealed record NumberProbe(double Number, string? Name = null) : ProbeValue
{
    public override string Describe() =>
        Name ?? Number.ToString("R", CultureInfo.InvariantCulture);
}

/// <summary>A list holding one enum member (<c>"enum:each"</c> on a list of an enum).</summary>
public sealed record SingleElementListProbe(int Member, string MemberName) : ProbeValue
{
    public override string Describe() => $"[{MemberName}]";
}

/// <summary>An all-false list that is true at one index (a <c>"falseList"</c> field).</summary>
public sealed record TrueAtIndexProbe(int Index) : ProbeValue
{
    public override string Describe() => $"true at [{Index.ToString(CultureInfo.InvariantCulture)}]";
}

/// <summary>Field <paramref name="FieldName"/> takes <paramref name="Value"/> instead of its neutral value.</summary>
public sealed record FieldProbe(string FieldName, ProbeValue Value);
