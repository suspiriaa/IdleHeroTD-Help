"""Reads the game's example teams ("Example Presets") from a snapshot into a test case file.

Usage:
    python -I -B scripts/extract-recommended-teams.py --snapshot <snapshotDir> --index <index.json>
        --game-data src/data/game-data.json --map-data src/data/map-data.json
        --out analysis/game-recommended-teams.json

Each example preset panel holds its heroes as the JSON the game writes for a hero preset (hero id,
place, combat style, target settings); the game loads that list when the player presses "Load This
Preset". The panel class is found by its serialized fields, never by its (obfuscated) name. The
panel shows a localized title ("Rank 100 Gold Farm") and a localized description: the title gives
the goal and the rank, the description the primary attacker when it names exactly one hero. The map
is the one whose example panel (the map icon list's listExamplePanels) holds the preset. Hero ids
come from the HeroId enum of index.json, and the English hero names of game-data.json must map onto
those enum names one to one. A text that does not give a field in its stated form leaves the field
out and is listed under "unparsed" with its key; nothing is guessed. Long texts are not copied.
"""

import argparse
import importlib.util
import json
import re
import sys
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any

from UnityPy.environment import Environment
from UnityPy.helpers.TypeTreeNode import TypeTreeNode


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
map_names = load_sibling_module("map_names")
ExtractionError = unity_snapshot.ExtractionError
LoadedAsset = unity_snapshot.LoadedAsset
pointer_key = unity_snapshot.pointer_key
required_field = unity_snapshot.required_field

GAME_ASSEMBLY = unity_snapshot.GAME_ASSEMBLY
REQUIRED_ROLES = ("mapIconList",)
REQUIRED_ENUMS = ("heroId", "combatStyle")
# Serialized fields that together identify the example preset panel class.
PRESET_FIELDS = frozenset({"presetId", "presetHeroData", "heroIcons", "heroReqText", "rankReqText"})
EXAMPLE_PANELS_FIELD = "listExamplePanels"
# Scene objects of a panel that carry its title and its description.
TITLE_OBJECT = "title text"
DESCRIPTION_OBJECT = "info text"
LOCALIZE_EVENT = ("Unity.Localization", "UnityEngine.Localization.Components", "LocalizeStringEvent")
TRANSFORM_TYPES = ("Transform", "RectTransform")

# "'Rank 100 Gold Farm'" or "'First Push Team'": the title word before Team/Farm is the goal.
TITLE = re.compile(
    r"""^['"]?(?:Rank (?P<rank>\d{1,3}(?:,\d{3})+|\d+)|First) (?P<goal>[A-Za-z]+) (?:Team|Farm)['"]?$"""
)
GOAL_WORDS = {"push": "push", "exp": "exp", "gold": "gold", "energy": "energy", "battlepass": "battlepass"}
# The two forms in which a description names the one hero that does the killing.
ATTACKER_SENTENCES = (
    re.compile(r"\bThe highlighted (?P<name>[A-Z][A-Za-z]*) hero is your primary attacker\."),
    re.compile(r"\b(?P<name>[A-Z][A-Za-z]*) is the only attacker\b"),
)
# A key a developer named (goldFarm_rank100); keys made from the text itself are not used as ids.
NAMED_KEY = re.compile(r"^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$")
OBSCURED_FLAGS = ("fakeValueActive", "inited")
OBSCURED_PARTS = ("fakeValue", "hiddenValue", "currentCryptoKey")
# The slider is a float32 in the game; four decimals keep its value without float noise.
RANGE_SLIDER_DECIMALS = 4

Table = tuple[int, dict[str, Any]]


# --- parsing (no asset needed) ----------------------------------------------------------------


def parse_title(text: str) -> tuple[str, int | None] | None:
    """(goal, rank or None) of a title in its stated form, else None."""
    match = TITLE.match(text.strip())
    goal = GOAL_WORDS.get(match.group("goal").lower()) if match else None
    if goal is None:
        return None
    rank = match.group("rank")
    return goal, int(rank.replace(",", "")) if rank else None


def parse_primary_attacker(text: str, ids_by_name: dict[str, str]) -> tuple[str | None, str | None]:
    """(hero id, None) when the text names exactly one known hero as attacker, else (None, reason)."""
    names = {match.group("name") for pattern in ATTACKER_SENTENCES for match in pattern.finditer(text)}
    if not names:
        return None, "the text names no single primary attacker"
    if len(names) > 1:
        return None, "the text names more than one primary attacker"
    name = names.pop()
    if name not in ids_by_name:
        return None, f"'{name}' is not the English name of a hero"
    return ids_by_name[name], None


def hero_ids_by_name(heroes: list[dict[str, Any]], enum_names: set[str]) -> dict[str, str]:
    """English hero name -> hero id; every id must be a HeroId enum name and every name unique."""
    ids: dict[str, str] = {}
    for hero in heroes:
        hero_id, name = hero["id"], hero["name"]
        if hero_id not in enum_names:
            raise ExtractionError(f"hero id '{hero_id}' is not a HeroId enum name")
        if name in ids:
            raise ExtractionError(f"'{name}' is the name of more than one hero")
        ids[name] = hero_id
    return ids


def enum_name(names: dict[int, str], enum_key: str, value: Any, context: str) -> str:
    if isinstance(value, bool) or value not in names:
        raise ExtractionError(f"{context}: value {value} is not a member of enum '{enum_key}'")
    return names[value]


def plain_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def obscured_int(value: Any, context: str) -> int:
    """An ACTk obscured int whose fakeValue is vouched for by its flags and by hiddenValue ^ key."""
    if not isinstance(value, dict) or not all(plain_int(value.get(part)) for part in OBSCURED_PARTS):
        raise ExtractionError(f"{context} is not an obscured int")
    unset = [flag for flag in OBSCURED_FLAGS if value.get(flag) is not True]
    if unset:
        raise ExtractionError(f"{context} obscured value has {' and '.join(unset)} unset")
    if value["hiddenValue"] ^ value["currentCryptoKey"] != value["fakeValue"]:
        raise ExtractionError(f"{context} hiddenValue XOR currentCryptoKey does not match fakeValue")
    return value["fakeValue"]


def flag(data: dict[str, Any], field: str, context: str) -> bool:
    value = required_field(data, field, context)
    if not isinstance(value, bool):
        raise ExtractionError(f"{context}: {field} is not a boolean")
    return value


def target_label(skill_support: bool, no_skills: bool) -> str:
    """The target setting as the example panel labels it: chilling, support or attacking."""
    if skill_support and no_skills:
        return "chilling"
    return "support" if skill_support else "attacking"


def read_hero_entry(text: str, enums: dict[str, dict[int, str]], context: str) -> dict[str, Any]:
    """One hero of a preset: its place, hero id, combat style and target setting."""
    try:
        data = json.loads(text)
    except ValueError as error:
        raise ExtractionError(f"{context}: hero entry is not JSON ({error})") from error
    if not isinstance(data, dict):
        raise ExtractionError(f"{context}: hero entry is not a JSON object")
    hero_id = required_field(data, "heroId", context)
    style = required_field(data, "combatStyle", context)
    placement = required_field(data, "placementNum", context)
    support, no_skills = (flag(data, field, context) for field in ("targetSkillSupport", "targetNoSkills"))
    return {
        "placement": obscured_int(placement, f"{context}: placementNum"),
        "heroId": enum_name(enums["heroId"], "heroId", hero_id, context),
        "style": enum_name(enums["combatStyle"], "combatStyle", style, context),
        "target": target_label(support, no_skills),
        "rangeSlider": range_slider(required_field(data, "rangeSlider", context), context),
    }


def range_slider(value: Any, context: str) -> float:
    """The targeting range slider (1 = full range); it also shortens the hero's synergy reach."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 < value <= 1:
        raise ExtractionError(f"{context}: rangeSlider {value!r} is not in (0, 1]")
    return round(value, RANGE_SLIDER_DECIMALS)


# --- index, snapshot and localization ---------------------------------------------------------


@dataclass(frozen=True)
class Inputs:
    enums: dict[str, dict[int, str]]
    role_classes: dict[str, str]
    ids_by_name: dict[str, str]
    hero_order: dict[str, int]
    maps: dict[int, dict[str, Any]]
    source: dict[str, Any]


def enum_table(enum: Any, key: str) -> dict[int, str]:
    members = enum.get("members") if isinstance(enum, dict) else None
    if not isinstance(members, list) or not members:
        raise ExtractionError(f"index enum '{key}' is missing or has no members")
    return {member["value"]: member["name"] for member in members}


def read_json(path: Path, label: str) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf8"))
    except (OSError, ValueError) as error:
        raise ExtractionError(f"cannot read {label} {path.name}: {error}") from error


def read_inputs(args: argparse.Namespace) -> Inputs:
    index = unity_snapshot.read_index(args.index)
    _, _, assembly = unity_snapshot.snapshot_paths(args.snapshot)
    unity_snapshot.verify_index_matches_assembly(index.assembly_sha256, assembly)
    enums = {key: enum_table(index.enums.get(key), key) for key in REQUIRED_ENUMS}

    game_data = read_json(args.game_data, "game data")
    manifest = read_json(args.snapshot / "manifest.json", "snapshot manifest")
    if manifest.get("buildGuid") != game_data["source"]["buildGuid"]:
        raise ExtractionError("the game data was built from another build than the snapshot")
    heroes = game_data["heroes"]
    maps = {game_map["index"]: game_map for game_map in read_json(args.map_data, "map data")["maps"]}
    return Inputs(
        enums=enums,
        role_classes=unity_snapshot.role_classes(index.roles, REQUIRED_ROLES),
        ids_by_name=hero_ids_by_name(heroes, set(enums["heroId"].values())),
        hero_order={hero["id"]: position for position, hero in enumerate(heroes)},
        maps=maps,
        source={"buildGuid": game_data["source"]["buildGuid"], "label": game_data["source"]["label"]},
    )


@dataclass(frozen=True)
class Localization:
    shared: list[Table]
    english: list[Table]

    def shared_table(self, name: str, context: str) -> Table:
        """The shared table a reference names, by collection name or by "GUID:<guid>"."""
        field, value = ("m_TableCollectionName", name)
        if name.startswith("GUID:"):
            field, value = ("m_TableCollectionNameGuidString", name.removeprefix("GUID:"))
        tables = [table for table in self.shared if table[1].get(field) == value]
        if len(tables) != 1:
            raise ExtractionError(f"{context}: localization table '{name}' found {len(tables)} times")
        return tables[0]

    def entry(self, reference: dict[str, Any], context: str) -> tuple[str, str]:
        """(key, English text) of a LocalizeStringEvent's string reference."""
        path_id, shared = self.shared_table(reference["m_TableReference"]["m_TableCollectionName"], context)
        entry_ref = reference["m_TableEntryReference"]
        # A reference names its entry by id, or by key when the id is 0.
        key_id, key = entry_ref.get("m_KeyId", 0), entry_ref.get("m_Key", "")
        entries = [e for e in shared["m_Entries"] if (e["m_Id"] == key_id if key_id else e["m_Key"] == key)]
        tables = [t for _, t in self.english if t.get("m_SharedData", {}).get("m_PathID") == path_id]
        if len(entries) != 1 or len(tables) != 1:
            raise ExtractionError(f"{context}: localization entry {key_id or key!r} is not found once")
        texts = [e["m_Localized"] for e in tables[0]["m_TableData"] if e["m_Id"] == entries[0]["m_Id"]]
        if len(texts) != 1 or not isinstance(texts[0], str) or not texts[0]:
            raise ExtractionError(f"{context}: localization key {entries[0]['m_Key']!r} has no English text")
        return entries[0]["m_Key"], texts[0]


def load_localization(snapshot: Path) -> Localization:
    directory = snapshot / map_names.LOCALIZATION_RELATIVE_PATH
    try:
        shared = map_names.table_behaviours(directory / map_names.SHARED_TABLE_BUNDLE, "m_Entries")
        english = [
            table
            for table in map_names.table_behaviours(directory / map_names.ENGLISH_TABLE_BUNDLE, "m_TableData")
            if table[1].get("m_LocaleId", {}).get("m_Code") == map_names.ENGLISH_LOCALE
        ]
    except map_names.LocalizationError as error:
        raise ExtractionError(str(error)) from error
    return Localization(shared, english)


# --- the scene --------------------------------------------------------------------------------


def string_list_fixed(nodes: list[Any]) -> TypeTreeNode:
    """The class's type tree with each List<string> field read as a list.

    UnityPy's generator types a List<string> field as "string" over an Array of strings, which reads
    the list's length as a text length. Retyping that node as "vector" reads the list.
    """
    def is_string_list(i: int) -> bool:
        node = nodes[i]
        if node.m_Type != "string" or i + 3 >= len(nodes):
            return False
        array, element = nodes[i + 1], nodes[i + 3]
        return array.m_Type == "Array" and element.m_Type == "string" and element.m_Level == node.m_Level + 2

    retyped = [
        TypeTreeNode(
            node.m_Level, "vector" if is_string_list(i) else node.m_Type, node.m_Name, 0, 0, m_MetaFlag=node.m_MetaFlag
        )
        for i, node in enumerate(nodes)
    ]
    return TypeTreeNode.from_list(retyped)


def preset_class(asset: LoadedAsset) -> tuple[str, TypeTreeNode]:
    """The one game class with instances whose serialized fields include PRESET_FIELDS."""
    generator = asset.env.typetree_generator
    classes = sorted({asset.script_classes[key] for key in asset.behaviours if key in asset.script_classes})
    matches = []
    for class_name in classes:
        nodes = generator.get_nodes(f"{GAME_ASSEMBLY}.dll", class_name)
        if PRESET_FIELDS <= {node.m_Name for node in nodes if node.m_Level == 1}:
            matches.append((class_name, string_list_fixed(nodes)))
    if len(matches) != 1:
        raise ExtractionError(f"expected one example preset class, found {len(matches)}")
    return matches[0]


def localize_event_objects(env: Environment, asset: LoadedAsset) -> set[tuple[str, int]]:
    """(file, path id) of every LocalizeStringEvent component."""
    scripts = []
    for obj in env.objects:
        if obj.type.name == "MonoScript":
            script = obj.read()
            identity = (script.m_AssemblyName.removesuffix(".dll"), script.m_Namespace, script.m_ClassName)
            if identity == LOCALIZE_EVENT:
                scripts.append((obj.assets_file.name, obj.path_id))
    if len(scripts) != 1:
        raise ExtractionError(f"expected one LocalizeStringEvent script, found {len(scripts)}")
    return {(obj.assets_file.name, obj.path_id) for obj in asset.behaviours.get(scripts[0], [])}


class Scene:
    """Transform hierarchy of the serialized file a panel lives in."""

    def __init__(self, file: Any) -> None:
        self.file = file

    def read(self, path_id: int, types: tuple[str, ...]) -> Any:
        obj = self.file.objects.get(path_id)
        if obj is None or obj.type.name not in types:
            raise ExtractionError(f"{self.file.name}: object {path_id} is not a {'/'.join(types)}")
        return obj.read()

    def transform_of(self, game_object_id: int) -> Any:
        ids = [c.component.m_PathID for c in self.read(game_object_id, ("GameObject",)).m_Component]
        found = [self.read(i, TRANSFORM_TYPES) for i in ids if self.file.objects[i].type.name in TRANSFORM_TYPES]
        if len(found) != 1:
            raise ExtractionError(f"{self.file.name}: game object {game_object_id} has {len(found)} transforms")
        return found[0]

    def ancestors(self, transform: Any) -> list[int]:
        """Game object path ids of the transform's parents, nearest first."""
        found: list[int] = []
        while transform.m_Father.m_PathID:
            father = transform.m_Father
            transform = self.read(father.m_PathID, TRANSFORM_TYPES)
            if father.m_FileID != 0 or transform.m_GameObject.m_PathID in found:
                raise ExtractionError(f"{self.file.name}: transform {father.m_PathID} has an invalid parent chain")
            found.append(transform.m_GameObject.m_PathID)
        return found

    def descendants(self, transform: Any) -> list[Any]:
        """Game objects below the transform (itself included)."""
        stack, found, seen = [transform], [], set()
        while stack:
            current = stack.pop()
            if current.m_GameObject.m_PathID in seen:
                raise ExtractionError(f"{self.file.name}: game object {current.m_GameObject.m_PathID} is reached twice")
            seen.add(current.m_GameObject.m_PathID)
            found.append(self.read(current.m_GameObject.m_PathID, ("GameObject",)))
            stack.extend(self.read(child.m_PathID, TRANSFORM_TYPES) for child in current.m_Children)
        return found


# --- one panel --------------------------------------------------------------------------------


def panel_texts(
    scene: Scene, transform: Any, events: set[tuple[str, int]], localization: Localization, context: str
) -> dict[str, tuple[str, str]]:
    """object name -> (key, English text) for the panel's title and description objects."""
    texts: dict[str, list[tuple[str, str]]] = {TITLE_OBJECT: [], DESCRIPTION_OBJECT: []}
    for game_object in scene.descendants(transform):
        if game_object.m_Name not in texts:
            continue
        for component in game_object.m_Component:
            path_id = component.component.m_PathID
            if (scene.file.name, path_id) in events:
                reference = scene.file.objects[path_id].read_typetree()["m_StringReference"]
                texts[game_object.m_Name].append(localization.entry(reference, f"{context} {game_object.m_Name}"))
    for name, found in texts.items():
        if len(found) != 1:
            raise ExtractionError(f"{context}: expected one localized '{name}', found {len(found)}")
    return {name: found[0] for name, found in texts.items()}


def map_index(scene: Scene, transform: Any, panels: list[tuple[str, int] | None], context: str) -> int:
    ancestors = {(scene.file.name, path_id) for path_id in scene.ancestors(transform)}
    indices = [i for i, panel in enumerate(panels) if panel in ancestors]
    if len(indices) != 1:
        raise ExtractionError(f"{context}: under {len(indices)} example panels of the map icon list")
    return indices[0]


def team_heroes(placements: list[dict[str, Any]], hero_order: dict[str, int]) -> tuple[list, dict]:
    """[{heroId, count}] in game-data hero order, and heroId -> {style: count}."""
    counts = Counter(entry["heroId"] for entry in placements)
    order = sorted(counts, key=lambda hero_id: hero_order[hero_id])
    styles = {
        hero_id: dict(sorted(Counter(e["style"] for e in placements if e["heroId"] == hero_id).items()))
        for hero_id in order
    }
    return [{"heroId": hero_id, "count": counts[hero_id]} for hero_id in order], styles


def checked_placements(entries: list[dict[str, Any]], game_map: dict[str, Any], context: str) -> list[dict]:
    places = [entry["placement"] for entry in entries]
    if len(set(places)) != len(places) or not all(0 <= place < len(game_map["placements"]) for place in places):
        raise ExtractionError(f"{context}: places {places} are not distinct places of map '{game_map['key']}'")
    return sorted(entries, key=lambda entry: entry["placement"])


def build_team(
    preset_id: str, placements: list[dict], texts: dict[str, tuple[str, str]], map_key: str, inputs: Inputs
) -> tuple[dict, list]:
    """The team record and the fields its texts did not give."""
    title_key, title_text = texts[TITLE_OBJECT]
    description_key, description_text = texts[DESCRIPTION_OBJECT]
    source_key = description_key if NAMED_KEY.match(description_key) else title_key
    heroes, styles = team_heroes(placements, inputs.hero_order)
    team: dict[str, Any] = {"key": preset_id, "sourceKey": source_key, "titleKey": title_key}
    unparsed = []

    title = parse_title(title_text)
    if title is None:
        reason = "the title is not 'Rank <n> <goal> Team|Farm' or 'First <goal> Team|Farm'"
        unparsed.append({"key": preset_id, "sourceKey": title_key, "field": "goal", "reason": reason})
    else:
        team["goal"] = title[0]
        if title[1] is not None:
            team["rank"] = title[1]
    team["map"] = map_key

    attacker, reason = parse_primary_attacker(description_text, inputs.ids_by_name)
    if attacker is not None and attacker not in styles:
        attacker, reason = None, f"the text names {attacker}, who is not in the team"
    if attacker is None:
        unparsed.append({"key": preset_id, "sourceKey": source_key, "field": "primaryAttacker", "reason": reason})
    else:
        team["primaryAttacker"] = attacker
    return {**team, "heroes": heroes, "styles": styles, "placements": placements}, unparsed


# --- main -------------------------------------------------------------------------------------


def extract(args: argparse.Namespace) -> dict[str, Any]:
    inputs = read_inputs(args)
    data_path, managed_path, _ = unity_snapshot.snapshot_paths(args.snapshot)
    asset = unity_snapshot.load_asset(data_path, managed_path)
    localization = load_localization(args.snapshot)
    events = localize_event_objects(asset.env, asset)
    class_name, nodes = preset_class(asset)
    script_keys = [key for key, name in asset.script_classes.items() if name == class_name]
    if len(script_keys) != 1:
        raise ExtractionError(f"expected one script for the example preset class, found {len(script_keys)}")

    icon_list = unity_snapshot.single_instance(
        unity_snapshot.read_instances(asset, "mapIconList", inputs.role_classes["mapIconList"]), "mapIconList"
    )
    panels = [
        pointer_key(icon_list.owner, pointer, f"map icon list {EXAMPLE_PANELS_FIELD}")
        for pointer in unity_snapshot.required_list(icon_list.data, EXAMPLE_PANELS_FIELD, "map icon list")
    ]

    records = []
    for obj in asset.behaviours.get(script_keys[0], []):
        data = obj.read_typetree(nodes=nodes)
        preset_id = required_field(data, "presetId", "example preset")
        context = f"example preset '{preset_id}'"
        scene = Scene(obj.assets_file)
        transform = scene.transform_of(data["m_GameObject"]["m_PathID"])
        index = map_index(scene, transform, panels, context)
        if index not in inputs.maps:
            raise ExtractionError(f"{context}: map {index} is not in the map data")
        entries = [
            read_hero_entry(text, inputs.enums, f"{context} hero {number}")
            for number, text in enumerate(required_field(data, "presetHeroData", context))
        ]
        placements = checked_placements(entries, inputs.maps[index], context)
        texts = panel_texts(scene, transform, events, localization, context)
        team, unparsed = build_team(preset_id, placements, texts, inputs.maps[index]["key"], inputs)
        records.append((index, preset_id, team, unparsed))

    if not records:
        raise ExtractionError("the example preset class has no instance")
    records.sort(key=lambda record: record[:2])
    return {
        "source": inputs.source,
        "teams": [team for *_, team, _ in records],
        "unparsed": [entry for *_, entries in records for entry in entries],
    }


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Extract the game's example teams.")
    parser.add_argument("--snapshot", type=Path, required=True, help="snapshot folder")
    parser.add_argument("--index", type=Path, required=True, help="index.json from GameIl index")
    parser.add_argument("--game-data", type=Path, required=True, help="src/data/game-data.json")
    parser.add_argument("--map-data", type=Path, required=True, help="src/data/map-data.json")
    parser.add_argument("--out", type=Path, required=True, help="JSON file to write")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    try:
        payload = extract(args)
    except ExtractionError as error:
        raise SystemExit(f"error: {error}") from error

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf8", newline="\n") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")
    print(f"Wrote: {args.out}")
    print(f"Teams: {len(payload['teams'])}, unparsed fields: {len(payload['unparsed'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
