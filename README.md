# Idle Hero TD Team Builder

[Türkçe](README.tr.md)

A fan-made team builder for **Idle Hero TD**. Pick your hero rank, a milestone level, the highest hero rank you can use and the effect you want to push (damage, gold, energy, and so on). The app recommends a 10-slot preset and explains why it was chosen: which synergies it activates, how the heroes' base stats and milestones fit, and how the combat styles line up.

The site is desktop-browser first, has no backend, and runs entirely on a pre-built JSON dataset extracted from the game.

An upgrade advisor (what to upgrade next, based on your own save) is planned. It is not part of the app yet.

## Run the site

You need Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open the address Vite prints. `npm run build` type-checks and builds the production bundle, `npm run preview` serves it.

The repository ships the game data the site needs (`src/data/game-data.json`), so you do not need the game installed to run or work on the app.

`src/data/combat-style-priors.json` is different: it is heuristic data derived from a single player's in-game presets (which combat style was picked for which hero at which rank). The app uses it only as a hint when it infers combat styles. It is not verified game balance data.

## Refresh the game data

The data is generated from your own Steam copy of the game, read-only. Nothing in the game folder, the registry or your saves is ever modified. When the game updates you can regenerate the data with:

```bash
npm run game:sync
```

It locates the installed game (Steam library, app id 2897580), copies the game's `IdleHeroTD_Data` folder (about 110 MB) to `forensics/snapshots/<build>/` and verifies the copy by SHA-256, extracts the data from that copy, checks it, writes `src/data/game-data.json`, and writes a report of what changed since the previous file to `forensics/reports/`. If any check fails, the existing data file is left untouched.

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

`game:sync` only publishes data for the game build recorded in `pipeline/expectations.json`. After a game update it stops with an `unreviewed build` error and leaves `src/data/game-data.json` untouched; the new build's intermediate files stay in `forensics/work/<buildGuid>/`. To review and accept the new build:

1. Read the diff report `forensics/reports/game-data-diff-<buildGuid>.md`. It lists amount changes, added and removed heroes, synergies and milestones, hero stat, milestone level, rank option, combat style and synergy slot/rank changes, and the validation errors.
2. Dump the IL of the new build's two amount methods and of every helper they call, and re-check each `why` in `pipeline/neutral-context.json` against it (is the neutral value still "new account, no bonus" in the new code?). GameIl is built by `npm test` or `game:sync`:

   ```powershell
   dotnet tools/GameIl/bin/Release/net8.0/GameIl.dll dump-il `
     --assembly forensics/snapshots/<buildGuid>/IdleHeroTD_Data/Managed/Assembly-CSharp.dll `
     --index forensics/work/<buildGuid>/index.json --method synergy --out forensics/work/il/synergy.txt
   ```

   Use `--method milestone` for the milestone method and `--method-name <Type::name>` (instead of `--index`/`--method`) for a helper.
3. Read new golden values by hand from that IL into a new section of `analysis/effect-amount-golden.json`. Never copy them from the output of `GameIl amounts` or `eval`: the golden file is what checks that tool.
4. Update `pipeline/expectations.json`: `buildGuid`, `steamBuildId`, `label`, `unityVersion` and the counts (`heroCount`, `synergyCount`, `milestoneLevelCount`, `combatStyleCellCount`).
5. Update the tests pinned to one build (role and method names in `tests/gameil-index.test.mjs`, the golden build in `tests/gameil-amounts.test.mjs`, `tests/extract-master.test.mjs`, the build-specific checks in `tests/game-sync.test.mjs`). They run only on a snapshot of the build in `pipeline/expectations.json`.
6. Run `npm run game:sync` again, then `npm test`.

To see how a data update changes the recommendations, run the engine on two data files and write a comparison report:

```bash
npm run analysis:compare -- --before <old.json> --after <new.json> --title "My comparison" --out report.md
```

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

`npm run check:public` scans the files that would be committed and fails if it finds anything that must not be published (personal data, tokens, game binaries).

## Disclaimer

This is an unofficial fan project. It is **not affiliated with, endorsed by or sponsored by Swell Games**.

Idle Hero TD, its data, the names in it and its images belong to Swell Games. Game-derived content is not covered by the MIT license: the data in `src/data/`, `analysis/effect-amount-golden.json`, `pipeline/neutral-context.json`, `pipeline/expectations.json`, game facts quoted in the docs and any game images; see [NOTICE](NOTICE). The project never modifies the game or your save files. If you are the rights holder and want any content removed, open an issue and it will be removed.

## License

The project's own code and documentation are released under the [MIT License](LICENSE). Game-derived data and images are excluded, as described in [NOTICE](NOTICE).
