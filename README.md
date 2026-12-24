# Idle Hero TD Team Builder

[Türkçe](README.tr.md)

**Open the site: <https://suspiriaa.github.io/IdleHeroTD-Help/>**

A fan-made helper for **Idle Hero TD** with two screens, switched at the top of the page:

- **Team builder** (`#team`). Pick a goal (damage, gold, energy or exp), one of the game's 7 maps and the wave you farm. The page searches for the 10-hero team that gives the most of that goal per wave and shows it on the map's real hero spots, with each hero's combat style, Skill Support and range setting, the synergies it activates and why it was chosen. With your save loaded it searches with your own heroes and compares the result with your saved presets. See [Team builder](#team-builder).
- **Upgrade guide** (`#upgrades`). Bring your own save and it shows where you stand, what holds you back and what to buy now with each currency. See [Upgrade guide](#upgrade-guide).

Everything is drawn with the game's own pictures. The site is desktop-browser first, has no backend, and runs entirely on pre-built JSON data extracted from the game.

## Team builder

The team builder scores a team with formulas read from the game's own code, built for game version **v17.1**: hero damage with its crit tiers up to the divine crit, combat styles, synergies, hero skills with their marks and auras, which hero lands each kill on the map's enemy lanes, super, ultra and divine procs, the payouts of bosses and timed bosses, and the game's offline check of whether a team passes a wave. A search tries many teams by those formulas, and its best few are played again in a wave simulation that follows the same rules with the game's random rolls; the simulation picks the winner.

Two team effects are played rather than read off one formula:

- **Necromancer and warlock cooldown buff.** A cast speeds up the skill cooldown of every hero in the caster's range, the caster included, for the caster's active time. The casts are periodic, so the buff often lands while the buffed hero's own skill is still running and the cooldown is not ticking; the page replays the casts and cooldowns by the game's rule to get each hero's real cooldown.
- **Veteran and ballista mastery.** The bonus of their mastery grows with every kill of an enemy their aura covers, whoever kills it, and resets when the hero's skill ends; the page uses its average over time.

### On the page

- **Yield.** What the team earns at your farm wave: exp per new wave, gold per wave, energy per new wave, or the team's damage per second for the damage goal. The search puts a team that passes the farm wave by the game's own offline check above every team that does not, whatever their yields, and ranks the teams that do not pass by how close they come to passing; next to the yield the page says whether the team passes. When no team it found passes, it says so and shows the team that comes closest, with its yield, not the one that earns most. If no team gets anything at that wave, the page says why. Below it, one line each when they apply: what the timed boss of the goal pays per kill (outside the yield), and that the yield averages over every enemy shield when the shield at that wave is not known.
- **The team.** Up to ten heroes on the map's hero spots, each with its combat style, the Skill Support setting where it helps and the range setting. A team holds at most three copies of one hero, as in the game, where a hero has at most three cards and each card places one copy; with your save, a hero stands on at most as many spots as you hold its cards, so an account with fewer than ten cards in all gets fewer than ten heroes, and the other spots stay empty.
- **Your presets.** With a save, your best saved preset on that map, with the Skill Support and range settings you gave its heroes, against the recommended team, both at your hero levels. When the gap is within the spread of the simulated runs, the page calls them about the same; when only one of the two passes the farm wave, each row says whether it does. A preset that cannot be read, or that holds more copies of a hero than the game allows or than you hold cards of, is listed with the reason. A preset whose heroes use another targeting setting (no skills, skills on bosses only, focus on bosses) is not compared, because the calculation leaves those settings out and cannot give its value: it is listed among the presets left out, the comparison uses your best preset without such a setting, and when every preset uses one there is no comparison.
- **Why this team.** The few things that move the yield most (procs, combat styles, synergies, skills), each as a multiplier.

The quick search runs for 4 seconds after every change of a setting, so its answer is there within about 5 seconds. **Search deeper** runs for 30 seconds. The quick result can differ from run to run, most of all on a busy computer; the deep search is the one to rely on. A wall is a farm wave only the strongest teams pass. Near one, the simulation takes most of the quick search's 4 seconds: it may find no team that passes where one exists, and the deep search often does. Every quick answer points to **Search deeper** on the yield card: when it does not pass the farm wave (a team that falls short, or "no team reaches this wave"), as the way to a team that clears it; otherwise as the way to a stronger team (on a busy computer the quick search can stop far below what the deep search finds). The deep search never starts on its own. Teams with a necromancer or a warlock take longer to score (the cooldown replay), so on an account that holds them the quick search tries fewer teams; the deep search is the one to rely on there.

### With your account

Load your save in the upgrade guide (the team builder links to it; see [Get your save](#get-your-save)). The save then applies on both screens, and the **With my account** switch turns on: hero ranks, levels, masteries, ascension, attributes, account upgrades (the permanent Prestige and Tournament bonuses among them), map perks and the automation boosts you have equipped (damage, gold, energy or exp, at the level the save holds) come from the save, the search uses only heroes you own, each on at most as many spots as you hold its cards, and the farm wave starts at the wave of your current run. When your save is from another game version than the team data, a line under the switch says so: where the game changed since, the results may be off. Without a save, or with the switch off, the search uses a new account with no account bonuses, at the hero rank and level you set, and the farm wave starts at 1000 unless you type one. The save stays in your browser, as described under [Privacy](#privacy).

### Limits

- Not modelled: spells, ad bonuses, events and their enemies, wave perk cards and other buffs that only last during a run; the rise of an automation boost's level during play (the level the save holds counts); skill effects that depend on how many enemies stand in range, how long a hero keeps one target or how far away it is; enemy stuns on heroes. The full list is in the `notModelled` entries of `pipeline/team-model/`.
- The simulation plays the game's random rolls over a few dozen waves. Luck over a longer run, frame-rate effects and the order in which things happen in the game can still differ.
- The numbers are estimates. Check them in game: set the team as shown (styles, Skill Support, range), let it run some waves at the farm wave and compare the exp, gold or energy the game shows with the page.

## Upgrade guide

The guide reads your save in the browser, works out your enemy-HP curve and the cost of every upgrade the way the game's own code does, and picks what you can buy by the waves it gets you per cost. It reads the save the game keeps in the registry on Windows, in the preferences file on a Mac, and in the Proton prefix's `user.reg` on a Steam Deck or Linux.

The guide is built for game version **v17.1** (the number the game's settings menu shows; the build's own version text is 17.10), the build its upgrade costs were read from; the page shows this version too.

### Get your save

1. Close the game, or press Settings → Save in the game, so the saved copy is current.
2. Press Win+X and open PowerShell.
3. Paste this command and press Enter. It copies your save to the clipboard (the page shows the same line with a copy button):

   ```powershell
   $k='HKCU:\Software\Swell Games LLC\IdleHeroTD';$n=(Get-Item $k).GetValueNames()|?{$_ -like 'NewUserData_h*'};[Text.Encoding]::ASCII.GetString((Get-ItemPropertyValue $k $n)).TrimEnd([char]0)|Set-Clipboard
   ```

4. Click the paste box on the page and press Ctrl+V. Alternatively, drop a `.txt` file that holds the same text, or a `.reg` export of the game's registry key, onto the box.

On a Mac or a Steam Deck there is no command: quit the game, then drop the file that holds the save onto the paste box (or press "Choose file"):

- **Mac:** `~/Library/Preferences/`, the file whose name ends in `IdleHeroTD.plist` (such as `com.Swell-Games-LLC.IdleHeroTD.plist`). In the file window, ⌘⇧G opens a typed path.
- **Steam Deck / Linux (Proton):** `steamapps/compatdata/2897580/pfx/user.reg` in your Steam library; on the Deck `~/.local/share/Steam/steamapps/compatdata/2897580/pfx/user.reg`. Ctrl+H shows hidden folders.

From these files the page reads only the save value: `NewUserData` in the `.plist`, `NewUserData_h…` under `Software\Swell Games LLC\IdleHeroTD` in `user.reg`. The Mac and Steam Deck reading is built from the game's code and the file formats but has not yet been tried on a real Mac or Deck save; if yours is not read, please open an issue.

The command only reads the `NewUserData_h*` value and writes nothing except the clipboard. Saves from game versions older than v17.1 are not read: the page asks you to update the game and save again (v17.1 added account fields the page reads). A save from a newer version than v17.1 gets a warning banner, and the guide then leaves out some upgrades and the whole gems list until it is updated for that version.

### Privacy

- The save is decoded and read only in your browser. It is never sent anywhere, and the page keeps nothing: reload it and the save is gone.
- Personal fields are dropped right after decoding, before anything else looks at the save: player name, device identifier, account status fields, the account creation date and the names you typed for presets.
- A `.reg` export, `user.reg` or the Mac `.plist` also contains other values, such as login tokens. The page reads only the save value from them, but on Windows the PowerShell command is the better way: nothing but the save leaves the registry. Do not share these files with anyone.

### What it shows

- **Status.** Current and best wave, gold, energy and exp per hour as the save records them, and your balances.
- **What holds you back.** One card: a cheap, strong buy that is waiting, an enemy shield that cuts the damage of the hero class most of your team belongs to, or plainly not enough damage for the next waves.
- **Buy now.** For each currency, the upgrades to buy with your balance plus one hour or one day of income (your balance alone when the save has no hourly rate for that currency), chosen by waves gained per cost, listed by waves gained. Switch between "1 hour" and "1 day" above the list.
- **Next goals.** The waves 100 above your best and the next full thousand: the damage multiplier each needs, and whether the buy lists cover it.
- **Not included.** The systems the guide does not model, listed on the page.
- **What to do now.** The team you play on the current map: the preset the map loads when a run starts (or, when it loads none, your best saved preset for the chosen goal). For each of its heroes, the next steps:
  - the next milestone level, with the gold its levels cost;
  - the next rank that opens a synergy tier or a combat style;
  - the next mastery level, with the rank it needs.

  Each step shows how much it raises damage, gold, energy or exp (switch above the list). The figure is the calculation's estimate at the wave of your saved run, without the simulation the team builder runs; where most kills take many hits, a note says it may differ from play. Steps you cannot take yet (rank not reached, gold above your balance) come last. Below the steps: where you stand on each requirement of an ascension (total hero ranks, heroes at rank 5,000, the hero's own rank, how many ascended heroes may wait at once), then your weekly tasks with their stars and progress.

### Assumptions and limits

- The "waves gained" figures assume you are damage-limited at your best wave, that is, that enemy HP is what stops you. The HP skip chance counts with its average effect.
- The buy lists never propose spending gold: gold is spent on hero levels (and leaderboard icons, which are not modelled), and its value shows up through the gold multiplier and level cost upgrades. "What to do now" shows the gold of a milestone's hero levels as their cost.
- Not modelled: runes, rune master upgrades, map perks and placement slots, hero attributes and ascension, spells, leaderboard icons, workshop, automation, wave perks, crit and attack speed (they need per-hero state), income upgrades (their effect is indirect), supreme tech bonus cells (inputs of the tech upgrades, never recommended on their own), and the numeric effect of enemy shields (the card only warns).

## Run the site

You need Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open the address Vite prints. `npm run build` type-checks and builds the production bundle, `npm run preview` serves it. The bundle uses relative paths, so it runs from any folder, a GitHub Pages project site included. The upgrade guide is a separate chunk that loads when you open it; if it cannot load (for example after the site was updated while the page was open), the page offers a reload.

### Continuous integration and GitHub Pages

- `.github/workflows/ci.yml` runs on pushes and pull requests to `master`, on Windows with Node 22 and the .NET 8 SDK: `npm ci`, `npm run build`, `npm test` and `npm run check:public`. Tests that need the game or local research files skip there.
- `.github/workflows/pages.yml` builds the site and deploys it to GitHub Pages on every push to `master` (it can also be run by hand: Actions → Deploy to GitHub Pages → Run workflow). Pages is set to "GitHub Actions" in the repository settings.

The repository ships the data and pictures the site needs (`src/data/game-data.json`, `src/data/map-data.json`, `src/data/upgrade-data.json` and the pictures under `public/game-assets/`), so you do not need the game installed to run or work on the app.

`src/data/combat-style-priors.json` is different: it is heuristic data derived from a single player's in-game presets (which combat style was picked for which hero at which rank). It is only a hint for the older scoring code, which gives the team search one of its starting teams; the search itself picks styles by the game's formulas. It is not verified game balance data.

## Refresh the game data

The data is generated from your own Steam copy of the game, read-only. Nothing in the game folder, the registry or your saves is ever modified. When the game updates you can regenerate the data with:

```bash
npm run game:sync
```

It locates the installed game (Steam library, app id 2897580), copies the game's `IdleHeroTD_Data` folder (about 110 MB) to `forensics/snapshots/<build>/` and verifies the copy by SHA-256, extracts the data from that copy, checks it, writes `src/data/game-data.json`, and writes a report of what changed since the previous file to `forensics/reports/`. The same run also extracts the hero and map pictures, the currency icons, the map geometry and the cells of the upgrade trees from that copy, writing `src/data/map-data.json` and `src/data/upgrade-data.json` and replacing the pictures in `public/game-assets/` together with the game data. If any check fails, the existing data files and pictures are left untouched.

Requirements for this step (Windows only):

- The game installed through Steam.
- [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0). It builds the small IL tool under `tools/GameIl`.
- Python 3.12 with a virtual environment at `.venv` that has UnityPy:

  ```bash
  python -m venv .venv
  .venv\Scripts\pip install "UnityPy[ttgen]"
  ```

If the game is not found automatically (for example it lives in a custom location), point the pipeline at it with the `IDLEHERO_GAME_DIR` environment variable. It can be the install folder, the `SteamBuild\Windows` folder or the `IdleHeroTD_Data` folder:

```powershell
$env:IDLEHERO_GAME_DIR = 'D:\Games\Idle Hero TD'
npm run game:sync
```

`forensics/` is local scratch space (snapshots, intermediate output, reports). It is git-ignored and never published.

### After a game update: reviewing a new build

`game:sync` only publishes data for the game build recorded in `pipeline/expectations.json`. After a game update it stops with an `unreviewed build` error and leaves `src/data/game-data.json`, `src/data/map-data.json`, `src/data/upgrade-data.json` and `public/game-assets/` untouched; the new build's intermediate files stay in `forensics/work/<buildGuid>/`. The map step (pictures, placements, enemy lanes and hero ranges) and the upgrade step after it start only after the game data has passed its checks, so their intermediate files (`raw-maps.json`, `assets/`, `raw-upgrades.json`) appear in that folder only once the build has been accepted. The first run on a new build never produces them, which is why the hero range formula is re-checked by hand in step 4.

Class and method names in the game's code are obfuscated and change with every build, and the tables in `pipeline/` quote them in their evidence. Carry that evidence over first:

- **Map the methods.** `dotnet tools/GameIl/bin/Release/net8.0/GameIl.dll il-map --old <old Assembly-CSharp.dll> --new <new Assembly-CSharp.dll> --out forensics/work/<buildGuid>/il-map-all.json` maps the reviewed build's methods onto the new build by their bodies. Each old name gets a status: `identical` (same body, and so has every method it calls), `calleesChanged`, `changed` (with the closest candidates), `ambiguous`, `missing` or `uncalled` (one of the obfuscator's unused clones), and a field `field` when its new name is known.
- **See what the tables cite.** `npm run il:evidence -- list --out <refs.txt>` lists every name the tables cite; `il-map --methods <refs.txt>` maps just those; `npm run il:evidence -- report --map <map.json> --out <report.md>` lists, per table, every name that needs a person, with the `calleesChanged` ones grouped by the changed method they reach.
- **Dump the new build.** `npm run il:evidence -- dump --map <il-map-all.json> --new-build <buildGuid>` moves each research `il/` folder (every folder under `forensics/research/` whose `il/` holds a `BUILD` file) to `il.<old build>/` and dumps the new build's methods into a fresh `il/` for the IL-backed tests. Until every dump succeeded the fresh `il/` holds a `FROM` file instead of `BUILD` (the folder it reads from and the new build), and a second run resumes from it; old dumps the map does not place end in a warning. The map must have been made from the old build's snapshot and for the new one.
- **Confirm and rewrite.** For every name the map does not move by itself, read the old and the new IL and write the new name into a confirmed file (`{ "<old name>": "<new name>" }`); `GameIl member --assembly <dll> --name <Type::name>` says whether a name is a method, a field or nothing. `npm run il:evidence -- remap --map <map.json> --confirmed <file> --new-build <buildGuid> --dry-run` lists what still stands in the way and writes nothing. Without `--dry-run` it rewrites every table at once (names and `buildGuid`), and refuses while a name is open, a table is not on the old build, or a table cites a ref the map does not know outside System, UnityEngine and CodeStage (a short name such as `BigDouble::xyz`). The originals go to `forensics/backups/<time>-remap/` first and come back from there if a replacement fails.

Only `identical` methods and fields matched by name or place move by themselves. `il-map` does not look at callers: a method with the same body may be called from new places, so evidence about where an amount is used is read again at the callers. Then review offsets and meaning against the new dumps (steps 2, 5 and 10). To review and accept the new build:

1. Read the diff report `forensics/reports/game-data-diff-<buildGuid>.md`. It lists amount changes, added and removed heroes, synergies and milestones, hero stat, milestone level, rank option, combat style and synergy slot/rank changes, and the validation errors.
2. Dump the IL of the new build's two amount methods and of every helper they call, and re-check each `why` in `pipeline/neutral-context.json` against it (is the neutral value still "new account, no bonus" in the new code?). GameIl is built by `npm test` or `game:sync`:

   ```powershell
   dotnet tools/GameIl/bin/Release/net8.0/GameIl.dll dump-il `
     --assembly forensics/snapshots/<buildGuid>/IdleHeroTD_Data/Managed/Assembly-CSharp.dll `
     --index forensics/work/<buildGuid>/index.json --method synergy --out forensics/work/il/synergy.txt
   ```

   Use `--method milestone` for the milestone method and `--method-name <Type::name>` (instead of `--index`/`--method`) for a helper.
3. Read new golden values by hand from that IL into a new section of `analysis/effect-amount-golden.json`. Never copy them from the output of `GameIl amounts` or `eval`: the golden file is what checks that tool.
4. Re-check the hero range formula by hand. `scripts/hero_range.py` computes a hero's range without bonuses as `BASE_RANGE * baseRangeRatio * (1 + RARITY_RANGE_STEP * (heroRarity - 1))`, with `BASE_RANGE = 4` and `RARITY_RANGE_STEP = 0.02`. Both are literals read by hand from the game's IL, and nothing checks them against a new build. The range method sits in the hero class: it reads `baseRangeRatio` and `heroRarity`, and the method that stores the hero's `range` field calls it (the obfuscator also emits uncalled clones of it with junk literals; ignore those). Dump it like in step 2, with `--method-name <Type::name>` and `--out forensics/work/il/hero-range.txt`, and check that:

   - the first factor and the rarity step are still `4` and `0.02`;
   - everything else the method adds to the range is still 0 for a new account (the global range from milestones, combat styles, prestige, tech and runes, the hero's own milestones, rank and combat style, map perks and the placement bonus, skills and spells) and still enters as `(1 + bonuses)`, not as a new factor.

   If the formula changed, update `hero_range.py` and `tests/hero-range.test.mjs`. That test computes its expected values from the same formula, so it cannot notice a change in the game.
5. Re-check `pipeline/upgrade-model.json` against the new build's IL: every entry names in `evidence` / `il` the method and IL offset it was read from, and the IL-backed tests in `tests/upgrade-model.test.mjs` re-read those offsets from the IL dumps under `forensics/research/` (dump the new build's methods there first and write its build guid to the `il/BUILD` file next to them; the tests refuse dumps of another build). Then set its `buildGuid` to the new build; until then `game:sync` refuses the upgrade data. A new upgrade of a tree whose damage or gold upgrades the guide leaves out (an `outOfScope` gate) gets the same gate.
6. Update `pipeline/expectations.json`: `buildGuid`, `steamBuildId`, `label` (the game's own version number, the one a save of the build holds in `lastVersionPlayed`: the game parses its version text into it, so v17.1, whose text is "17.10", writes 17.1), `unityVersion`, the counts (`heroCount`, `synergyCount`, `ownedSynergyCount`, `milestoneLevelCount`, `combatStyleCellCount`, `mapCount`, `placementsPerMap`, `heroArtCount`) and `upgradeCellCounts` (cells per upgrade tree).
7. Add the new build to the tests pinned to game builds. They keep each build's values side by side (`PINNED_BUILDS` in `tests/helpers/env.mjs`) and run a build's checks when its snapshot is present, so they hold before and after the expectations move: add the build's label and guid there and its values in `tests/gameil-index.test.mjs` (roles and amount methods), `tests/gameil-amounts.test.mjs` (the golden section of step 3), `tests/extract-master.test.mjs` and `tests/extract-upgrade-data.test.mjs`. `tests/extract-map-assets.test.mjs`, `tests/hero-range.test.mjs` and `tests/game-sync.test.mjs` follow the build in `pipeline/expectations.json`.
8. Run `npm run game:sync` again, then `npm test`. The same run rewrites `src/data/upgrade-data.json` and the currency icons; it stops if a tree's cell count differs from `upgradeCellCounts` or a model upgrade has no cell. The map extractor stops with an error if the game has a map it does not list (`MAP_KEYS` in `scripts/extract-map-assets.py`), a map picture whose ten placement markers it cannot find, or a calibration over its limits; fix the cause, never loosen a check.
9. Re-extract the game's example teams (test cases for team scoring) with `.venv\Scripts\python.exe -I -B scripts/extract-recommended-teams.py --snapshot forensics/snapshots/<buildGuid> --index forensics/work/<buildGuid>/index.json --game-data src/data/game-data.json --map-data src/data/map-data.json --out analysis/game-recommended-teams.json`, review the change to that file (heroes, places, goals, the `unparsed` list) and record the hero counts each example panel checks before it loads its preset, read from the panel's code, in `tests/recommended-teams.test.mjs`; those tests fail until then.
10. Re-check the team builder's tables in `pipeline/team-model/` against the new build's IL. Like the upgrade model, every constant there names in `evidence` the method and IL offset it was read from; dump those methods again, compare, and update the tables and their `buildGuid`. The account tables (`goals-account-*.json`) are regenerated from the IL dumps by a local script and need the same review.

Two stops that a new build can bring:

- `GameIl index` stops when a role matches two classes. Find the class the game actually uses (the scene's active panel and the code that opens it), narrow the role's signature in `tools/GameIl/Roles.cs` by a field only the other class has (`Without`), and add a fixture variant that holds both. v17.1 needed this twice: it ships an unreleased second research panel whose cells add `upgCategory`, and its mastery cells gained the wave requirement fields of the gems cells.
- The extractors read `data.unity3d` with type trees generated for one Unity version: the version of the files that hold the game's MonoBehaviours. Other files of the game folder (Unity's built-in resources, Addressables bundles) may carry other versions; two versions among the files read is an error.

To see how a data update changes the old scoring engine's picks, run that engine on two data files and write a comparison report. It runs the old engine only (the one that gives the team search one of its starting teams), not the team search:

```bash
npm run analysis:compare -- --before <old.json> --after <new.json> --title "My comparison" --out report.md
```

## Save scripts

```bash
npm run save:decode                          # reads the registry value (read-only)
npm run save:decode -- <file.reg or file.txt>
npm run save:decode -- [<file>] --out <file.json>
```

`npm run save:decode` decodes a v17 save with the same code the upgrade guide uses (`src/lib/save/decode.ts`), drops the personal fields and the names you typed, and writes `forensics/NewUserData.v17.json`. It reads either the registry value (`reg.exe query`, read-only, nothing but the save value is requested) or a `.reg` export or `.txt` file you pass. The output stays under `forensics/`, which is never published.

`npm run save:heroes` (`scripts/extract-save-heroes.mjs`) reads that file with the same save code and writes the heroes and map presets, by name, to `forensics/NewUserData.heroes.json`. A hero's rank comes from `listHeroDataPrefabs`, whose index is the hero id; no personal field reaches the output, and input and output stay under `forensics/`. `npm run game:sync-combat-styles` turns that file into `src/data/combat-style-priors.json`; it refuses a hero list that does not come from a v17 save.

## Tests

```bash
npm test
```

This runs the Node test runner over `tests/`. It needs Node.js 22 and the [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0): the C# tool tests build small fixture assemblies with `dotnet build`, so without the SDK they fail.

Tests that need the game snapshot or other local `forensics/` files (the legacy game files, baselines, the Python `.venv`) skip automatically when those files are absent instead of failing. The two tests that run against the installed game are skipped unless you opt in. To run them against your own copy of the game:

```powershell
$env:IDLEHERO_REAL_TESTS = '1'
npm test
```

On CI (the `CI` environment variable is set) a few tests with tight wall-clock budgets skip, because shared runners vary in speed; they run locally.

`npm run check:public` scans the files that would be committed and fails if it finds anything that must not be published (personal data, tokens, game binaries).

## Thanks

Other community tools for Idle Hero TD came first, and this project learned a lot from them. We checked our data against theirs (every value on this site is still read from the game itself), and their features gave us ideas for what to build next. No code or data was copied from them.

- [Hero Team Lab](https://jeremyplusplus.github.io/hero-team-lab/) by Jerbears (JeremyPlusPlus)
- [Idle Hero Tools](https://ihtd-tools.pages.dev/) (Team Optimizer, Upgrade Lab, Rank Calculator) by gba, and its earlier [Team Optimizer](https://idle-hero-td.pages.dev/optimizer)
- [IHTDData](https://princeandrew01.github.io/IHTDData/) by Asingh, Twilkey and Datum47
- the rune calculator sheets by [Aqiu](https://docs.google.com/spreadsheets/d/1URfigQAuJ8wuCq0w_ngNJ92xajtSbJ96dz3zl6Wu47k) and [PichuYang](https://docs.google.com/spreadsheets/d/10xdC9rl5x_fI3SObpMpaReSuCmZONbasO_WSQDXFiBQ)

## Disclaimer

This is an unofficial fan project. It is **not affiliated with, endorsed by or sponsored by Swell Games**.

Idle Hero TD, its data, the names in it and its images belong to Swell Games. Game-derived content is not covered by the MIT license: the data in `src/data/`, `analysis/effect-amount-golden.json`, `analysis/game-recommended-teams.json`, `pipeline/team-model/`, `pipeline/neutral-context.json`, `pipeline/expectations.json`, `pipeline/upgrade-model.json`, game facts quoted in the docs and any game images; see [NOTICE](NOTICE). The project never modifies the game or your save files. If you are the rights holder and want any content removed, open an issue and it will be removed.

## License

The project's own code and documentation are released under the [MIT License](LICENSE). Game-derived data and images are excluded, as described in [NOTICE](NOTICE).
