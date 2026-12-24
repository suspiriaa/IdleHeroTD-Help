using System.Globalization;

namespace GameIl;

// GameIl: inspects the game's obfuscated Assembly-CSharp.dll by structure, never by name.
//
//   GameIl index   --assembly <dll> [--out <index.json>]
//   GameIl dump-il --assembly <dll> (--index <index.json> --method synergy|milestone | --method-name <Type::name|name>) [--out <txt>]
//   GameIl eval    --assembly <dll> --index <index.json> --neutral <neutral.json>
//                  (--method synergy|milestone | --method-name <Type::name|name>) --effect <enumMemberName> --slot <n>
//   GameIl amounts --assembly <dll> --index <index.json> --master <master.json> --neutral <neutral.json> --out <amounts.json>
//   GameIl il-map  --old <dll> --new <dll> [--methods <list.txt>] --out <map.json>
//   GameIl member  --assembly <dll> --name <Type::name>
public static class Program
{
    private const string Usage =
        "usage:\n"
        + "  GameIl index   --assembly <dll> [--out <index.json>]\n"
        + "  GameIl dump-il --assembly <dll> (--index <index.json> --method synergy|milestone | --method-name <Type::name|name>) [--out <txt>]\n"
        + "  GameIl eval    --assembly <dll> --index <index.json> --neutral <neutral.json>\n"
        + "                 (--method synergy|milestone | --method-name <Type::name|name>) --effect <enumMemberName> --slot <n>\n"
        + "  GameIl amounts --assembly <dll> --index <index.json> --master <master.json> --neutral <neutral.json> --out <amounts.json>\n"
        + "  GameIl il-map  --old <dll> --new <dll> [--methods <list.txt>] --out <map.json>\n"
        + "  GameIl member  --assembly <dll> --name <Type::name>";

    private const int UnexpectedErrorExitCode = 70;

    public static int Main(string[] args)
    {
        UseInvariantCulture();

        try
        {
            return Run(args);
        }
        catch (GameIlException error)
        {
            Console.Error.WriteLine($"error: {Describe(error)}");
            if (error.ExitCode == GameIlException.UsageExitCode)
            {
                Console.Error.WriteLine(Usage);
            }
            return error.ExitCode;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine($"unexpected error: {error}");
            return UnexpectedErrorExitCode;
        }
    }

    private static int Run(string[] args)
    {
        if (args.Length == 0)
        {
            throw GameIlException.Usage("No command given.");
        }

        var commandArgs = args.Skip(1);
        return args[0] switch
        {
            "index" => IndexCommand.Run(commandArgs),
            "dump-il" => DumpIlCommand.Run(commandArgs),
            "eval" => EvalCommand.Run(commandArgs),
            "amounts" => AmountsCommand.Run(commandArgs),
            "il-map" => IlMapCommand.Run(commandArgs),
            "member" => MemberCommand.Run(commandArgs),
            _ => throw GameIlException.Usage($"Unknown command '{args[0]}'."),
        };
    }

    // Specific failures (e.g. UnsupportedOpcodeException) are reported with their type name.
    private static string Describe(GameIlException error) =>
        error.GetType() == typeof(GameIlException) ? error.Message : $"{error.GetType().Name}: {error.Message}";

    // The machine runs a Turkish locale (decimal comma); numbers in every output stay invariant.
    private static void UseInvariantCulture()
    {
        CultureInfo.DefaultThreadCurrentCulture = CultureInfo.InvariantCulture;
        CultureInfo.DefaultThreadCurrentUICulture = CultureInfo.InvariantCulture;
        CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
        CultureInfo.CurrentUICulture = CultureInfo.InvariantCulture;
    }
}
