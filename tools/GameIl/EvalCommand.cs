using System.Globalization;
using GameIl.Interpreter;
using Mono.Cecil;

namespace GameIl;

/// <summary>
/// The <c>eval</c> command (for tests): interpret one method for one effect and slot under a
/// neutral table and print <c>{"value":&lt;number&gt;}</c>. Interpreter failures exit with 1 and
/// name the exception type on stderr.
/// </summary>
public static class EvalCommand
{
    private static readonly IReadOnlySet<string> AllowedOptions =
        new HashSet<string> { "assembly", "index", "neutral", "method", "method-name", "effect", "slot" };

    public static int Run(IEnumerable<string> args)
    {
        var options = Options.Parse(args, AllowedOptions);
        if ((options.Get("method") is null) == (options.Get("method-name") is null))
        {
            throw GameIlException.Usage("Give exactly one of --method and --method-name.");
        }
        var slot = ParseSlot(options.Require("slot"));
        var effectName = options.Require("effect");

        using var assembly = GameAssembly.Open(options.Require("assembly"));
        // index.json must belong to this assembly; the resolved definitions come from the same resolver that wrote it.
        IndexDocument.ReadFor(options.Require("index"), assembly);
        var index = AssemblyIndex.Build(assembly);
        var context = new NeutralContext(NeutralTable.Load(options.Require("neutral")));

        var method = options.Get("method-name") is { } methodName
            ? assembly.FindMethod(methodName)
            : AmountMethod(index, options.Require("method"));
        var effect = AmountInvocation.FindEffect(index, effectName)
            ?? throw GameIlException.Usage(
                $"Unknown --effect '{effectName}': {index.Enums[AssemblyIndex.HeroUpgradeEnum].FullName} has no such member.");
        context.BeginRun();
        var result = IlInterpreter.Invoke(method, AmountInvocation.Arguments(method, index, effect, slot), context);
        OutputFile.Write(null, $"{{\"value\":{FormatNumber(result, method)}}}\n");
        return 0;
    }

    private static MethodDefinition AmountMethod(AssemblyIndex index, string kind) =>
        index.AmountMethods.TryGetValue(kind, out var amount)
            ? amount.Method
            : throw GameIlException.Usage($"Unknown --method '{kind}'. Known: {string.Join(", ", index.AmountMethods.Keys)}.");

    private static int ParseSlot(string text) =>
        int.TryParse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var slot)
            ? slot
            : throw GameIlException.Usage($"--slot must be an integer, got '{text}'.");

    private static string FormatNumber(Value result, MethodDefinition method) => result.Kind switch
    {
        ValueKind.I4 => result.AsI4.ToString(CultureInfo.InvariantCulture),
        ValueKind.I8 => result.AsI8.ToString(CultureInfo.InvariantCulture),
        ValueKind.R4 when float.IsFinite(result.AsR4) => result.AsR4.ToString("R", CultureInfo.InvariantCulture),
        ValueKind.R8 when double.IsFinite(result.AsR8) => result.AsR8.ToString("R", CultureInfo.InvariantCulture),
        _ => throw new GameIlException($"{method.FullName} returned {result}, which is not a finite number."),
    };
}
