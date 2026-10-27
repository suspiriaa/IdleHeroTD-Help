using System.Globalization;
using System.Security.Cryptography;
using Mono.Cecil;

namespace GameIl;

/// <summary>
/// The <c>amounts</c> command: for every synergy and milestone cell the master data uses, run the
/// game's real amount method in the neutral context, then probe which context fields the amount
/// depends on (<see cref="CellEvaluator"/>). The index is built once and every cell is
/// interpreted in this one process. --out is written only when every cell resolves; otherwise
/// all failing cells are listed on stderr and the exit code is 1.
/// </summary>
public static class AmountsCommand
{
    private static readonly IReadOnlySet<string> AllowedOptions =
        new HashSet<string> { "assembly", "index", "master", "neutral", "out" };

    public static int Run(IEnumerable<string> args)
    {
        var options = Options.Parse(args, AllowedOptions);
        var neutralPath = options.Require("neutral");
        var outPath = options.Require("out");

        using var assembly = GameAssembly.Open(options.Require("assembly"));
        // index.json must belong to this assembly; the resolved definitions come from the same resolver that wrote it.
        IndexDocument.ReadFor(options.Require("index"), assembly);
        var index = AssemblyIndex.Build(assembly);
        var table = NeutralTable.Load(neutralPath);
        var cells = InOutputOrder(MasterCells.Read(options.Require("master")), index);

        var evaluator = new CellEvaluator(index, new NeutralContext(table, OwnerNames(index)));
        var results = new List<KeyValuePair<AmountCell, CellResult>>();
        var failures = new List<CellFailure>();
        foreach (var cell in cells)
        {
            try
            {
                results.Add(new(cell, evaluator.Evaluate(cell)));
            }
            catch (CellFailure failure)
            {
                failures.Add(failure);
            }
        }

        if (failures.Count > 0)
        {
            throw new GameIlException(
                $"{failures.Count} of {cells.Count} cells could not be resolved; {outPath} was not written:\n"
                + string.Join("\n", failures.Select(failure => $"  {failure.Message}")));
        }

        OutputFile.WriteAtomically(outPath, AmountsDocument.ToJson(results, Sha256Of(neutralPath)));
        return 0;
    }

    // Kind (synergy, milestone), effect in hero-upgrade enum order, slot ascending. An effect the
    // enum lacks sorts last by name; its cell fails with that reason.
    private static List<AmountCell> InOutputOrder(IReadOnlyList<AmountCell> cells, AssemblyIndex index)
    {
        var effectOrder = index.Enums[AssemblyIndex.HeroUpgradeEnum].Fields
            .Where(field => field.IsStatic && field.HasConstant)
            .ToDictionary(field => field.Name, field => Convert.ToInt64(field.Constant, CultureInfo.InvariantCulture));
        var kinds = AmountsDocument.Kinds.ToList();
        return cells
            .OrderBy(cell => kinds.IndexOf(cell.Kind))
            .ThenBy(cell => effectOrder.GetValueOrDefault(cell.Effect, long.MaxValue))
            .ThenBy(cell => cell.Effect, StringComparer.Ordinal)
            .ThenBy(cell => cell.Slot)
            .ToList();
    }

    // A field's key is "<owner>.<field>": the owner is the role of its declaring type (index
    // roles), or the type's own name when it has no role (e.g. a singleton without a role).
    private static Func<TypeReference, string> OwnerNames(AssemblyIndex index)
    {
        var roleByType = new Dictionary<string, string>();
        foreach (var (role, type) in index.Roles)
        {
            if (type is not null && !roleByType.TryAdd(type.FullName, role))
            {
                throw new GameIlException($"Class {type.FullName} has two roles ({roleByType[type.FullName]}, {role}); its fields' keys would be ambiguous.");
            }
        }
        return type => roleByType.GetValueOrDefault(type.FullName, type.FullName);
    }

    private static string Sha256Of(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }
}
