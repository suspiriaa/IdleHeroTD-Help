// Synthetic stand-in for the game's Assembly-CSharp.dll, used by the GameIl tests.
//
// It carries the same role signatures, enum shapes and amount-method shapes as the real
// assembly, under readable names. The types live in the global namespace on purpose: that is
// where the game keeps its own classes, and the index reports them by full name.
//
// The amount-method bodies mirror the IL patterns of the game's own amount tables (if/else
// chains that compile to beq/bne.un chains, a table shared by several effects, exact slot
// matches followed by a range branch, a brtrue for index 0, ldc.i4.s operands, a float
// multiplier read from the data manager singleton, int rounding). They are written as if/else
// chains on purpose: a C# switch would compile to a jump table instead.

// --- Enums -----------------------------------------------------------------------------------

public enum FxHeroId { h0, h1, h2 }

public enum FxStyle { Balanced = 0, Fighter = 1, Synergist = 2 }

// 12 members: values 9..11 compile to ldc.i4.s, the short form the interpreter must widen.
public enum FxUpgrade { e0, e1, e2, e3, e4, e5, e6, e7, e8, e9, e10, e11 }

// --- Role classes (serialized-field signatures) ----------------------------------------------

public class FxButton
{
}

public class FxHero
{
    public string heroName = "";
    public FxHeroId heroId;
    public FxHero? synergyHero1;
    public List<FxUpgrade> listMilestoneUpgrades = new();
    public FxHeroData heroData = new();
}

public class FxHeroData
{
    public FxHeroId heroId;
    public FxStyle combatStyle;
    public int rank;
}

public class FxHeroManager
{
    public List<int> milestoneRequiredLevels = new();
}

public class FxDataManager
{
    public static FxDataManager Instance = new();

    public List<string> listHeroDataActive = new();
    public List<string> listHeroDataPrefabs = new();

    // Percent bonus on every synergy amount (in the fixture's neutral table).
    public int bonus;

    // Deliberately absent from the fixture's neutral table.
    public int secretBonus;

    // A List<bool> of completed challenges ("falseList" in the neutral table).
    public List<bool> challengeFlags = new();

    // Equipped perks ("emptyList", probed with each perk alone).
    public List<FxPerk> equippedPerks = new();

    // Stands in for the game's asset-built perk cells ("unmodeled": no honest neutral value).
    public List<int> perkCells = new();
}

public enum FxPerk { None = 0, Doubler = 1, Leveled = 2 }

// A class with an overridable method: a callvirt into it cannot be resolved for a stub.
public class FxShape
{
    public static FxShape Instance = new();

    public virtual int Sides()
    {
        return 0;
    }
}

public class FxStyleCell
{
    // Only for FxEvalCases; static, so not part of the role signature.
    public static FxStyleCell Instance = new();

    public FxStyle combatStyle;

    // A non-virtual instance method: C# calls it with callvirt, which the interpreter runs.
    public int Twice(int value)
    {
        return value * 2;
    }
    public int rankReq;
    public FxButton? checkboxButton;
}

public class FxSynergyCell
{
    public int synergyNum;
    public int rankReq;
}

public class FxSprite
{
}

public class FxTransform
{
}

// Stands in for the enemy manager, which lists the path points of every map.
public class FxEnemyManager
{
    public List<FxTransform> pathForest = new();
    public List<FxTransform> pathSnow = new();
    public List<FxTransform> pathAstral = new();
}

// Stands in for the UI class that holds one picture per map.
public class FxMapIconList
{
    public FxSprite? mapIcon0;
    public FxSprite? mapIcon6;
    public List<FxSprite> listMapIcons = new();
}

// --- Upgrade tree cells ------------------------------------------------------------------------
// Like the game's cell classes they repeat each other's fields: research and tournament differ
// only in the type of baseCost, ultimus adds tokenColor to the tournament fields, weekly drops
// multCost, gems drops upgradeNum. Only the fields that make up the signatures are kept.

// Stands in for the upgrade type object a cell points to.
public class FxUpgradeType
{
}

public class FxResearchCell
{
    public int waveReq;
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int statAmt;
    public float baseCost;
    public float multCost;
    public FxButton? maxCover;
}

public class FxPrestigeCell
{
    public int waveReq;
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public double baseCost;
    public float multCost;
    public bool overrideFormulaEndGameUpgrade;
    public FxButton? maxCover;
}

public class FxTechCell
{
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public int multCost;
    public FxTechCell? prevReqCell1;
    public int prevReqLevel1;
    public int waveRequired;
    public bool isSupremeCell;
}

public class FxTournamentCell
{
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public int multCost;
    public int waveReq;
    public FxButton? maxCover;
}

public class FxWeeklyCell
{
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public int waveReq;
    public FxButton? maxCover;
}

public class FxUltimusCell
{
    // Nested, like the game's own token colour enum.
    public enum TokenColor { Blue, Red, Green, Supreme }

    public TokenColor tokenColor;
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public int multCost;
    public int waveReq;
    public FxButton? maxCover;
}

public class FxGemsCell
{
    public FxUpgradeType? upgrade;
    public int baseCost;
    public int waveReq;
    public FxButton? maxCover;
}

public class FxMasteryCell
{
    public FxUpgradeType? upgrade;
    public int baseCost;
    public int stopCostIncreaseAtLevel;
    public FxButton? maxCover;
}

// --- Amount methods --------------------------------------------------------------------------

public static class FxAmounts
{
    // The amount method the game really uses: static, returns int, called from elsewhere.
    // e2, e8 and e11 share one table (e11 compiles to ldc.i4.s); the exact slot matches come
    // first and the range branch only catches the slots they did not match.
    public static int RealSynergy(FxHero hero, FxUpgrade upgrade, int slot)
    {
        float amount = 0f;
        if (upgrade == FxUpgrade.e2 || upgrade == FxUpgrade.e8 || upgrade == FxUpgrade.e11)
        {
            if (slot == 1)
            {
                amount = 3f;
            }
            else if (slot == 2)
            {
                amount = 6f;
            }
            else if (slot == 3)
            {
                amount = 10f;
            }
            else if (slot <= 13)
            {
                amount = 40f;
            }
        }

        amount *= FxHelpers.Multiplier();
        if (hero.heroData.combatStyle == FxStyle.Synergist)
        {
            amount *= 1.1f;
        }

        // Like the game's challenge flags: an all-false List<bool>, probed at the index read (2).
        if (FxDataManager.Instance.challengeFlags[2])
        {
            amount *= 1.25f;
        }

        // Like the game's equipped perks: a foreach over a List<T> (enumerator, constrained.
        // Dispose in a finally) that is empty in the neutral context. Probing it with Leveled
        // reaches perkCells, which is unmodeled, so that probe is unresolved.
        foreach (var perk in FxDataManager.Instance.equippedPerks)
        {
            if (perk == FxPerk.Doubler)
            {
                amount *= 2f;
            }
            else if (perk == FxPerk.Leveled)
            {
                amount *= 1f + FxDataManager.Instance.perkCells.Count;
            }
        }
        return FxHelpers.Round(amount);
    }

    // Same signature as RealSynergy, never called: a leftover clone the index must ignore.
    public static int DecoySynergy(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return 0;
    }

    // "index == 0" compiles to ldarg.1 + brtrue (the zero test has no constant to compare with).
    public static int RealMilestone(FxUpgrade upgrade, int index, FxHero hero)
    {
        if (upgrade == FxUpgrade.e5)
        {
            if (index == 0)
            {
                return 1;
            }
            if (index == 1)
            {
                return 2;
            }
            if (index == 2)
            {
                return 3;
            }
            if (index == 3)
            {
                return 4;
            }
            if (index == 4)
            {
                return 5;
            }
            if (index == 5)
            {
                return 6;
            }
            if (index == 6)
            {
                return 8;
            }
        }
        return 0;
    }

    public static int SynergyCaller(FxHero hero)
    {
        return RealSynergy(hero, FxUpgrade.e0, 1);
    }

    public static int MilestoneCaller(FxHero hero)
    {
        return RealMilestone(FxUpgrade.e0, 0, hero);
    }
}

public static class FxHelpers
{
    public static float Half()
    {
        return 2.5f;
    }

    // slot / 4, except NaN for slot 0 (0 * (0 / 0)).
    public static float QuarterOrNaN(int slot)
    {
        return slot * (slot / (float)slot) / 4f;
    }

    // Takes a local's address (ldloca): the interpreter only models addresses of enumerators.
    public static void Bump(ref int value)
    {
        value += 1;
    }

    public static float Multiplier()
    {
        return 1f + FxDataManager.Instance.bonus / 100f;
    }

    // Rounds half up without a BCL call, so interpreting it needs no external methods.
    public static int Round(float value)
    {
        return (int)(value + 0.5f);
    }
}

// --- Interpreter cases -----------------------------------------------------------------------
//
// Methods the interpreter tests evaluate by name. They take the synergy parameters so the eval
// command can supply the same arguments. Nothing calls them (Recurse only calls itself), so the
// index never mistakes one for the called synergy method.

public static class FxEvalCases
{
    // Reads a data manager field that the fixture's neutral table does not list.
    public static int UsesUnknownField(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return FxDataManager.Instance.secretBonus + slot;
    }

    // newarr is outside the interpreter's opcode set. If the interpreter ever supports newarr,
    // change this to another unsupported opcode.
    public static int UsesUnsupported(FxHero hero, FxUpgrade upgrade, int slot)
    {
        var values = new int[3];
        values[0] = slot;
        return values[0] + values.Length;
    }

    // Calls a method of another assembly that the neutral table does not list.
    public static int CallsExternal(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return Math.Abs(slot);
    }

    // Never returns: the interpreter must stop at its call-depth limit.
    public static int Recurse(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return Recurse(hero, upgrade, slot + 1);
    }

    // slot / 0f is NaN for slot 0. "ratio < 1f" compiles to bge.un, which branches when the
    // operands are unordered, so slot 0 returns 2 (as C# does); slot -1 gives -Infinity -> 1.
    public static int UnorderedLess(FxHero hero, FxUpgrade upgrade, int slot)
    {
        float ratio = slot / 0f;
        if (ratio < 1f)
        {
            return 1;
        }
        return 2;
    }

    // conv.i4 truncates toward zero: slot 3 gives -2.7f -> -2 (not -3).
    public static int TruncateNegative(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return (int)(slot * -0.9f);
    }

    // float32 + float32 is computed in float32: slot 16777216 (2^24) + 1f rounds back to
    // 16777216, where double arithmetic would give 16777217.
    public static int Float32Add(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return (int)(slot + 1f);
    }

    // Reads the field name combatStyle from two owner types (FxHeroData, FxStyleCell). The
    // neutral table keys fields by name, so the second read must be refused as ambiguous.
    public static int ReadsCombatStyleTwice(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return (int)hero.heroData.combatStyle + (int)FxStyleCell.Instance.combatStyle;
    }

    // C# compiles each "if" to the inverse branch: < -> bge, >= -> blt, > -> ble.
    // slot 4 -> 1, 5 -> 10, 6 -> 110.
    public static int CompareInts(FxHero hero, FxUpgrade upgrade, int slot)
    {
        int result = 0;
        if (slot < 5)
        {
            result += 1;
        }
        if (slot >= 5)
        {
            result += 10;
        }
        if (slot > 5)
        {
            result += 100;
        }
        return result;
    }

    // Float "if"s compile to the unordered inverse: >= -> blt.un, <= -> bgt.un, so a NaN skips
    // both bodies. slot 8 -> 1, slot 2 -> 10, slot 0 -> 0 (0 * (0 / 0) is NaN).
    public static int CompareFloats(FxHero hero, FxUpgrade upgrade, int slot)
    {
        int result = 0;
        if (FxHelpers.QuarterOrNaN(slot) >= 1f)
        {
            result += 1;
        }
        if (FxHelpers.QuarterOrNaN(slot) <= 1f)
        {
            result += 10;
        }
        return result;
    }

    // ldnull, then "!= null" as brfalse. slot 1 -> 1, slot 0 -> 2.
    public static int NullCheck(FxHero hero, FxUpgrade upgrade, int slot)
    {
        FxHero? other = slot > 0 ? hero : null;
        if (other != null)
        {
            return 1;
        }
        return 2;
    }

    // rem keeps the dividend's sign: 7 -> 1, -7 -> -1. slot 0 computes int.MinValue % -1, which
    // the runtime refuses (overflow), so the interpreter does too.
    public static int IntRemainder(FxHero hero, FxUpgrade upgrade, int slot)
    {
        int divisor = slot == 0 ? -1 : 3;
        int dividend = slot == 0 ? int.MinValue : slot;
        return dividend % divisor;
    }

    // Float rem truncates too: slot 1 -> 2.5 % 1 = 0.5 -> 5; slot -1 -> -5; slot 2 -> 0.
    public static int FloatRemainder(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return (int)(slot * 2.5f % 1f * 10f);
    }

    // ldstr passed to an external void method ("noop" in the neutral table).
    public static int WritesText(FxHero hero, FxUpgrade upgrade, int slot)
    {
        Console.WriteLine("logged, not evaluated");
        return slot;
    }

    // MathF.Ceiling / MathF.Floor ("ceil" / "floor"): slot 5 -> 2 * 100 + -2 = 198; slot 4 -> 99.
    public static int RoundsBothWays(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return (int)MathF.Ceiling(slot * 0.25f) * 100 + (int)MathF.Floor(slot * -0.25f);
    }

    // ldloca of an int local: refused (addresses are only modelled for enumerators).
    public static int AddressOfInt(FxHero hero, FxUpgrade upgrade, int slot)
    {
        int value = slot;
        FxHelpers.Bump(ref value);
        return value;
    }

    // callvirt on null: the game would throw NullReferenceException, so it is refused.
    public static int CallsOnNull(FxHero hero, FxUpgrade upgrade, int slot)
    {
        string? text = slot > 1000 ? "long" : null;
        return text!.Length + slot;
    }

    // callvirt into an overridable method of the assembly: the stub's runtime type is unknown.
    public static int CallsVirtual(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return FxShape.Instance.Sides() + slot;
    }

    // callvirt into a non-virtual instance method: interpreted. slot 4 -> 8.
    public static int CallsInstanceMethod(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return FxStyleCell.Instance.Twice(slot);
    }

    // get_Item past the end of an exact (empty) list: refused, as the game would throw.
    public static int ReadsPastEnd(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return (int)hero.listMilestoneUpgrades[slot];
    }

    // Count of an all-false list: its length is unknown, so it is refused.
    public static int CountsFlags(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return FxDataManager.Instance.challengeFlags.Count + slot;
    }

    // leave runs the finally block: slot 2 -> (2 + 1) * 77 = 231. The finally block's bytes
    // (ldloc.0; ldc.i4.s 77; mul; stloc.0; endfinally) are unique in the assembly, so a test
    // can patch endfinally into ret to check that a ret inside a finally is refused.
    public static int FinallyRuns(FxHero hero, FxUpgrade upgrade, int slot)
    {
        int result = slot;
        try
        {
            result += 1;
        }
        finally
        {
            result *= 77;
        }
        return result;
    }

    // One leave (the goto) exits two try blocks; their finally blocks run innermost first:
    // slot 2 -> 3 -> * 10 -> + 5 = 35 (the other order would give 80).
    public static int NestedFinally(FxHero hero, FxUpgrade upgrade, int slot)
    {
        int result = slot;
        try
        {
            try
            {
                result += 1;
                goto Done;
            }
            finally
            {
                result *= 10;
            }
        }
        finally
        {
            result += 5;
        }
    Done:
        return result;
    }
}
