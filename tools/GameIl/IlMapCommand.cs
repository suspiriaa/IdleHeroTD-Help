namespace GameIl;

/// <summary>
/// The <c>il-map</c> command: map the methods of one game build onto the next by their bodies, so
/// evidence quoting the old build's obfuscated names can be carried to the new names where the code
/// did not change, and checked by hand where it did.
/// <c>--methods</c> names one <c>Type::member</c> per line (blank lines and <c># comments</c> are
/// skipped); without it every method of the old build is mapped.
/// </summary>
public static class IlMapCommand
{
    private static readonly IReadOnlySet<string> AllowedOptions = new HashSet<string> { "old", "new", "methods", "out" };

    public static int Run(IEnumerable<string> args)
    {
        var options = Options.Parse(args, AllowedOptions);
        var outPath = options.Require("out");
        var names = options.Get("methods") is { } listPath ? ReadNames(listPath) : null;

        using var oldAssembly = GameAssembly.Open(options.Require("old"));
        using var newAssembly = GameAssembly.Open(options.Require("new"));
        var oldBuild = BuildView.Load(oldAssembly);
        var newBuild = BuildView.Load(newAssembly);

        var mapping = IlMapper.Map(oldBuild, newBuild);
        var report = new IlMapReport(oldBuild, newBuild, mapping.Types, mapping.Methods);
        OutputFile.Write(outPath, report.Document(names ?? report.AllMethodNames()).ToJson());
        return 0;
    }

    private static IReadOnlyList<string> ReadNames(string path)
    {
        if (!File.Exists(path))
        {
            throw new GameIlException($"Method list not found: {path}");
        }
        return File.ReadAllLines(path)
            .Select(line => line.Trim())
            .Where(line => line.Length > 0 && !line.StartsWith('#'))
            .Distinct(StringComparer.Ordinal)
            .ToList();
    }
}
