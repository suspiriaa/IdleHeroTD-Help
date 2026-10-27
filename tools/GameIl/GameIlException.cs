namespace GameIl;

/// <summary>
/// An expected failure (bad arguments, a structure that does not resolve to exactly one answer).
/// The CLI prints the message on stderr and exits with <see cref="ExitCode"/>; nothing is guessed.
/// </summary>
public class GameIlException : Exception
{
    public const int FailureExitCode = 1;
    public const int UsageExitCode = 2;

    public int ExitCode { get; }

    public GameIlException(string message, int exitCode = FailureExitCode)
        : base(message)
    {
        ExitCode = exitCode;
    }

    public static GameIlException Usage(string message) => new(message, UsageExitCode);
}
