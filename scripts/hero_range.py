"""Attack range of a hero in scene units, without account or run bonuses.

The game keeps a hero's range as a radius on the ground plane: a point is in range when
(dx^2 + dz^2) <= range^2 between scene positions, and the circle drawn around a selected hero is a
sprite of size (range, range) under a transform scaled by 2. The value is therefore in the units of
the extracted placement and lane positions.

The hero's range method returns

    4 * baseRangeRatio * (1 + 0.02 * (heroRarity - 1)) * (1 + bonuses)

and the range in use is that times the hero's range slider (0 to 1, the share of the full range the
hero is set to use). The bonuses are all additive and 0 without progress: the hero manager's global
range from milestones and combat styles (both reset to 0 before they are summed), prestige, tech and
rune levels, challenge rewards, equipped map and wave perks, the hero's own range milestones (reset
to 0), its rank upgrades, its combat style (+0.3, +0.35 or -0.35 for three styles; balanced adds
nothing), its map placement bonus (0 off the map and below wave 25000), and while active its skill
and the range spell. The neutral range is the first two factors at full range, the maximum the hero
panel shows; baseRangeRatio and heroRarity are serialized on the hero component, the two constants
are literals of the range method.
"""

import math
from typing import Any

# Range of a hero with range ratio 1 and rarity 1, in scene units (first literal of the range method).
BASE_RANGE = 4.0
# Range added per rarity step above 1, as a share of the base (the method's rarity literal).
RARITY_RANGE_STEP = 0.02
FIRST_RARITY = 1
# Positions are written with four decimals; ranges use the same.
RANGE_DECIMALS = 4

# ACTk obscured values: fakeValue is the real value only while both flags are set.
OBSCURED_TRUST_FLAGS = ("fakeValueActive", "inited")


class RangeInputError(ValueError):
    """A serialized input of the range is missing or cannot be trusted."""


def is_number(value: Any) -> bool:
    # bool is an int subclass; a flag is not a stat.
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def obscured_float(value: Any, field: str, context: str) -> float:
    """Plain value of an obscured float field (its fakeValue), only when the field vouches for it."""
    if not isinstance(value, dict) or "fakeValue" not in value:
        raise RangeInputError(f"{context}: '{field}' is not an obscured value with a fakeValue")
    unset = [flag for flag in OBSCURED_TRUST_FLAGS if not value.get(flag)]
    if unset:
        raise RangeInputError(
            f"{context}: '{field}' has {' and '.join(unset)} unset, so its fakeValue is not the stat"
        )
    plain = value["fakeValue"]
    if not is_number(plain):
        raise RangeInputError(f"{context}: '{field}' fakeValue is not a number")
    return float(plain)


def base_range_ratio(hero: dict[str, Any], context: str) -> float:
    if "baseRangeRatio" not in hero:
        raise RangeInputError(f"{context}: serialized field 'baseRangeRatio' is missing")
    ratio = obscured_float(hero["baseRangeRatio"], "baseRangeRatio", context)
    if not math.isfinite(ratio) or ratio <= 0:
        raise RangeInputError(f"{context}: 'baseRangeRatio' is {ratio}, not a positive finite number")
    return ratio


def hero_rarity(hero: dict[str, Any], context: str) -> int:
    rarity = hero.get("heroRarity")
    is_whole = is_number(rarity) and math.isfinite(rarity) and rarity == int(rarity)
    if not is_whole or rarity < FIRST_RARITY:
        raise RangeInputError(f"{context}: 'heroRarity' is {rarity!r}, not a whole number >= {FIRST_RARITY}")
    return int(rarity)


def neutral_range(ratio: float, rarity: int) -> float:
    """Full range of a hero without bonuses, in scene units."""
    return BASE_RANGE * ratio * (1 + RARITY_RANGE_STEP * (rarity - FIRST_RARITY))


def range_world(hero: dict[str, Any], context: str) -> float:
    """Neutral range of one hero from its serialized hero component, rounded to four decimals."""
    return round(neutral_range(base_range_ratio(hero, context), hero_rarity(hero, context)), RANGE_DECIMALS)
