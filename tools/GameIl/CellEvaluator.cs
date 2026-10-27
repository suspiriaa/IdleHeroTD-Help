using GameIl.Interpreter;
using Mono.Cecil;

namespace GameIl;

/// <summary>A probe that could not run to the end: probing <paramref name="Input"/> led the code to read unmodeled <paramref name="Needs"/>.</summary>
public sealed record UnresolvedProbe(string Input, string Needs);

/// <summary>
/// A cell's amount in the neutral context and what it depends on, each list sorted:
/// <list type="bullet">
/// <item><see cref="Changes"/>: inputs whose probes, each alone with every other input neutral, changed the amount;</item>
/// <item><see cref="Reads"/>: every field read in the neutral run or any probe run (the amount may depend on it);</item>
/// <item><see cref="Unresolved"/>: probes that stopped at unmodeled data.</item>
/// </list>
/// </summary>
public sealed record CellResult(
    int Amount,
    IReadOnlyList<string> Changes,
    IReadOnlyList<string> Reads,
    IReadOnlyList<UnresolvedProbe> Unresolved);

/// <summary>A cell that could not be resolved; the message names the cell (and the probe, if one was running).</summary>
public sealed class CellFailure : GameIlException
{
    public CellFailure(AmountCell cell, string message)
        : base(message)
    {
        Cell = cell;
    }

    public AmountCell Cell { get; }
}

/// <summary>
/// Runs the real amount method for one cell: once with every field neutral, then once per probe
/// value of each field that run read, with only that field changed. Every probe runs, so
/// <see cref="CellResult.Reads"/> covers what all of them read. A field the neutral run did not
/// read cannot change the amount under such a probe (the run is identical up to the first read),
/// so it is not probed. A probe that reads unmodeled data is unresolved, not a failure; anything
/// else that stops a run fails the cell.
/// </summary>
public sealed class CellEvaluator
{
    private readonly AssemblyIndex index;
    private readonly NeutralContext context;

    public CellEvaluator(AssemblyIndex index, NeutralContext context)
    {
        this.index = index;
        this.context = context;
    }

    public CellResult Evaluate(AmountCell cell)
    {
        var method = index.AmountMethods.TryGetValue(cell.Kind, out var amount)
            ? amount.Method
            : throw new CellFailure(cell, $"{cell.Label}: the index has no '{cell.Kind}' amount method.");
        var effect = AmountInvocation.FindEffect(index, cell.Effect)
            ?? throw new CellFailure(
                cell, $"{cell.Label}: {index.Enums[AssemblyIndex.HeroUpgradeEnum].FullName} has no member '{cell.Effect}'.");

        var neutral = Guard(cell, null, () => Run(cell, method, effect, probe: null));
        var neutralReads = context.Reads.OrderBy(read => read.Key, StringComparer.Ordinal).ToList();
        var reads = new SortedSet<string>(neutralReads.Select(read => read.Key), StringComparer.Ordinal);
        var changes = new List<string>();
        var unresolved = new SortedSet<UnresolvedProbe>(Comparer<UnresolvedProbe>.Create(CompareUnresolved));

        foreach (var read in neutralReads)
        {
            var changed = false;
            foreach (var value in Guard(cell, null, () => ProbePlan.For(read)))
            {
                var probe = new FieldProbe(read.Field.Name, value);
                var outcome = Guard(cell, probe, () => TryRun(cell, method, effect, probe));
                reads.UnionWith(context.Reads.Select(probeRead => probeRead.Key));
                if (outcome.Needs is { } needs)
                {
                    unresolved.Add(new UnresolvedProbe(read.Key, needs));
                }
                else if (!outcome.Amount.IsIdenticalTo(neutral))
                {
                    changed = true;
                }
            }
            if (changed)
            {
                changes.Add(read.Key);
            }
        }
        return new CellResult(neutral.AsI4, changes, reads.ToList(), unresolved.ToList());
    }

    private Value Run(AmountCell cell, MethodDefinition method, Value effect, FieldProbe? probe)
    {
        context.BeginRun(probe);
        return IlInterpreter.Invoke(method, AmountInvocation.Arguments(method, index, effect, cell.Slot), context);
    }

    // A probe run either ends with an amount or stops at unmodeled data (Needs is its key).
    private (Value Amount, string? Needs) TryRun(AmountCell cell, MethodDefinition method, Value effect, FieldProbe probe)
    {
        try
        {
            return (Run(cell, method, effect, probe), null);
        }
        catch (UnmodeledFieldException unmodeled)
        {
            return (default, unmodeled.Key);
        }
    }

    private static int CompareUnresolved(UnresolvedProbe? x, UnresolvedProbe? y)
    {
        var byInput = string.CompareOrdinal(x!.Input, y!.Input);
        return byInput != 0 ? byInput : string.CompareOrdinal(x.Needs, y.Needs);
    }

    // Expected failures (interpreter refusals, table problems) become a CellFailure naming the
    // cell and the probe; anything else is a bug and propagates.
    private static T Guard<T>(AmountCell cell, FieldProbe? probe, Func<T> action)
    {
        try
        {
            return action();
        }
        catch (GameIlException error) when (error is not CellFailure)
        {
            var during = probe is null ? "" : $" (probe {probe.FieldName} = {probe.Value.Describe()})";
            var type = error.GetType() == typeof(GameIlException) ? "" : $"{error.GetType().Name}: ";
            throw new CellFailure(cell, $"{cell.Label}{during}: {type}{error.Message}");
        }
    }
}
