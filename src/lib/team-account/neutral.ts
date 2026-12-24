// The neutral account: a new account without bonuses. Every hero is owned at the chosen rank and
// level with all its cards (the copy cap), every account level is 0 and every flag is off but those a table gives a new account's
// value (AccountField newAccount, such as the splash setting), there are no map perks and no placement
// slots. The keys are those of an account read from a save, for the fields the model tables give a
// kind (see AccountKind); an `open` field is absent, which counts as 0 or off.
import { deriveTeamFields } from './fields'
import type { AccountField } from './fields'
import type { HeroState, TeamAccount, TeamGameData, TeamModels } from './types'
import { assertWholeNumber } from './validate'

type Values = Pick<TeamAccount, 'levels' | 'flags'>

function addNeutral(entry: AccountField, values: Values): void {
  if (entry.kind === 'level') values.levels[entry.field] = 0
  else if (entry.kind === 'flag') values.flags[entry.field] = entry.newAccount ?? false
  else if (entry.kind === 'list') for (const index of entry.indexes) values.flags[`${entry.field}[${index}]`] = false
}

function neutralValues(account: AccountField[]): Values {
  const values: Values = { levels: {}, flags: {} }
  for (const entry of account) addNeutral(entry, values)
  return values
}

/**
 * @param rank rank of every hero, a whole number from 1
 * @param level level of every hero, a whole number from 0
 * @param referenceWave the wave a team is evaluated at, a whole number from 1; the best and the current wave too
 * @throws RangeError for a rank, level or wave that is not a whole number in range
 */
export function neutralTeamAccount(
  rank: number,
  level: number,
  gameData: TeamGameData,
  models: TeamModels,
  referenceWave: number,
): TeamAccount {
  assertWholeNumber(rank, 'rank', 1)
  assertWholeNumber(level, 'level', 0)
  assertWholeNumber(referenceWave, 'referenceWave', 1)
  const fields = deriveTeamFields(models)
  const names = [...fields.hero.rankAttributes, ...fields.hero.ascensionAttributes]
  const heroes: Record<string, HeroState> = {}
  for (const { id } of gameData.heroes) {
    heroes[id] = {
      heroId: id,
      owned: true,
      rank,
      level,
      masteryLevel: 0,
      ascensionLevel: 0,
      cards: fields.hero.maxCards,
      attributes: Object.fromEntries(names.map((name) => [name, 0])),
    }
  }
  return {
    source: 'neutral',
    heroes,
    ...neutralValues(fields.account),
    mapPerksEquipped: {},
    mapPerkLevels: {},
    placementSlots: {},
    referenceWave,
    bestWave: referenceWave,
    currentWave: referenceWave,
    runLevel: level,
  }
}
