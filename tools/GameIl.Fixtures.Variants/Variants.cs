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
//   NoMapIconList         no map icon list class                             -> role written as null, note on stderr
//   AmbiguousMapIconList  a second class declares the map icon list fields   -> error naming both
//   No<Tree>Cell          no class of that upgrade tree cell                 -> that role written as null, a note on stderr, the
//                         other cell roles still resolve (one variant per cell role: Research, Prestige, Tech,
//                         Tournament, Weekly, Ultimus, Gems, Mastery)
//   Ambiguous<Tree>Cell   a second class declares that cell role's fields    -> error naming both (one variant per cell role)
//   ResearchCellRedesign  a second research-like cell class with a category  -> research role keeps the cell without one
//                         (the game's unreleased second research panel, v17.1)
//   MasteryCellWaveReq    mastery cells also have waveReq and maxCover       -> gems and mastery roles still resolve
//                         (as in v17.1)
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

public class FxSprite
{
}

public class FxTransform
{
}

public class FxEnemyManager
{
    public List<FxTransform> pathForest = new();
    public List<FxTransform> pathSnow = new();
    public List<FxTransform> pathAstral = new();
}

#if !VARIANT_NOMAPICONLIST
public class FxMapIconList
{
    public FxSprite? mapIcon0;
    public FxSprite? mapIcon6;
    public List<FxSprite> listMapIcons = new();
}
#endif

#if VARIANT_AMBIGUOUSMAPICONLIST
public class FxMapIconListTwin
{
    public FxSprite? mapIcon0;
    public FxSprite? mapIcon6;
    public List<FxSprite> listMapIcons = new();
}
#endif

// Upgrade tree cells: the same look-alike set as GameIl.Fixtures (research and tournament differ
// only in the type of baseCost, ultimus adds tokenColor, weekly lacks multCost, gems lacks
// upgradeNum). Each twin below repeats the fields of its own cell class closely enough to match only
// that role's signature, so it cannot disturb another role.
public class FxUpgradeType
{
}

#if !VARIANT_NORESEARCHCELL
public class FxResearchCell
{
    public int waveReq;
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public float baseCost;
    public float multCost;
    public FxButton? maxCover;
}
#endif

#if !VARIANT_NOPRESTIGECELL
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
#endif

#if !VARIANT_NOTECHCELL
public class FxTechCell
{
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public FxTechCell? prevReqCell1;
    public int prevReqLevel1;
    public bool isSupremeCell;
}
#endif

#if !VARIANT_NOTOURNAMENTCELL
public class FxTournamentCell
{
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public int multCost;
    public int waveReq;
    public FxButton? maxCover;
}
#endif

#if !VARIANT_NOWEEKLYCELL
public class FxWeeklyCell
{
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public int waveReq;
    public FxButton? maxCover;
}
#endif

#if !VARIANT_NOULTIMUSCELL
public class FxUltimusCell
{
    public int tokenColor;
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public int baseCost;
    public int multCost;
    public int waveReq;
    public FxButton? maxCover;
}
#endif

#if !VARIANT_NOGEMSCELL
public class FxGemsCell
{
    public FxUpgradeType? upgrade;
    public int baseCost;
    public int waveReq;
    public FxButton? maxCover;
}
#endif

#if !VARIANT_NOMASTERYCELL
public class FxMasteryCell
{
    public FxUpgradeType? upgrade;
    public int baseCost;
    public int stopCostIncreaseAtLevel;
#if VARIANT_MASTERYCELLWAVEREQ
    public int waveReq;
    public FxButton? maxCover;
#endif
}
#endif

#if VARIANT_RESEARCHCELLREDESIGN
public enum FxUpgradeCategory { combat, resource, boss, progress }

public class FxResearchCellRedesign
{
    public int waveReq;
    public FxUpgradeType? upgrade;
    public int upgradeNum;
    public float baseCost;
    public float multCost;
    public FxUpgradeCategory upgCategory;
    public FxButton? maxCover;
}
#endif

#if VARIANT_AMBIGUOUSRESEARCHCELL
public class FxResearchCellTwin
{
    public int waveReq;
    public int upgradeNum;
    public float baseCost;
    public float multCost;
}
#endif

#if VARIANT_AMBIGUOUSPRESTIGECELL
public class FxPrestigeCellTwin
{
    public int upgradeNum;
    public double baseCost;
    public bool overrideFormulaEndGameUpgrade;
}
#endif

#if VARIANT_AMBIGUOUSTECHCELL
public class FxTechCellTwin
{
    public int upgradeNum;
    public bool isSupremeCell;
    public FxTechCellTwin? prevReqCell1;
    public int prevReqLevel1;
}
#endif

#if VARIANT_AMBIGUOUSTOURNAMENTCELL
public class FxTournamentCellTwin
{
    public int upgradeNum;
    public int waveReq;
    public int baseCost;
    public int multCost;
}
#endif

#if VARIANT_AMBIGUOUSWEEKLYCELL
public class FxWeeklyCellTwin
{
    public int upgradeNum;
    public int waveReq;
    public int baseCost;
}
#endif

#if VARIANT_AMBIGUOUSULTIMUSCELL
public class FxUltimusCellTwin
{
    public int upgradeNum;
    public int tokenColor;
    public int baseCost;
    public int multCost;
}
#endif

#if VARIANT_AMBIGUOUSGEMSCELL
public class FxGemsCellTwin
{
    public FxUpgradeType? upgrade;
    public int baseCost;
    public int waveReq;
    public FxButton? maxCover;
}
#endif

#if VARIANT_AMBIGUOUSMASTERYCELL
public class FxMasteryCellTwin
{
    public FxUpgradeType? upgrade;
    public int baseCost;
    public int stopCostIncreaseAtLevel;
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
