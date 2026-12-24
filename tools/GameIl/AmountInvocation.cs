using System.Globalization;
using GameIl.Interpreter;
using Mono.Cecil;

namespace GameIl;

/// <summary>How the commands call an amount method: which effect value and which arguments.</summary>
public static class AmountInvocation
{
    /// <summary>The hero-upgrade enum member named <paramref name="name"/>, as the int32 the IL compares with; <c>null</c> if there is none.</summary>
    public static Value? FindEffect(AssemblyIndex index, string name)
    {
        var member = index.Enums[AssemblyIndex.HeroUpgradeEnum].Fields
            .FirstOrDefault(field => field.IsStatic && field.HasConstant && field.Name == name);
        return member is null ? null : Value.I4(Convert.ToInt32(member.Constant, CultureInfo.InvariantCulture));
    }

    /// <summary>
    /// Supplies each parameter by its type: a fresh stub for the hero, the effect for the
    /// hero-upgrade enum, the slot (or milestone index) for the Int32. Any other parameter, or two
    /// of one type, cannot be supplied.
    /// </summary>
    public static Value[] Arguments(MethodDefinition method, AssemblyIndex index, Value effect, int slot)
    {
        if (method.HasThis)
        {
            throw new GameIlException($"Only static methods can be run; {method.FullName} is an instance method.");
        }

        var hero = index.Roles[RoleNames.Hero]!;
        var upgrade = index.Enums[AssemblyIndex.HeroUpgradeEnum];
        var seenTypes = new HashSet<string>();
        var arguments = new Value[method.Parameters.Count];
        foreach (var parameter in method.Parameters)
        {
            var type = parameter.ParameterType;
            if (!seenTypes.Add(type.FullName))
            {
                throw new GameIlException($"Cannot tell the parameters of {method.FullName} apart: more than one is {type.FullName}.");
            }
            arguments[parameter.Index] =
                type.FullName == hero.FullName ? Value.Ref(new StubObject($"argument '{parameter.Name}'"))
                : type.FullName == upgrade.FullName ? effect
                : type.MetadataType == MetadataType.Int32 ? Value.I4(slot)
                : throw new GameIlException(
                    $"Cannot supply parameter '{parameter.Name}' ({type.FullName}) of {method.FullName}; "
                    + $"only the hero ({hero.FullName}), the effect ({upgrade.FullName}) and the slot (System.Int32) are known.");
        }
        return arguments;
    }
}
