namespace GameIl;

/// <summary>The <c>index</c> command: resolve roles, enums and amount methods, write index.json.</summary>
public static class IndexCommand
{
    private static readonly IReadOnlySet<string> AllowedOptions = new HashSet<string> { "assembly", "out" };

    public static int Run(IEnumerable<string> args)
    {
        var options = Options.Parse(args, AllowedOptions);
        using var assembly = GameAssembly.Open(options.Require("assembly"));

        var index = AssemblyIndex.Build(assembly);
        foreach (var note in index.Notes)
        {
            Console.Error.WriteLine($"note: {note}");
        }
        OutputFile.Write(options.Get("out"), index.ToDocument().ToJson());
        return 0;
    }
}
