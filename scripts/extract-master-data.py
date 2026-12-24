"""Reads hero, synergy, milestone and combat style master data from a game snapshot.

Usage:
    python -I scripts/extract-master-data.py
        --snapshot <snapshotDir> --index <index.json> --out <master.json>

Inputs are the integrity-checked snapshot folder (forensics/snapshots/<build>/) and the index.json
written by `GameIl index` for the snapshot's Assembly-CSharp.dll. Nothing is read from the live
game folder: the Unity version comes from the asset's serialized files, the type trees are
generated from the snapshot's own Managed folder, the classes are found through the class names in
index.json (MonoScript -> MonoBehaviour instances) and the enum name tables come from index.json.
Everything else (stats, synergies, milestone levels, synergy and combat style unlock ranks) is read
from the asset itself. Anything missing or ambiguous stops the run with an error; nothing is
guessed.
"""

import argparse
import hashlib
import importlib.util
import json
import math
import re
import sys
from collections import defaultdict
from dataclasses import dataclass
from enum import Enum
from pathlib import Path, PurePosixPath
from types import ModuleType
from typing import Any, NamedTuple

import UnityPy
from UnityPy.environment import Environment
from UnityPy.files import ObjectReader, SerializedFile
from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator

GAME_ASSEMBLY = "Assembly-CSharp"
DATA_RELATIVE_PATH = Path("IdleHeroTD_Data") / "data.unity3d"
MANAGED_RELATIVE_PATH = Path("IdleHeroTD_Data") / "Managed"
ASSEMBLY_RELATIVE_PATH = MANAGED_RELATIVE_PATH / f"{GAME_ASSEMBLY}.dll"

# Roles of index.json that this extractor needs. `dataManager` is not used here.
REQUIRED_ROLES = ("hero", "heroData", "heroManager", "combatStyleCell", "synergyCell")
REQUIRED_ENUMS = ("heroId", "combatStyle", "heroUpgrade")

# Number of the first synergy slot (hero fields are synergyHero1, synergyHero2_1, ...).
FIRST_SLOT = 1
# A rank below this is shown as this rank in the app (rank 0 is "unlocked from the start").
MIN_RANK_OPTION = 1

SYNERGY_HERO_FIELD = re.compile(r"^synergyHero(\d+)(?:_(\d+))?$")


class StatKind(Enum):
    """How a hero stat field is serialized."""

    TEXT = "text"
    NUMBER = "number"
    # An Anti-Cheat Toolkit (ACTk) obscured number: a dict whose plain value is `fakeValue`.
    OBSCURED_NUMBER = "obscured number"


# Hero stat fields in output order: (output key, serialized field, kind).
HERO_STAT_FIELDS = (
    ("rarity", "heroRarity", StatKind.NUMBER),
    ("heroClassIndex", "heroClass", StatKind.NUMBER),
    ("pronoun", "pronoun", StatKind.TEXT),
    ("backstory", "backstory", StatKind.TEXT),
    ("baseCost", "baseCost", StatKind.OBSCURED_NUMBER),
    ("baseDpsRatio", "baseDpsRatio", StatKind.OBSCURED_NUMBER),
    ("baseAttSpeed", "baseAttSpeed", StatKind.OBSCURED_NUMBER),
    ("baseRangeRatio", "baseRangeRatio", StatKind.OBSCURED_NUMBER),
    ("baseCritChance", "baseCritChance", StatKind.OBSCURED_NUMBER),
    ("skillTitle", "skillTitle", StatKind.TEXT),
    ("baseSkillActiveTime", "baseSkillActiveTime", StatKind.OBSCURED_NUMBER),
    ("baseSkillCooldownTime", "baseSkillCooldownTime", StatKind.OBSCURED_NUMBER),
    ("skillPowerBonusEffect", "skillPowerBonusEffect", StatKind.TEXT),
    ("skillDurationTimeEffect", "skillDurationTimeEffect", StatKind.NUMBER),
    ("skillMasteryBaseReqVal", "skillMasteryBaseReqVal", StatKind.NUMBER),
)

# An obscured value's fakeValue is the plain value only when both flags are set: an inactive fake
# value or a value that was never initialised holds a placeholder, not the stat.
OBSCURED_TRUST_FLAGS = ("fakeValueActive", "inited")

# (serialized file name, path id): path ids are only unique inside one serialized file.
ObjectKey = tuple[str, int]


def load_sibling_module(name: str) -> ModuleType:
    """Loads scripts/<name>.py by path; isolated mode (-I) keeps this folder off sys.path."""
    path = Path(__file__).with_name(f"{name}.py")
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot load {path.name}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    # A cached .pyc would sit next to the script and embed the absolute path of the checkout.
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


unity_snapshot = load_sibling_module("unity_snapshot")

# The snapshot, the index or the asset is missing something or is ambiguous.
ExtractionError = unity_snapshot.ExtractionError


@dataclass(frozen=True)
class GameIndex:
    assembly_sha256: str
    role_classes: dict[str, str]
    enum_names: dict[str, dict[int, str]]


@dataclass(frozen=True)
class LoadedAsset:
    """The loaded asset with one pass over its objects."""

    env: Environment
    unity_version: str
    script_classes: dict[ObjectKey, str]
    behaviours: dict[ObjectKey, list[ObjectReader]]


class Instance(NamedTuple):
    key: ObjectKey
    owner: SerializedFile
    data: dict[str, Any]


# --- index.json -------------------------------------------------------------------------------


def load_index(index_path: Path) -> GameIndex:
    try:
        document = json.loads(index_path.read_text(encoding="utf8"))
    except (OSError, ValueError) as error:
        raise ExtractionError(f"cannot read index {index_path.name}: {error}") from error

    roles = document.get("roles")
    enums = document.get("enums")
    if not isinstance(roles, dict) or not isinstance(enums, dict):
        raise ExtractionError("index has no 'roles' or no 'enums' section")

    role_classes: dict[str, str] = {}
    for role in REQUIRED_ROLES:
        class_name = roles.get(role)
        if not isinstance(class_name, str) or not class_name:
            raise ExtractionError(
                f"index role '{role}' is null: GameIl index found no class for it in the assembly"
            )
        role_classes[role] = class_name

    enum_names = {key: enum_name_table(key, enums.get(key)) for key in REQUIRED_ENUMS}
    sha256 = document.get("assemblySha256")
    if not isinstance(sha256, str) or not sha256:
        raise ExtractionError("index has no 'assemblySha256'")
    return GameIndex(sha256.lower(), role_classes, enum_names)


def enum_name_table(enum_key: str, enum: Any) -> dict[int, str]:
    members = enum.get("members") if isinstance(enum, dict) else None
    if not isinstance(members, list) or not members:
        raise ExtractionError(f"index enum '{enum_key}' is missing or has no members")

    names: dict[int, str] = {}
    for member in members:
        if not isinstance(member, dict) or "name" not in member or "value" not in member:
            raise ExtractionError(f"index enum '{enum_key}' has a malformed member: {member}")
        value, name = member["value"], member["name"]
        if value in names:
            raise ExtractionError(
                f"index enum '{enum_key}' has two members with value {value}: "
                f"'{names[value]}' and '{name}'"
            )
        names[value] = name
    return names


def enum_name(names: dict[int, str], enum_key: str, value: int, context: str) -> str:
    if value not in names:
        raise ExtractionError(f"{context}: value {value} is not a member of enum '{enum_key}'")
    return names[value]


# --- snapshot ---------------------------------------------------------------------------------


def snapshot_paths(snapshot: Path) -> tuple[Path, Path, Path]:
    """Returns (data.unity3d, Managed folder, Assembly-CSharp.dll) of the snapshot."""
    labelled = (
        (snapshot / DATA_RELATIVE_PATH, "data.unity3d"),
        (snapshot / MANAGED_RELATIVE_PATH, "Managed folder"),
        (snapshot / ASSEMBLY_RELATIVE_PATH, f"{GAME_ASSEMBLY}.dll"),
    )
    for path, label in labelled:
        if not path.exists():
            raise ExtractionError(f"snapshot has no {label} at {path.relative_to(snapshot)}")
    data_path, managed_path, assembly_path = (path for path, _ in labelled)
    return data_path, managed_path, assembly_path


def verify_index_matches_assembly(index: GameIndex, assembly: Path) -> None:
    actual = hashlib.sha256(assembly.read_bytes()).hexdigest()
    if actual != index.assembly_sha256:
        raise ExtractionError(
            f"index was built from a different {GAME_ASSEMBLY}.dll than the snapshot's "
            f"(index {index.assembly_sha256[:12]}..., snapshot {actual[:12]}...)"
        )


# --- asset scan -------------------------------------------------------------------------------


def external_file_name(owner: SerializedFile, file_id: int) -> str:
    """Name of the serialized file a pointer with this file id points into (0 = the owner)."""
    if file_id == 0:
        return owner.name
    if file_id < 0 or file_id > len(owner.externals):
        raise ExtractionError(f"{owner.name}: pointer to unknown external file {file_id}")
    return PurePosixPath(owner.externals[file_id - 1].path.replace("\\", "/")).name


def pointer_key(owner: SerializedFile, pointer: Any, context: str) -> ObjectKey | None:
    """Object a pointer field points to, or None for a null pointer."""
    if not isinstance(pointer, dict):
        raise ExtractionError(f"{context}: expected a pointer, found {type(pointer).__name__}")
    path_id = pointer.get("m_PathID")
    if not path_id:
        return None
    return (external_file_name(owner, pointer.get("m_FileID", 0)), path_id)


def scan_objects(env: Environment) -> LoadedAsset:
    """One pass: Unity versions, Assembly-CSharp MonoScripts, MonoBehaviours by their script."""
    file_versions: dict[str, str] = {}
    script_classes: dict[ObjectKey, str] = {}
    behaviours: dict[ObjectKey, list[ObjectReader]] = defaultdict(list)

    for obj in env.objects:
        file_versions[obj.assets_file.name] = str(obj.assets_file.unity_version)
        type_name = obj.type.name
        if type_name == "MonoScript":
            script = obj.read()
            if script.m_AssemblyName.removesuffix(".dll") == GAME_ASSEMBLY:
                namespace = f"{script.m_Namespace}." if script.m_Namespace else ""
                script_classes[(obj.assets_file.name, obj.path_id)] = namespace + script.m_ClassName
        elif type_name == "MonoBehaviour":
            script_pointer = obj.parse_monobehaviour_head().m_Script
            script_file = external_file_name(obj.assets_file, script_pointer.m_FileID)
            behaviours[(script_file, script_pointer.m_PathID)].append(obj)

    read_files = unity_snapshot.game_behaviour_files(script_classes, behaviours)
    return LoadedAsset(env, unity_snapshot.typetree_version(file_versions, read_files), script_classes, behaviours)


def load_asset(data_path: Path, managed_path: Path) -> LoadedAsset:
    asset = scan_objects(UnityPy.load(str(data_path)))
    generator = TypeTreeGenerator(asset.unity_version)
    generator.load_local_dll_folder(str(managed_path))
    asset.env.typetree_generator = generator
    return asset


def read_instances(asset: LoadedAsset, role: str, class_name: str) -> list[Instance]:
    script_keys = [key for key, name in asset.script_classes.items() if name == class_name]
    if len(script_keys) != 1:
        raise ExtractionError(
            f"role '{role}': expected exactly one {GAME_ASSEMBLY} MonoScript named "
            f"'{class_name}', found {len(script_keys)}"
        )
    instances = [
        Instance((obj.assets_file.name, obj.path_id), obj.assets_file, obj.read_typetree())
        for obj in asset.behaviours.get(script_keys[0], [])
    ]
    if not instances:
        raise ExtractionError(f"role '{role}': class '{class_name}' has no instance in the asset")
    return instances


def single_instance(instances: list[Instance], role: str) -> Instance:
    if len(instances) != 1:
        raise ExtractionError(f"role '{role}': expected one instance, found {len(instances)}")
    return instances[0]


def required_field(data: dict[str, Any], field: str, context: str) -> Any:
    if field not in data:
        raise ExtractionError(f"{context}: serialized field '{field}' is missing")
    return data[field]


def describe(value: Any) -> str:
    """Short description of an unexpected serialized value for an error message."""
    return f"{type(value).__name__} {value!r:.80}"


def obscured_value(value: Any, context: str) -> Any:
    """Plain value of an ACTk obscured field (its fakeValue), only when the field vouches for it."""
    if not isinstance(value, dict) or "fakeValue" not in value:
        raise ExtractionError(
            f"{context}: expected an obscured value with fakeValue, found {describe(value)}"
        )
    unset = [flag for flag in OBSCURED_TRUST_FLAGS if not value.get(flag)]
    if unset:
        flags = " and ".join(unset)
        raise ExtractionError(
            f"{context}: obscured value has {flags} unset, so its fakeValue is not the stat"
        )
    return value["fakeValue"]


def finite_number(value: Any, context: str) -> int | float:
    # bool is an int subclass; a flag is not a stat.
    is_number = isinstance(value, (int, float)) and not isinstance(value, bool)
    if not is_number or not math.isfinite(value):
        raise ExtractionError(f"{context}: expected a finite number, found {describe(value)}")
    return value


def hero_stat(value: Any, kind: StatKind, context: str) -> Any:
    if kind is StatKind.TEXT:
        if not isinstance(value, str):
            raise ExtractionError(f"{context}: expected text, found {describe(value)}")
        return value
    if kind is StatKind.OBSCURED_NUMBER:
        return finite_number(obscured_value(value, context), context)
    return finite_number(value, context)


# --- synergy and combat style ranks -----------------------------------------------------------


def slot_ranks_from_cells(cells: list[Instance]) -> dict[int, int]:
    """synergyNum -> rankReq of the synergy cells; duplicate cells must agree."""
    ranks: dict[int, int] = {}
    for cell in cells:
        slot = required_field(cell.data, "synergyNum", "synergy cell")
        rank = required_field(cell.data, "rankReq", f"synergy cell {slot}")
        if ranks.setdefault(slot, rank) != rank:
            raise ExtractionError(f"synergy slot {slot}: cells disagree on rankReq")
    return ranks


def synergy_rank_by_slot(tier_ranks: list[int], cell_ranks: dict[int, int]) -> dict[int, int]:
    """Rank each synergy slot unlocks at, checked against the synergy cells.

    HeroManager.synergyRequiredRanks holds one rank per rank tier (nine entries on v17.02), not
    one per slot: the game's UI code indexes it with two slots per tier, then one slot for each of
    the last two tiers. The tier of a slot is therefore taken from the slot's own cell (the tier
    whose rank equals the cell's rankReq), and the structure is asserted: slot numbers start at
    FIRST_SLOT without gaps, the first slot uses tier 0 (index 0 = first slot), tiers never go
    backwards or skip one, and the last slot reaches the last tier.
    """
    if not tier_ranks:
        raise ExtractionError("HeroManager.synergyRequiredRanks is empty")
    if tier_ranks != sorted(set(tier_ranks)):
        raise ExtractionError(f"synergyRequiredRanks is not strictly ascending: {tier_ranks}")

    slots = sorted(cell_ranks)
    if slots != list(range(FIRST_SLOT, FIRST_SLOT + len(slots))):
        raise ExtractionError(f"synergy cell slots are not {FIRST_SLOT}..N without gaps: {slots}")

    unknown = [slot for slot in slots if cell_ranks[slot] not in tier_ranks]
    if unknown:
        raise ExtractionError(
            f"synergy slot(s) {unknown}: cell rankReq is not in synergyRequiredRanks {tier_ranks}"
        )

    tier_by_slot = {slot: tier_ranks.index(cell_ranks[slot]) for slot in slots}
    if tier_by_slot[FIRST_SLOT] != 0:
        raise ExtractionError(
            f"slot {FIRST_SLOT} uses synergyRequiredRanks[{tier_by_slot[FIRST_SLOT]}], not [0]"
        )
    bad_steps = [
        slot for slot in slots[1:] if tier_by_slot[slot] - tier_by_slot[slot - 1] not in (0, 1)
    ]
    if bad_steps:
        raise ExtractionError(f"synergy slot(s) {bad_steps}: tier goes backwards or skips a tier")
    last_slot = slots[-1]
    if tier_by_slot[last_slot] != len(tier_ranks) - 1:
        raise ExtractionError(
            f"slot {last_slot} uses tier {tier_by_slot[last_slot]}, but synergyRequiredRanks "
            f"has {len(tier_ranks)} tiers"
        )
    return {slot: tier_ranks[tier] for slot, tier in tier_by_slot.items()}


def derive_rank_options(rank_by_slot: dict[int, int]) -> list[int]:
    return sorted({max(rank, MIN_RANK_OPTION) for rank in rank_by_slot.values()})


def combat_style_unlocks(
    cells: list[Instance], style_names: dict[int, str]
) -> list[dict[str, Any]]:
    """One entry per combat style from the combat style cells (the game has duplicate cells)."""
    rank_by_style: dict[int, int] = {}
    for cell in cells:
        style = required_field(cell.data, "combatStyle", "combat style cell")
        rank = required_field(cell.data, "rankReq", f"combat style cell {style}")
        if rank_by_style.setdefault(style, rank) != rank:
            raise ExtractionError(f"combat style {style}: cells disagree on rankReq")
    return [
        {
            "styleIndex": style,
            "style": enum_name(style_names, "combatStyle", style, "combat style cell"),
            "rankReq": rank_by_style[style],
        }
        for style in sorted(rank_by_style)
    ]


# --- heroes -----------------------------------------------------------------------------------


def synergy_slots(data: dict[str, Any]) -> dict[int, list[str]]:
    """slot -> serialized hero fields of that slot in member order (synergyHero1, 2_1, 2_2, ...)."""
    fields: dict[int, list[tuple[int, str]]] = defaultdict(list)
    for field in data:
        match = SYNERGY_HERO_FIELD.match(field)
        if match:
            suffix = int(match.group(2)) if match.group(2) else 0
            fields[int(match.group(1))].append((suffix, field))
    return {slot: [name for _, name in sorted(entries)] for slot, entries in sorted(fields.items())}


def hero_stats(data: dict[str, Any], context: str) -> dict[str, Any]:
    return {
        output_key: hero_stat(required_field(data, field, context), kind, f"{context} field '{field}'")
        for output_key, field, kind in HERO_STAT_FIELDS
    }


def check_milestone_counts(heroes: list[dict[str, Any]], milestone_levels: Any) -> None:
    """Every hero has exactly one milestone upgrade per HeroManager.milestoneRequiredLevels entry."""
    if not isinstance(milestone_levels, list) or not milestone_levels:
        raise ExtractionError(
            f"HeroManager.milestoneRequiredLevels is not a non-empty list: {describe(milestone_levels)}"
        )
    mismatched = [
        f"hero '{hero['name']}' has {len(hero['milestoneUpgrades'])} milestone upgrades"
        for hero in heroes
        if len(hero["milestoneUpgrades"]) != len(milestone_levels)
    ]
    if mismatched:
        raise ExtractionError(
            f"milestoneRequiredLevels has {len(milestone_levels)} levels, but "
            + "; ".join(mismatched)
        )


def hero_base_record(hero: Instance, index: GameIndex, style_by_data: dict[ObjectKey, str]) -> dict:
    data = hero.data
    name = required_field(data, "heroName", "hero")
    context = f"hero '{name}'"
    hero_id = required_field(data, "heroId", context)
    data_key = pointer_key(hero.owner, required_field(data, "heroData", context), context)
    if data_key not in style_by_data:
        raise ExtractionError(f"{context}: heroData pointer does not reach a HeroData instance")

    upgrade_names = index.enum_names["heroUpgrade"]
    return {
        "componentPathId": hero.key[1],
        "id": enum_name(index.enum_names["heroId"], "heroId", hero_id, context),
        "heroIdIndex": hero_id,
        "name": name,
        **hero_stats(data, context),
        "milestoneUpgrades": [
            {"id": upgrade, "name": enum_name(upgrade_names, "heroUpgrade", upgrade, context)}
            for upgrade in required_field(data, "listMilestoneUpgrades", context)
        ],
        "synergies": [],
        "combatStyle": style_by_data[data_key],
    }


def hero_synergies(
    hero: Instance,
    record: dict,
    rank_by_slot: dict[int, int],
    records_by_key: dict[ObjectKey, dict],
    index: GameIndex,
) -> list[dict[str, Any]]:
    context = f"hero '{record['name']}'"
    slot_fields = synergy_slots(hero.data)
    unknown = [slot for slot in slot_fields if slot not in rank_by_slot]
    if unknown:
        raise ExtractionError(f"{context}: synergy slot(s) {unknown} have no synergy cell")

    upgrade_names = index.enum_names["heroUpgrade"]
    synergies = []
    for slot, fields in slot_fields.items():
        partners = []
        for field in fields:
            key = pointer_key(hero.owner, hero.data[field], f"{context} field {field}")
            # The synergy belongs to this hero (its owner) and needs every partner its slot points
            # to; the game reads each partner's hero id without a null check. A slot with a missing
            # partner would be a different synergy, so it stops the run instead of being shortened.
            if key is None:
                raise ExtractionError(f"{context} field {field}: partner pointer is null")
            if key not in records_by_key:
                raise ExtractionError(f"{context} field {field}: pointer does not reach a hero")
            partners.append(records_by_key[key])
        upgrade = required_field(hero.data, f"synergyUpgrade{slot}", context)
        synergies.append(
            {
                "slot": slot,
                "requiredRank": rank_by_slot[slot],
                "upgradeId": upgrade,
                "upgradeName": enum_name(
                    upgrade_names, "heroUpgrade", upgrade, f"{context} slot {slot}"
                ),
                "memberIds": [record["id"], *[partner["id"] for partner in partners]],
                "members": [record["name"], *[partner["name"] for partner in partners]],
            }
        )
    return synergies


def build_heroes(
    hero_instances: list[Instance],
    data_instances: list[Instance],
    rank_by_slot: dict[int, int],
    index: GameIndex,
) -> list[dict[str, Any]]:
    style_names = index.enum_names["combatStyle"]
    style_by_data = {
        data.key: enum_name(
            style_names,
            "combatStyle",
            required_field(data.data, "combatStyle", "hero data"),
            "hero data",
        )
        for data in data_instances
    }
    # Partners are resolved against the base records (id and name), so every hero is read first.
    base = {hero.key: hero_base_record(hero, index, style_by_data) for hero in hero_instances}
    records = [
        {
            **base[hero.key],
            "synergies": hero_synergies(hero, base[hero.key], rank_by_slot, base, index),
        }
        for hero in hero_instances
    ]

    heroes = sorted(records, key=lambda record: record["heroIdIndex"])
    ids = [record["heroIdIndex"] for record in heroes]
    duplicates = sorted({hero_id for hero_id in ids if ids.count(hero_id) > 1})
    if duplicates:
        raise ExtractionError(f"more than one hero instance for heroId {duplicates}")
    return heroes


# --- main -------------------------------------------------------------------------------------


def extract(snapshot: Path, index: GameIndex) -> dict[str, Any]:
    data_path, managed_path, assembly_path = snapshot_paths(snapshot)
    verify_index_matches_assembly(index, assembly_path)

    asset = load_asset(data_path, managed_path)
    roles = {
        role: read_instances(asset, role, class_name)
        for role, class_name in index.role_classes.items()
    }

    manager = single_instance(roles["heroManager"], "heroManager").data
    tier_ranks = required_field(manager, "synergyRequiredRanks", "HeroManager")
    milestone_levels = required_field(manager, "milestoneRequiredLevels", "HeroManager")
    rank_by_slot = synergy_rank_by_slot(tier_ranks, slot_ranks_from_cells(roles["synergyCell"]))
    heroes = build_heroes(roles["hero"], roles["heroData"], rank_by_slot, index)
    check_milestone_counts(heroes, milestone_levels)

    return {
        "source": {"unityVersion": asset.unity_version},
        "synergyRequiredRankBySlot": rank_by_slot,
        "rankOptions": derive_rank_options(rank_by_slot),
        "milestoneRequiredLevels": milestone_levels,
        "combatStyleUnlocks": combat_style_unlocks(
            roles["combatStyleCell"], index.enum_names["combatStyle"]
        ),
        "heroes": heroes,
    }


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Extract Idle Hero TD master data.")
    parser.add_argument("--snapshot", type=Path, required=True, help="snapshot folder")
    parser.add_argument("--index", type=Path, required=True, help="index.json from GameIl index")
    parser.add_argument("--out", type=Path, required=True, help="master data JSON to write")
    return parser.parse_args(argv)


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf8", newline="\n") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    try:
        payload = extract(args.snapshot, load_index(args.index))
    except ExtractionError as error:
        raise SystemExit(f"error: {error}") from error

    write_json(args.out, payload)
    print(f"Wrote: {args.out}")
    print(f"Heroes: {len(payload['heroes'])}")
    print(f"Milestone levels: {payload['milestoneRequiredLevels']}")
    print(f"Synergy slots: {len(payload['synergyRequiredRankBySlot'])}")
    print(f"Rank options: {payload['rankOptions']}")
    print(f"Combat styles: {len(payload['combatStyleUnlocks'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
