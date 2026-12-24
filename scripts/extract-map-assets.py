"""Reads hero portraits and ranges, map pictures, icons, tower placements and enemy paths.

Usage:
    python -I -B scripts/extract-map-assets.py
        --snapshot <snapshotDir> --index <index.json> --assets-out <dir> --out <raw-maps.json>

Inputs are the integrity-checked snapshot folder (forensics/snapshots/<build>/) and the index.json
written by `GameIl index` for the snapshot's Assembly-CSharp.dll. Nothing is read from the live
game folder. Every picture and position is reached through a serialized reference:

- hero pictures: the Sprite pointers `heroIconHead` / `heroIconFull` of each hero component;
- hero ranges: `baseRangeRatio` and `heroRarity` of each hero component (scripts/hero_range.py);
- map pictures: the Sprite pointers `mapIcon0` .. `mapIcon6` of the UI class that holds them;
- placements: the pointer lists `placements<Map>` of the hero manager (placement number from the
  component, position from its GameObject's transform);
- enemy paths: the Transform pointer lists `path<Map>[<lane>]` of the enemy manager, in the order
  the game walks them;
- stat and currency icons: the Texture2D objects of the exact names in ICON_TEXTURES;
- map names: the English entries of the localization tables, found through the shared key table;
- picture positions: the yellow placement markers found in each map picture, and the transform from
  scene positions to picture pixels fitted onto them (scripts/map_calibration.py).

Positions are scene positions {x, y, z} (the transform chain up to the scene root is applied), so a
map object that is offset in the scene is accounted for. Anything missing or ambiguous stops the run
with an error; nothing is guessed: a picture that does not show exactly ten markers, or whose
placements do not land on its markers closely enough, is refused, and so is a game that carries a
map this extractor does not list (an unknown placement list, enemy lane list or map icon field).
Pictures are written (as WebP) only after everything has been read, so a refused run leaves no
pictures behind.

Output (--out): {maps: [{index, key, nameEn, image, size, placements, path, paths, markers,
calibration}], heroes: {id: {head, full, rangeWorld}}}. `path` is the first lane of `paths`;
`image`, `head` and `full` are relative to the assets folder. Every placement and lane point has a picture
position `px` {x, y} next to its scene position `world`; `markers` are the marker centres found in
the picture (left to right, then top to bottom) and `calibration` is the fitted transform
{swap, sx, sy, tx, ty} with the distance in pixels from each placement to its marker (meanError,
maxError) and the height the placements stand at (yRef). The picture is seen from an angle, so a
point at another height than yRef is moved along the rows: py = sy * z + ty + h * (yRef - y) with
h = |sx| * sqrt(1 - (sy / sx)^2). Pixel values have two decimals. `rangeWorld` is the hero's attack
range without account or run bonuses, a radius in scene units on the ground plane (x, z).
"""

import argparse
import importlib.util
import json
import math
import re
import sys
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any, NamedTuple, TypeVar

from PIL import Image
from UnityPy.files import ObjectReader, SerializedFile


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


hero_range = load_sibling_module("hero_range")
map_calibration = load_sibling_module("map_calibration")
map_names = load_sibling_module("map_names")
scene_math = load_sibling_module("scene_math")
unity_snapshot = load_sibling_module("unity_snapshot")
Calibration = map_calibration.Calibration
NodeTransform = scene_math.NodeTransform
world_position = scene_math.world_position
ExtractionError = unity_snapshot.ExtractionError
Instance = unity_snapshot.Instance
LoadedAsset = unity_snapshot.LoadedAsset
required_field = unity_snapshot.required_field
required_list = unity_snapshot.required_list
resolve = unity_snapshot.resolve
single_instance = unity_snapshot.single_instance

# Roles of index.json that this extractor needs, and the enum of hero ids.
REQUIRED_ROLES = ("hero", "heroManager", "mapIconList", "enemyManager")
HERO_ID_ENUM = "heroId"

# Maps in game order (the order of the hero manager's placement lists and of mapIcon0..6): the
# localization key suffix, the placement list field and the enemy lane field prefix of each.
MAP_KEYS = (
    "islandHideout",
    "snowFort",
    "barrenDesert",
    "hauntedCemetery",
    "lavaDungeon",
    "sunnyFarm",
    "astralBattleground",
)
PLACEMENT_FIELDS = (
    "placementsForest",
    "placementsSnow",
    "placementsDesert",
    "placementsCemetery",
    "placementsDungeon",
    "placementsFarm",
    "placementsAstral",
)
PATH_FIELD_PREFIXES = (
    "pathForest",
    "pathSnow",
    "pathDesert",
    "pathCemetery",
    "pathDungeon",
    "pathFarm",
    "pathAstral",
)
# Field names that mean "one more map" when the game carries one this extractor has no entry for:
# a placement list, an enemy lane list (`path<Map>` or `path<Map><n>`) and a numbered map icon.
# The game also keeps `listMapIcons` with 13 entries (not one per map), so it says nothing about the count.
PLACEMENT_LIST_FIELD = re.compile(r"^placements[A-Z]")
LANE_LIST_FIELD = re.compile(r"^(path[A-Z][A-Za-z]*?)\d*$")
MAP_ICON_FIELD = re.compile(r"^mapIcon(\d+)$")
MAP_NAME_KEY_PREFIX = "GlobalMethods_mapName_"
PLACEMENTS_PER_MAP = 10
MIN_PATH_POINTS = 2

# The fitted transform must put every placement near its marker: the mean and the largest distance
# (picture pixels) above which a map is refused.
MAX_MEAN_ERROR_PX = 6.0
MAX_ERROR_PX = 12.0

# Output name of each icon -> exact name of its texture. The first five are the stat icons the team
# builder shows (its energy icon is the white `_energy2` silhouette). The rest are the currency icons
# of pipeline/upgrade-model.json (`currencies[*].icon`), each the texture of the sprite the game puts
# next to that currency's prices: the "cost icon" on the upgrade buttons of its tree, which is also
# the sprite registry's iconColor* sprite for it. Gold's price icon is its stat icon.
ICON_TEXTURES = {
    "damage": "_damage",
    "gold": "_gold",
    "energy": "_energy2",
    "exp": "exp",
    "synergy": "_synergy",
    # Research cells; iconColorEnergy. Of the two textures of that name, the 256 x 256 one: the
    # sprite of every research cost icon is cut from it, and the larger one is the one picked.
    "energyPrice": "_energy",
    "gems": "_gem",  # gems cells; iconColorGem
    "prestige": "_prestigePower",  # prestige cells; iconColorResPrestigePower
    "tech": "_techPts",  # tech panel cost icon when the cell is not supreme; iconColorTech
    "techSupreme": "_techScroll_supreme",  # same cost icon for a supreme cell; iconColorTechSupreme
    "tournament": "_tournPts",  # tournament cells; iconColorTrophy
    "tickets": "_ticket",  # weekly cells; iconColorResTicket
    "tokenBlue": "token_blue",  # ultimus cells of token colour 0; iconColorTokenBlue
    "tokenRed": "token_red",  # token colour 1; iconColorTokenRed
    "tokenGreen": "token_green",  # token colour 2; iconColorTokenGreen
    "tokenSupreme": "_tokenSupreme",  # token colour 3; iconColorTokenSupreme
    "mastery": "_mastery",  # mastery cells; iconColorMasteryPoint
}

WEBP_QUALITY = 85
# Positions are float32 in the asset; four decimals keep every authored value exact.
COORDINATE_DECIMALS = 4

PATH_POINT_NAME = re.compile(r"^path point \((\d+)\)$")
# A marker on the lane that is not a point of the route itself.
CONFUSED_AREA_NAME = "path point (confused area)"

Point = tuple[float, float]
T = TypeVar("T")


@dataclass(frozen=True)
class GameIndex:
    assembly_sha256: str
    role_classes: dict[str, str]
    hero_ids: dict[int, str]


class ImageJob(NamedTuple):
    relative_path: str
    image: Image.Image


# --- index.json -------------------------------------------------------------------------------


def load_index(index_path: Path) -> GameIndex:
    document = unity_snapshot.read_index(index_path)
    role_classes = unity_snapshot.role_classes(document.roles, REQUIRED_ROLES)
    return GameIndex(document.assembly_sha256, role_classes, hero_id_table(document.enums.get(HERO_ID_ENUM)))


def hero_id_table(enum: Any) -> dict[int, str]:
    """Hero id enum value -> member name."""
    members = enum.get("members") if isinstance(enum, dict) else None
    if not isinstance(members, list) or not members:
        raise ExtractionError(f"index enum '{HERO_ID_ENUM}' is missing or has no members")

    names: dict[int, str] = {}
    for member in members:
        if not isinstance(member, dict) or "name" not in member or "value" not in member:
            raise ExtractionError(f"index enum '{HERO_ID_ENUM}' has a malformed member: {member}")
        value, name = member["value"], member["name"]
        if value in names:
            raise ExtractionError(
                f"index enum '{HERO_ID_ENUM}' has two members with value {value}: "
                f"'{names[value]}' and '{name}'"
            )
        names[value] = name
    return names


# --- asset ------------------------------------------------------------------------------------


def load_asset(data_path: Path, managed_path: Path) -> LoadedAsset:
    return unity_snapshot.load_asset(data_path, managed_path, frozenset(ICON_TEXTURES.values()))


def read_instances(asset: LoadedAsset, role: str, class_name: str) -> list[Instance]:
    return unity_snapshot.read_instances(asset, role, class_name)


# --- scene transforms -------------------------------------------------------------------------


class Scene:
    """The transform hierarchy of one serialized file; each transform is read once."""

    def __init__(self, asset: LoadedAsset, file: SerializedFile) -> None:
        self.asset = asset
        self.file = file
        self._transforms: dict[int, Any] = {}
        self._names: dict[int, str] = {}

    def _transform(self, transform_id: int) -> Any:
        if transform_id not in self._transforms:
            obj = self.file.objects.get(transform_id)
            if obj is None or obj.type.name != "Transform":
                raise ExtractionError(f"{self.file.name}: object {transform_id} is not a Transform")
            self._transforms[transform_id] = obj.read()
        return self._transforms[transform_id]

    def _local(self, pointer: Any, expected_type: str, context: str, owner: SerializedFile) -> ObjectReader:
        obj = resolve(self.asset, owner, pointer, expected_type, context)
        if obj.assets_file is not self.file:
            raise ExtractionError(f"{context}: pointer does not stay inside {self.file.name}")
        return obj

    def transform_of_game_object(self, pointer: Any, context: str) -> int:
        """Path id of the Transform component of the GameObject a pointer points to."""
        game_object = self._local(pointer, "GameObject", context, self.file).read()
        transforms = [
            component.component.m_PathID
            for component in game_object.m_Component
            if self.file.objects[component.component.m_PathID].type.name == "Transform"
        ]
        if len(transforms) != 1:
            raise ExtractionError(f"{context}: expected one Transform, found {len(transforms)}")
        return transforms[0]

    def transform_of_pointer(self, pointer: Any, owner: SerializedFile, context: str) -> int:
        """Path id of the Transform a pointer field of `owner` points to."""
        return self._local(pointer, "Transform", context, owner).path_id

    def name_of(self, transform_id: int) -> str:
        if transform_id not in self._names:
            pointer = self._transform(transform_id).m_GameObject
            game_object = self.file.objects[pointer.m_PathID].read()
            self._names[transform_id] = game_object.m_Name
        return self._names[transform_id]

    def ancestry(self, transform_id: int) -> list[int]:
        """The transform, its parent, ... up to the scene root."""
        ids = [transform_id]
        while True:
            father = self._transform(ids[-1]).m_Father
            if not father.m_PathID:
                return ids
            if father.m_FileID != 0 or father.m_PathID in ids:
                raise ExtractionError(f"{self.file.name}: transform {ids[-1]} has an invalid parent")
            ids.append(father.m_PathID)

    def node(self, transform_id: int) -> NodeTransform:
        transform = self._transform(transform_id)
        position, rotation, scale = (
            transform.m_LocalPosition,
            transform.m_LocalRotation,
            transform.m_LocalScale,
        )
        return NodeTransform(
            (position.x, position.y, position.z),
            (rotation.x, rotation.y, rotation.z, rotation.w),
            (scale.x, scale.y, scale.z),
        )

    def world_point(self, ancestry: Sequence[int], context: str) -> dict[str, float]:
        """{x, y, z} scene position of the first transform of an ancestry."""
        x, y, z = world_position([self.node(transform_id) for transform_id in ancestry])
        if not all(math.isfinite(value) for value in (x, y, z)):
            raise ExtractionError(f"{context}: position is not finite")
        # "+ 0.0" turns a negative zero into a plain zero.
        return {
            "x": round(x, COORDINATE_DECIMALS) + 0.0,
            "y": round(y, COORDINATE_DECIMALS) + 0.0,
            "z": round(z, COORDINATE_DECIMALS) + 0.0,
        }


# --- placements and enemy paths ---------------------------------------------------------------


class MapRoot(NamedTuple):
    """The scene object a map hangs under and the placements found below it."""

    transform_id: int
    placements: list[dict[str, Any]]


def read_placements(asset: LoadedAsset, scene: Scene, manager: Instance, field: str, context: str) -> MapRoot:
    """Placements of one map, sorted by number, and the map object that holds them.

    The map object is the parent of the placements' parent (`tower placements`); all of a map's
    placements must share it.
    """
    pointers = required_list(manager.data, field, context)
    if len(pointers) != PLACEMENTS_PER_MAP:
        raise ExtractionError(f"{context}: {field} has {len(pointers)} entries, not {PLACEMENTS_PER_MAP}")

    roots: set[int] = set()
    placements: list[dict[str, Any]] = []
    for position, pointer in enumerate(pointers):
        label = f"{context} {field}[{position}]"
        behaviour = resolve(asset, manager.owner, pointer, "MonoBehaviour", label)
        data = behaviour.read_typetree()
        number = required_field(data, "placementNum", label)
        transform_id = scene.transform_of_game_object(required_field(data, "m_GameObject", label), label)
        ancestry = scene.ancestry(transform_id)
        if len(ancestry) < 3:
            raise ExtractionError(f"{label}: placement is not nested two levels below a map object")
        roots.add(ancestry[2])
        placements.append({"num": number, "world": scene.world_point(ancestry, label)})

    numbers = sorted(placement["num"] for placement in placements)
    if numbers != list(range(PLACEMENTS_PER_MAP)):
        raise ExtractionError(f"{context} {field}: placement numbers are {numbers}, not 0..9")
    if len(roots) != 1:
        raise ExtractionError(f"{context} {field}: placements hang under {len(roots)} map objects")
    return MapRoot(roots.pop(), sorted(placements, key=lambda placement: placement["num"]))


def path_point_number(name: str) -> int | None:
    """Number of a `path point (n)` object; None for the confused-area marker, error otherwise."""
    match = PATH_POINT_NAME.match(name)
    if match:
        return int(match.group(1))
    if name == CONFUSED_AREA_NAME:
        return None
    raise ExtractionError(f"path list entry '{name}' is neither a numbered path point nor the marker")


def lane_fields(field_names: Iterable[str], prefix: str) -> list[str]:
    """Fields holding the lanes of one map: `<prefix>` or `<prefix><n>`, ordered by n."""
    pattern = re.compile(rf"^{re.escape(prefix)}(\d*)$")
    lanes = [(int(match.group(1) or 0), name) for name in field_names if (match := pattern.match(name))]
    if not lanes:
        raise ExtractionError(f"enemy manager has no field '{prefix}' or '{prefix}<n>'")
    return [name for _, name in sorted(lanes)]


def read_lane(
    asset: LoadedAsset, scene: Scene, manager: Instance, field: str, root_id: int, context: str
) -> list[dict[str, Any]]:
    """The numbered points of one lane in list order, as scene positions."""
    points: list[dict[str, Any]] = []
    numbers: list[int] = []
    for position, pointer in enumerate(required_list(manager.data, field, context)):
        label = f"{context} {field}[{position}]"
        transform_id = scene.transform_of_pointer(pointer, manager.owner, label)
        number = path_point_number(scene.name_of(transform_id))
        if number is None:
            continue
        ancestry = scene.ancestry(transform_id)
        if root_id not in ancestry:
            raise ExtractionError(f"{label}: path point is not under the map object of its placements")
        numbers.append(number)
        points.append({"world": scene.world_point(ancestry, label)})

    if len(set(numbers)) != len(numbers):
        raise ExtractionError(f"{context} {field}: path point numbers repeat: {numbers}")
    if len(points) < MIN_PATH_POINTS:
        raise ExtractionError(f"{context} {field}: only {len(points)} numbered path points")
    return points


# --- pictures ---------------------------------------------------------------------------------


def choose_texture(name: str, candidates: Sequence[tuple[int, int, T]]) -> T:
    """The texture of an exact name; of several, the one with the largest area (areas must differ)."""
    if not candidates:
        raise ExtractionError(f"no texture named '{name}'")
    ranked = sorted(candidates, key=lambda candidate: candidate[0] * candidate[1], reverse=True)
    if len(ranked) > 1 and ranked[0][0] * ranked[0][1] == ranked[1][0] * ranked[1][1]:
        raise ExtractionError(f"textures named '{name}' are ambiguous: the largest two have equal size")
    return ranked[0][2]


def sprite_image(asset: LoadedAsset, owner: SerializedFile, pointer: Any, context: str) -> Image.Image:
    image = resolve(asset, owner, pointer, "Sprite", context).read().image
    if image.width < 1 or image.height < 1:
        raise ExtractionError(f"{context}: sprite has no pixels")
    return image


def texture_image(asset: LoadedAsset, name: str) -> Image.Image:
    candidates = []
    for obj in asset.textures.get(name, []):
        texture = obj.read()
        candidates.append((texture.m_Width, texture.m_Height, texture))
    return choose_texture(name, candidates).image


def hero_entries(
    asset: LoadedAsset, heroes: list[Instance], hero_ids: dict[int, str]
) -> tuple[dict[str, dict[str, Any]], list[ImageJob]]:
    """Head and full pictures and the range of every hero id, keyed by hero id name in enum order."""
    entries: dict[str, dict[str, Any]] = {}
    jobs: list[ImageJob] = []
    for hero in heroes:
        hero_id = hero_id_name(hero_ids, required_field(hero.data, "heroId", "hero"))
        if hero_id in entries:
            raise ExtractionError(f"more than one hero instance for heroId '{hero_id}'")
        label = f"hero '{hero_id}'"
        entry: dict[str, Any] = {}
        for kind, field in (("head", "heroIconHead"), ("full", "heroIconFull")):
            relative = f"heroes/{hero_id}-{kind}.webp"
            pointer = required_field(hero.data, field, label)
            image = sprite_image(asset, hero.owner, pointer, f"{label} {field}")
            jobs.append(ImageJob(relative, image))
            entry[kind] = relative
        entry["rangeWorld"] = hero_range_world(hero.data, label)
        entries[hero_id] = entry

    missing = sorted(set(hero_ids.values()) - set(entries))
    if missing:
        raise ExtractionError(f"no hero instance for heroId {missing}")
    return {name: entries[name] for _, name in sorted(hero_ids.items())}, jobs


def hero_range_world(data: dict[str, Any], context: str) -> float:
    try:
        return hero_range.range_world(data, context)
    except hero_range.RangeInputError as error:
        raise ExtractionError(str(error)) from error


def hero_id_name(hero_ids: dict[int, str], value: int) -> str:
    if value not in hero_ids:
        raise ExtractionError(f"hero: heroId {value} is not a member of enum '{HERO_ID_ENUM}'")
    return hero_ids[value]


def icon_images(asset: LoadedAsset) -> list[ImageJob]:
    return [
        ImageJob(f"icons/{output}.webp", texture_image(asset, texture_name))
        for output, texture_name in ICON_TEXTURES.items()
    ]


# --- maps -------------------------------------------------------------------------------------


def english_map_names(snapshot: Path) -> list[str]:
    keys = [f"{MAP_NAME_KEY_PREFIX}{key}" for key in MAP_KEYS]
    try:
        return map_names.map_names(snapshot, keys)
    except map_names.LocalizationError as error:
        raise ExtractionError(str(error)) from error


class MapSources(NamedTuple):
    """The single instances every map is read from."""

    manager: Instance
    enemies: Instance
    icons: Instance


def unknown_placement_lists(manager_data: dict[str, Any]) -> list[str]:
    return sorted(
        name
        for name, value in manager_data.items()
        if PLACEMENT_LIST_FIELD.match(name) and isinstance(value, list) and name not in PLACEMENT_FIELDS
    )


def unknown_lane_lists(enemy_data: dict[str, Any]) -> list[str]:
    known = set(PATH_FIELD_PREFIXES)
    return sorted(
        name
        for name, value in enemy_data.items()
        if isinstance(value, list) and (match := LANE_LIST_FIELD.match(name)) and match.group(1) not in known
    )


def unknown_map_icons(icon_data: dict[str, Any]) -> list[str]:
    return sorted(
        (name for name in icon_data if (match := MAP_ICON_FIELD.match(name)) and int(match.group(1)) >= len(MAP_KEYS)),
        key=lambda name: int(name.removeprefix("mapIcon")),
    )


def require_known_maps(manager_data: dict[str, Any], enemy_data: dict[str, Any], icon_data: dict[str, Any]) -> None:
    """Stops when the game carries a map that MAP_KEYS and its sibling tables have no entry for.

    Without this a new map would be left out of the output without a word.
    """
    findings = (
        ("hero manager placement lists", unknown_placement_lists(manager_data)),
        ("enemy manager lane lists", unknown_lane_lists(enemy_data)),
        ("map icon fields", unknown_map_icons(icon_data)),
    )
    found = [f"{label} {', '.join(names)}" for label, names in findings if names]
    if found:
        raise ExtractionError(
            f"the game has more maps than the {len(MAP_KEYS)} this extractor knows ({'; '.join(found)}): "
            "add the new map to MAP_KEYS, PLACEMENT_FIELDS and PATH_FIELD_PREFIXES"
        )


def require_calibration(map_key: str, markers: Sequence[Point], world: Sequence[Point]) -> Calibration:
    """The transform of one map onto its markers, or an error naming the map if they disagree.

    `markers` are the marker centres found in the picture, `world` the (x, z) of its placements.
    """
    if len(markers) != PLACEMENTS_PER_MAP:
        raise ExtractionError(
            f"map '{map_key}': found {len(markers)} yellow markers in the picture, "
            f"expected {PLACEMENTS_PER_MAP}"
        )
    try:
        calibration = map_calibration.fit_world_to_pixel(world, markers)
        map_calibration.height_scale(calibration)
    except ValueError as error:
        raise ExtractionError(f"map '{map_key}': cannot calibrate: {error}") from error

    problems = []
    if calibration.meanError > MAX_MEAN_ERROR_PX:
        problems.append(f"mean error {calibration.meanError:.2f} px is over {MAX_MEAN_ERROR_PX} px")
    if calibration.maxError > MAX_ERROR_PX:
        problems.append(f"max error {calibration.maxError:.2f} px is over {MAX_ERROR_PX} px")
    if problems:
        raise ExtractionError(f"map '{map_key}': placements miss their markers: {'; '.join(problems)}")
    return calibration


def build_map(
    asset: LoadedAsset, scene: Scene, sources: MapSources, index: int, name: str
) -> tuple[dict[str, Any], ImageJob]:
    key = MAP_KEYS[index]
    context = f"map {index} ({key})"
    root = read_placements(asset, scene, sources.manager, PLACEMENT_FIELDS[index], context)

    icon_field = f"mapIcon{index}"
    icon_pointer = required_field(sources.icons.data, icon_field, context)
    image = sprite_image(asset, sources.icons.owner, icon_pointer, f"{context} {icon_field}")
    markers = map_calibration.detect_markers(image)
    world = [(placement["world"]["x"], placement["world"]["z"]) for placement in root.placements]
    calibration = require_calibration(key, markers, world)
    height = map_calibration.reference_height([placement["world"] for placement in root.placements])

    lanes = [
        map_calibration.with_picture_positions(
            read_lane(asset, scene, sources.enemies, field, root.transform_id, context), calibration, height
        )
        for field in lane_fields(sources.enemies.data, PATH_FIELD_PREFIXES[index])
    ]
    relative = f"maps/{index}.webp"
    entry = {
        "index": index,
        "key": key,
        "nameEn": name,
        "image": relative,
        "size": {"w": image.width, "h": image.height},
        "placements": map_calibration.with_picture_positions(root.placements, calibration, height),
        "path": lanes[0],
        "paths": lanes,
        "markers": [{"x": x, "y": y} for x, y in markers],
        "calibration": map_calibration.calibration_record(calibration, height),
    }
    return entry, ImageJob(relative, image)


def build_maps(
    asset: LoadedAsset,
    scene: Scene,
    roles: dict[str, list[Instance]],
    names: list[str],
) -> tuple[list[dict[str, Any]], list[ImageJob]]:
    sources = MapSources(
        single_instance(roles["heroManager"], "heroManager"),
        single_instance(roles["enemyManager"], "enemyManager"),
        single_instance(roles["mapIconList"], "mapIconList"),
    )
    require_known_maps(sources.manager.data, sources.enemies.data, sources.icons.data)
    built = [build_map(asset, scene, sources, index, names[index]) for index in range(len(MAP_KEYS))]
    return [entry for entry, _ in built], [job for _, job in built]


# --- main -------------------------------------------------------------------------------------


def extract(snapshot: Path, index: GameIndex) -> tuple[dict[str, Any], list[ImageJob]]:
    data_path, managed_path, assembly_path = unity_snapshot.snapshot_paths(snapshot)
    unity_snapshot.verify_index_matches_assembly(index.assembly_sha256, assembly_path)

    asset = load_asset(data_path, managed_path)
    roles = {role: read_instances(asset, role, class_name) for role, class_name in index.role_classes.items()}
    manager = single_instance(roles["heroManager"], "heroManager")
    scene = Scene(asset, manager.owner)

    maps, map_jobs = build_maps(asset, scene, roles, english_map_names(snapshot))
    heroes, hero_jobs = hero_entries(asset, roles["hero"], index.hero_ids)
    return {"maps": maps, "heroes": heroes}, [*map_jobs, *hero_jobs, *icon_images(asset)]


def write_images(assets_out: Path, jobs: Iterable[ImageJob]) -> None:
    for job in jobs:
        target = assets_out / job.relative_path
        target.parent.mkdir(parents=True, exist_ok=True)
        job.image.save(target, "WEBP", quality=WEBP_QUALITY)


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf8", newline="\n") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Extract Idle Hero TD maps and pictures.")
    parser.add_argument("--snapshot", type=Path, required=True, help="snapshot folder")
    parser.add_argument("--index", type=Path, required=True, help="index.json from GameIl index")
    parser.add_argument("--assets-out", type=Path, required=True, help="folder for the WebP pictures")
    parser.add_argument("--out", type=Path, required=True, help="raw maps JSON to write")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    try:
        payload, jobs = extract(args.snapshot, load_index(args.index))
    except ExtractionError as error:
        raise SystemExit(f"error: {error}") from error

    write_images(args.assets_out, jobs)
    write_json(args.out, payload)
    print(f"Wrote: {args.out}")
    print(f"Pictures: {len(jobs)} in {args.assets_out}")
    print(f"Maps: {len(payload['maps'])}")
    print(f"Heroes: {len(payload['heroes'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
