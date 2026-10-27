// Deliberately broken (or deliberately tricky) look-alikes of the game's structure, used to test
// that GameIl stops instead of guessing. The Baseline variant is valid and resolves cleanly; every
// other variant changes exactly one thing, selected by a VARIANT_* compile symbol (see the csproj):
//
//   AmbiguousHero         a second class declares the hero fields            -> error naming both
//   AmbiguousSynergyCell  a second class declares the synergy cell fields    -> error naming both (non-hero role)
//   NoHero                no class declares the hero fields                  -> error
//   NoSynergyCell         no synergy cell class                              -> role written as null, note on stderr
//   NoStyleCell           no combat style cell class                         -> combatStyle enum taken from heroData
//   NestedLookalike       a nested class repeats the heroData fields         -> still resolves (nested types are not roles)
//   TwoCalled             both same-shape synergy methods are called         -> error listing both with call counts
//   NoneCalled            no synergy method is called                        -> error listing the candidates with 0 calls
//   RecursiveDecoy        the unused clone only calls itself                 -> the called method still wins (self-calls do not count)
//   NoMilestone           no method has the milestone shape                  -> error
//
// Types live in the global namespace, like the game's own classes.

public enum FxHeroId { h0, h1 }

public enum FxStyle { Balanced = 0, Fighter = 1 }

public enum FxUpgrade { e0, e1, e2 }

public class FxButton
{
}

public class FxHero
{
#if VARIANT_NOHERO
    public string heroTitle = ""; // not the signature field heroName: the hero role matches nothing
#else
    public string heroName = "";
#endif
    public FxHeroId heroId;
    public FxHero? synergyHero1;
    public List<FxUpgrade> listMilestoneUpgrades = new();
    public FxHeroData heroData = new();
}

#if VARIANT_AMBIGUOUSHERO
public class FxHeroTwin
{
    public string heroName = "";
    public FxHeroTwin? synergyHero1;
    public List<FxUpgrade> listMilestoneUpgrades = new();
}
#endif

public class FxHeroData
{
    public FxHeroId heroId;
    public FxStyle combatStyle;
    public int rank;

#if VARIANT_NESTEDLOOKALIKE
    // Like HeroData.LegacyObscuredData in the game: serializable, same fields, not a component.
    public class Legacy
    {
        public FxHeroId heroId;
        public FxStyle combatStyle;
        public int rank;
    }
#endif
}

public class FxHeroManager
{
    public List<int> milestoneRequiredLevels = new();
}

public class FxDataManager
{
    public List<string> listHeroDataActive = new();
    public List<string> listHeroDataPrefabs = new();
}

#if !VARIANT_NOSTYLECELL
public class FxStyleCell
{
    public FxStyle combatStyle;
    public int rankReq;
    public FxButton? checkboxButton;
}
#endif

#if !VARIANT_NOSYNERGYCELL
public class FxSynergyCell
{
    public int synergyNum;
    public int rankReq;
}
#endif

#if VARIANT_AMBIGUOUSSYNERGYCELL
public class FxSynergyCellTwin
{
    public int synergyNum;
    public int rankReq;
}
#endif

public static class FxAmounts
{
    public static int RealSynergy(FxHero hero, FxUpgrade upgrade, int slot)
    {
        return 0;
    }

    public static int DecoySynergy(FxHero hero, FxUpgrade upgrade, int slot)
    {
#if VARIANT_RECURSIVEDECOY
        return slot > 0 ? DecoySynergy(hero, upgrade, slot - 1) : 0;
#else
        return 0;
#endif
    }

#if !VARIANT_NOMILESTONE
    public static int RealMilestone(FxUpgrade upgrade, int index, FxHero hero)
    {
        return 0;
    }

    public static int MilestoneCaller(FxHero hero)
    {
        return RealMilestone(FxUpgrade.e0, 0, hero);
    }
#endif

#if !VARIANT_NONECALLED
    public static int SynergyCaller(FxHero hero)
    {
        return RealSynergy(hero, FxUpgrade.e0, 1);
    }
#endif

#if VARIANT_TWOCALLED
    public static int DecoyCaller(FxHero hero)
    {
        return DecoySynergy(hero, FxUpgrade.e1, 2);
    }
#endif
}
