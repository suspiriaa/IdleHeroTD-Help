using Mono.Cecil;

namespace GameIl;

/// <summary>The <c>dump-il</c> command: print one method's IL as text.</summary>
public static class DumpIlCommand
{
    private static readonly IReadOnlySet<string> AllowedOptions =
        new HashSet<string> { "assembly", "index", "method", "method-name", "out" };

    public static int Run(IEnumerable<string> args)
    {
        var options = Options.Parse(args, AllowedOptions);
        using var assembly = GameAssembly.Open(options.Require("assembly"));

        var method = options.Get("method-name") is { } methodName
            ? FindByName(assembly, options, methodName)
            : FindByIndex(assembly, options);
        OutputFile.Write(options.Get("out"), IlText.Dump(method));
        return 0;
    }

    private static MethodDefinition FindByName(GameAssembly assembly, Options options, string methodName)
    {
        if (options.Get("index") is not null || options.Get("method") is not null)
        {
            throw GameIlException.Usage("Use either --method-name or --index with --method, not both.");
        }
        return assembly.FindMethod(methodName);
    }

    private static MethodDefinition FindByIndex(GameAssembly assembly, Options options)
    {
        var kind = options.Require("method");
        var document = IndexDocument.ReadFor(options.Require("index"), assembly);
        if (!document.AmountMethods.TryGetValue(kind, out var entry))
        {
            throw GameIlException.Usage(
                $"Unknown --method '{kind}'. The index has: {string.Join(", ", document.AmountMethods.Keys)}.");
        }

        return assembly.FindMethod($"{entry.DeclaringType}::{entry.Name}");
    }
}
