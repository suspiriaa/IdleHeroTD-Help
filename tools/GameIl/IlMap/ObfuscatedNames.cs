using System.Text.RegularExpressions;
using Mono.Cecil;

namespace GameIl;

/// <summary>
/// Which names of the game's assembly change from one build to the next. The obfuscator gives
/// classes, methods and private fields names of one to three lowercase letters; the compiler names
/// lambdas' caches, iterator state machines and backing fields after the method they belong to and
/// its position in the class (<c>&lt;endStatCheck&gt;d__486</c>), so those shift too.
/// </summary>
public static partial class ObfuscatedNames
{
    public const string UnknownType = "?T";
    public const string UnknownMethod = "?M";
    public const string UnknownField = "?F";

    [GeneratedRegex("^[a-z]{1,3}$")]
    private static partial Regex ObfuscatedPattern();

    [GeneratedRegex("<([a-z]{1,3})>")]
    private static partial Regex ObfuscatedInsideAngles();

    [GeneratedRegex("[0-9]+")]
    private static partial Regex Digits();

    /// <summary>A name the obfuscator gives: one to three lowercase letters.</summary>
    public static bool IsObfuscated(string name) => ObfuscatedPattern().IsMatch(name);

    public static bool IsCompilerGenerated(string name) => name.StartsWith('<');

    /// <summary>
    /// A method or field name that changes between builds, in any class of the assembly (classes
    /// with readable names carry obfuscated methods too).
    /// </summary>
    public static bool IsVolatileMember(string name) => IsObfuscated(name) || IsCompilerGenerated(name);

    /// <summary>
    /// A compiler-generated name with what changes between builds taken out: an obfuscated name
    /// between angle brackets becomes <c>?</c>, every number <c>#</c>
    /// (<c>&lt;hxc&gt;k__BackingField</c> → <c>&lt;?&gt;k__BackingField</c>, <c>&lt;endStatCheck&gt;d__486</c> → <c>&lt;endStatCheck&gt;d__#</c>).
    /// </summary>
    public static string StableCompilerName(string name) =>
        Digits().Replace(ObfuscatedInsideAngles().Replace(name, "<?>"), "#");

    /// <summary>
    /// A type that is recognised by its structure, not its name: an obfuscated name (top level in the
    /// global namespace, or nested) or a compiler-generated nested class.
    /// </summary>
    public static bool IsStructural(TypeDefinition type) =>
        type.IsNested
            ? IsObfuscated(type.Name) || IsCompilerGenerated(type.Name)
            : type.Namespace.Length == 0 && IsObfuscated(type.Name);

    /// <summary>A type whose full name can change: structural itself, or declared inside one that is.</summary>
    public static bool IsRenamed(TypeDefinition type) =>
        IsStructural(type) || (type.DeclaringType is { } outer && IsRenamed(outer));

    /// <summary>The part of a member name that stays from build to build.</summary>
    public static string StableMemberName(string name, string unknown) =>
        IsObfuscated(name) ? unknown : IsCompilerGenerated(name) ? StableCompilerName(name) : name;
}
