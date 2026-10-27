using System.Security.Cryptography;
using Mono.Cecil;

namespace GameIl;

/// <summary>
/// An opened game assembly. Everything here is read-only and works on the one module; types
/// from other assemblies (UnityEngine, ...) are never resolved because they are not on disk.
/// </summary>
public sealed class GameAssembly : IDisposable
{
    private const int MaxListedMatches = 8;

    private readonly AssemblyDefinition definition;

    private GameAssembly(string path, AssemblyDefinition definition)
    {
        Path = path;
        this.definition = definition;
    }

    public string Path { get; }

    public ModuleDefinition Module => definition.MainModule;

    public static GameAssembly Open(string path)
    {
        if (!File.Exists(path))
        {
            throw new GameIlException($"Assembly not found: {path}");
        }

        try
        {
            // InMemory: read the image fully so the file is not held open.
            var parameters = new ReaderParameters { InMemory = true };
            return new GameAssembly(path, AssemblyDefinition.ReadAssembly(path, parameters));
        }
        catch (BadImageFormatException)
        {
            throw new GameIlException($"Not a .NET assembly: {path}");
        }
    }

    /// <summary>Lowercase hex SHA-256 of the assembly file.</summary>
    public string ComputeSha256()
    {
        using var stream = File.OpenRead(Path);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }

    /// <summary>Every type of the module, nested types included.</summary>
    public IEnumerable<TypeDefinition> AllTypes()
    {
        var pending = new Stack<TypeDefinition>(Module.Types.Reverse());
        while (pending.Count > 0)
        {
            var type = pending.Pop();
            yield return type;
            foreach (var nested in type.NestedTypes.Reverse())
            {
                pending.Push(nested);
            }
        }
    }

    public IEnumerable<MethodDefinition> AllMethods() => AllTypes().SelectMany(type => type.Methods);

    /// <summary>Finds a type by full name (<c>Outer/Nested</c> for nested types).</summary>
    public TypeDefinition? FindType(string fullName) => Module.GetType(fullName);

    /// <summary>
    /// Methods with a body selected by <c>name</c> or <c>Type::name</c>, where <c>Type</c> is a full or
    /// simple type name.
    /// </summary>
    public IReadOnlyList<MethodDefinition> FindMethods(string spec)
    {
        var separator = spec.LastIndexOf("::", StringComparison.Ordinal);
        var typeName = separator < 0 ? null : spec[..separator];
        var methodName = separator < 0 ? spec : spec[(separator + 2)..];

        return AllTypes()
            .Where(type => typeName is null || type.FullName == typeName || type.Name == typeName)
            .SelectMany(type => type.Methods)
            .Where(method => method.HasBody && method.Name == methodName)
            .ToList();
    }

    /// <summary>The one method <see cref="FindMethods"/> selects; none or several is an error.</summary>
    public MethodDefinition FindMethod(string spec)
    {
        var methods = FindMethods(spec);
        return methods.Count switch
        {
            1 => methods[0],
            0 => throw new GameIlException($"No method with a body matches '{spec}'."),
            _ => throw new GameIlException(
                $"'{spec}' matches {methods.Count} methods; qualify it as Type::name. "
                + $"First {Math.Min(methods.Count, MaxListedMatches)}: {string.Join("; ", methods.Take(MaxListedMatches).Select(m => m.FullName))}."),
        };
    }

    public void Dispose() => definition.Dispose();
}
