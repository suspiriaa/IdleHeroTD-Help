using System.Text.Encodings.Web;
using System.Text.Json;

namespace GameIl;

/// <summary>
/// The <c>member</c> command: whether <c>Type::name</c> names a method, a field or nothing in an
/// assembly, written as <c>{ "name": …, "kind": "method" | "field" | "none" }</c>. A missing type or
/// member is the answer <c>none</c>, not an error.
/// </summary>
public static class MemberCommand
{
    public const string Method = "method";
    public const string Field = "field";
    public const string None = "none";

    private static readonly IReadOnlySet<string> AllowedOptions = new HashSet<string> { "assembly", "name" };

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public static int Run(IEnumerable<string> args)
    {
        var options = Options.Parse(args, AllowedOptions);
        var name = options.Require("name");
        using var assembly = GameAssembly.Open(options.Require("assembly"));
        Console.Out.Write(JsonSerializer.Serialize(new MemberAnswer(name, Kind(assembly, name)), JsonOptions) + "\n");
        return 0;
    }

    public static string Kind(GameAssembly assembly, string name)
    {
        var separator = name.LastIndexOf("::", StringComparison.Ordinal);
        if (separator <= 0)
        {
            throw GameIlException.Usage($"'{name}' is not a Type::name.");
        }
        var member = name[(separator + 2)..];
        if (assembly.FindType(name[..separator]) is not { } type)
        {
            return None;
        }
        if (type.Methods.Any(method => method.Name == member))
        {
            return Method;
        }
        return type.Fields.Any(field => field.Name == member) ? Field : None;
    }

    private sealed record MemberAnswer(string Name, string Kind);
}
