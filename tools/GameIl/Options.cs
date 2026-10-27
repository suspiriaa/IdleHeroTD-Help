namespace GameIl;

/// <summary>The <c>--name value</c> options of one command.</summary>
public sealed class Options
{
    private readonly Dictionary<string, string> values;

    private Options(Dictionary<string, string> values)
    {
        this.values = values;
    }

    /// <summary>Parses <c>--name value</c> pairs; any name outside <paramref name="allowed"/> is a usage error.</summary>
    public static Options Parse(IEnumerable<string> args, IReadOnlySet<string> allowed)
    {
        var values = new Dictionary<string, string>();
        using var tokens = args.GetEnumerator();
        while (tokens.MoveNext())
        {
            if (!tokens.Current.StartsWith("--", StringComparison.Ordinal))
            {
                throw GameIlException.Usage($"Unexpected argument '{tokens.Current}'.");
            }

            var name = tokens.Current[2..];
            if (!allowed.Contains(name))
            {
                throw GameIlException.Usage($"Unknown option '--{name}'. Allowed: {string.Join(", ", allowed.Select(a => "--" + a))}.");
            }
            if (!tokens.MoveNext() || tokens.Current.StartsWith("--", StringComparison.Ordinal))
            {
                throw GameIlException.Usage($"Option '--{name}' needs a value.");
            }
            if (!values.TryAdd(name, tokens.Current))
            {
                throw GameIlException.Usage($"Option '--{name}' was given more than once.");
            }
        }
        return new Options(values);
    }

    public string? Get(string name) => values.GetValueOrDefault(name);

    public string Require(string name) =>
        Get(name) ?? throw GameIlException.Usage($"Missing required option '--{name}'.");
}
