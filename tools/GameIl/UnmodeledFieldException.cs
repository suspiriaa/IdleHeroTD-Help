using GameIl.Interpreter;

namespace GameIl;

/// <summary>
/// The code read a field the neutral table marks <c>"unmodeled"</c>: structural or asset data
/// (scene objects, prefab tables) that the interpreter does not construct, so there is no honest
/// value to continue with. In a neutral run this is an error; in a probe run it ends that probe,
/// which is then reported as unresolved.
/// </summary>
public sealed class UnmodeledFieldException : InterpreterException
{
    public UnmodeledFieldException(string key, string member)
        : base($"Field {member} is \"unmodeled\" in the neutral table: its only honest value is scene/asset data the interpreter does not construct.")
    {
        Key = key;
    }

    /// <summary>The field's <c>&lt;owner&gt;.&lt;field&gt;</c> key.</summary>
    public string Key { get; }
}
