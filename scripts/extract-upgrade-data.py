"""Reads every cell of the upgrade tree panels from a snapshot.

Usage:
    python -I -B scripts/extract-upgrade-data.py
        --snapshot <snapshotDir> --index <index.json> --out <raw-upgrades.json>

Inputs are the integrity-checked snapshot folder (forensics/snapshots/<build>/) and the index.json
written by `GameIl index` for the snapshot's Assembly-CSharp.dll. Nothing is read from the live game
folder. The cell classes are the index roles in CELL_ROLES (the tech role holds both the tech and the
supreme tech cells); every MonoBehaviour of each class is one cell. A field's kind comes from the type
tree of its class, not from its name:

- the `upgrade` pointer reaches the upgrade type object; its GameObject name is written;
- a pointer to the cell's own class (a tech cell's prerequisite cells) is written as {"ref": <id>},
  or null when it is not set, and must reach a cell that was read;
- any other pointer (pictures, texts, buttons, covers) is a UI reference and is left out;
- every other field must hold a number, a flag or a text and is written as stored. Flags are one
  byte in the asset, so they read as 0 or 1.

A class a role's Without fields kept out (index.json excludedSiblings) that holds no role itself must lie
dormant: every instance in the scene below an inactive GameObject of its own branch, one that is no
ancestor of the role's own cells. A panel the game keeps closed until a button opens it (the upgrades
panel over both research panels) does not count, so a game that switched to the sibling's panel stops
the run instead of reading cells nobody sees.

Output (--out): {roles: {<role>: [{id, cell, upgrade, fields}]}}, roles in CELL_ROLES order and cells
in asset order. `id` is "<serialized file>#<path id>", only used by the references in this file;
`cell` is the name of the cell's GameObject. Anything missing or of an unexpected kind stops the run
with an error, and nothing is written.
"""

import argparse
import importlib.util
import json
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any, NamedTuple

from UnityPy.files import SerializedFile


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
ExtractionError = unity_snapshot.ExtractionError
Instance = unity_snapshot.Instance
LoadedAsset = unity_snapshot.LoadedAsset
ObjectKey = unity_snapshot.ObjectKey

CELL_ROLES = (
    "researchCell",
    "prestigeCell",
    "techCell",
    "tournamentCell",
    "weeklyCell",
    "ultimusCell",
    "gemsCell",
    "masteryCell",
)
UPGRADE_FIELD = "upgrade"
# Fields every MonoBehaviour has; they are not cell data.
BASE_FIELDS = frozenset(
    {"m_GameObject", "m_Enabled", "m_Script", "m_Name", "m_EditorHideFlags", "m_EditorClassIdentifier"}
)
POINTER_TYPE_PREFIX = "PPtr<"
SCALAR_TYPES = (bool, int, float, str)
TRANSFORM_TYPES = ("Transform", "RectTransform")
# More parents than any panel of the game has: a longer chain is a cycle in the asset.
MAX_DEPTH = 64

PointerId = Callable[[Any], str | None]


def object_id(key: ObjectKey | None) -> str | None:
    return None if key is None else f"{key[0]}#{key[1]}"


# --- one cell ---------------------------------------------------------------------------------


def cell_fields(
    data: dict[str, Any],
    field_types: dict[str, str],
    own_class: str,
    pointer_id: PointerId,
    cell_ids: set[str],
    context: str,
) -> dict[str, Any]:
    """The fields of one cell: numbers, flags and texts as stored, references to cells of its own class."""
    own_pointer = f"{POINTER_TYPE_PREFIX}${own_class}>"
    fields: dict[str, Any] = {}
    for name, value in data.items():
        if name in BASE_FIELDS or name == UPGRADE_FIELD:
            continue
        type_name = field_types.get(name)
        if type_name is None:
            raise ExtractionError(f"{context}: field '{name}' is not in the type tree of {own_class}")
        if type_name == own_pointer:
            fields[name] = cell_reference(pointer_id(value), cell_ids, name, context)
        elif type_name.startswith(POINTER_TYPE_PREFIX):
            continue
        elif isinstance(value, SCALAR_TYPES):
            fields[name] = value
        else:
            raise ExtractionError(
                f"{context}: field '{name}' ({type_name}) holds a {type(value).__name__}, not a number, flag or text"
            )
    return fields


def cell_reference(target: str | None, cell_ids: set[str], field: str, context: str) -> dict[str, str] | None:
    if target is None:
        return None
    if target not in cell_ids:
        raise ExtractionError(f"{context}: field '{field}' points to {target}, which is no cell of this class")
    return {"ref": target}


# --- asset reads ------------------------------------------------------------------------------


def field_types(asset: LoadedAsset, class_name: str) -> dict[str, str]:
    """Serialized field name -> type name, from the type tree generated for the class."""
    root = asset.env.typetree_generator.get_nodes_up(unity_snapshot.GAME_ASSEMBLY, class_name)
    return {node.m_Name: node.m_Type for node in root.m_Children}


def game_object_name(asset: LoadedAsset, owner: SerializedFile, pointer: Any, context: str) -> str:
    name = unity_snapshot.resolve(asset, owner, pointer, "GameObject", context).read().m_Name
    if not isinstance(name, str) or not name:
        raise ExtractionError(f"{context}: GameObject has no name")
    return name


def upgrade_name(asset: LoadedAsset, cell: Instance, context: str) -> str:
    """Name of the GameObject that holds the upgrade type object the cell points to."""
    pointer = unity_snapshot.required_field(cell.data, UPGRADE_FIELD, context)
    target = unity_snapshot.resolve(asset, cell.owner, pointer, "MonoBehaviour", f"{context} {UPGRADE_FIELD}")
    holder = target.parse_monobehaviour_head().m_GameObject
    reference = {"m_FileID": holder.m_FileID, "m_PathID": holder.m_PathID}
    return game_object_name(asset, target.assets_file, reference, f"{context} {UPGRADE_FIELD}")


class RoleClass(NamedTuple):
    """What every cell of one role is read with."""

    role: str
    own_class: str
    field_types: dict[str, str]
    cell_ids: set[str]


def read_cell(asset: LoadedAsset, cell: Instance, role_class: RoleClass) -> dict[str, Any]:
    cell_id = object_id(cell.key)
    holder = unity_snapshot.required_field(cell.data, "m_GameObject", f"role '{role_class.role}' cell {cell_id}")
    name = game_object_name(asset, cell.owner, holder, f"role '{role_class.role}' cell {cell_id}")
    context = f"role '{role_class.role}' cell \"{name}\" ({cell_id})"

    def pointer_id(pointer: Any) -> str | None:
        return object_id(unity_snapshot.pointer_key(cell.owner, pointer, context))

    fields = cell_fields(
        cell.data, role_class.field_types, role_class.own_class, pointer_id, role_class.cell_ids, context
    )
    return {"id": cell_id, "cell": name, "upgrade": upgrade_name(asset, cell, context), "fields": fields}


def read_role(asset: LoadedAsset, role: str, class_name: str) -> list[dict[str, Any]]:
    instances = sorted(unity_snapshot.read_instances(asset, role, class_name), key=lambda cell: cell.key)
    role_class = RoleClass(
        role,
        class_name.rsplit(".", 1)[-1],
        field_types(asset, class_name),
        {object_id(cell.key) for cell in instances},
    )
    return [read_cell(asset, cell, role_class) for cell in instances]


# --- dormant siblings -------------------------------------------------------------------------


def dormant_node(chain: list[tuple[Any, bool]], role_nodes: set[Any]) -> Any | None:
    """The first inactive GameObject of an instance's chain (itself, then each parent up to the root)
    that is no GameObject of the role's own cells' chains; None when there is none."""
    for node, active in chain:
        if not active and node not in role_nodes:
            return node
    return None


def as_pointer(pointer: Any) -> dict[str, int]:
    return {"m_FileID": pointer.m_FileID, "m_PathID": pointer.m_PathID}


def object_at(asset: LoadedAsset, key: ObjectKey | None, types: tuple[str, ...], context: str) -> Any:
    target_file = asset.files.get(key[0]) if key else None
    target = target_file.objects.get(key[1]) if target_file else None
    if target is None or target.type.name not in types:
        raise ExtractionError(f"{context}: {object_id(key)} is not a {'/'.join(types)}")
    return target


def transform_key(asset: LoadedAsset, game_object: Any, owner: SerializedFile, context: str) -> ObjectKey:
    """The one Transform (or RectTransform) component of a GameObject."""
    keys = [unity_snapshot.pointer_key(owner, as_pointer(item.component), context) for item in game_object.m_Component]
    found = [
        key
        for key in keys
        if key is not None and key[0] in asset.files and asset.files[key[0]].objects.get(key[1]) is not None
        and asset.files[key[0]].objects[key[1]].type.name in TRANSFORM_TYPES
    ]
    if len(found) != 1:
        raise ExtractionError(f"{context}: GameObject {game_object.m_Name} has {len(found)} transforms")
    return found[0]


def game_object_chain(asset: LoadedAsset, behaviour: Any, context: str) -> list[tuple[ObjectKey, bool, str]]:
    """The GameObject of a MonoBehaviour and each parent's up to the scene root: key, active flag, name."""
    head = behaviour.parse_monobehaviour_head()
    key = unity_snapshot.pointer_key(behaviour.assets_file, as_pointer(head.m_GameObject), context)
    chain: list[tuple[ObjectKey, bool, str]] = []
    while key is not None:
        if len(chain) >= MAX_DEPTH or any(key == seen for seen, _, _ in chain):
            raise ExtractionError(f"{context}: the GameObject parents form a cycle")
        reader = object_at(asset, key, ("GameObject",), context)
        game_object = reader.read()
        chain.append((key, bool(game_object.m_IsActive), str(game_object.m_Name)))
        own = transform_key(asset, game_object, reader.assets_file, context)
        transform = object_at(asset, own, TRANSFORM_TYPES, context)
        father = unity_snapshot.pointer_key(transform.assets_file, as_pointer(transform.read().m_Father), context)
        if father is None:
            break
        parent = object_at(asset, father, TRANSFORM_TYPES, context)
        key = unity_snapshot.pointer_key(parent.assets_file, as_pointer(parent.read().m_GameObject), context)
    return chain


def class_behaviours(asset: LoadedAsset, class_name: str) -> list[Any]:
    keys = [key for key, name in asset.script_classes.items() if name == class_name]
    return [obj for key in keys for obj in asset.behaviours.get(key, [])]


def check_dormant_siblings(asset: LoadedAsset, document: Any, classes: dict[str, str]) -> None:
    """Stops the run when a class a cell role's Without fields kept out, and that holds no role, has an
    instance that is not dormant (see the module docstring)."""
    if document.excluded_siblings is None:
        raise ExtractionError(
            "index has no 'excludedSiblings': it was written by an older GameIl; run GameIl index again"
        )
    role_classes = {name for name in document.roles.values() if isinstance(name, str)}
    for role in CELL_ROLES:
        siblings = [name for name in document.excluded_siblings.get(role, []) if name not in role_classes]
        if not siblings:
            continue
        role_nodes = {
            node
            for cell in class_behaviours(asset, classes[role])
            for node, _, _ in game_object_chain(asset, cell, f"role '{role}' cell")
        }
        for sibling in siblings:
            context = f"role '{role}' sibling '{sibling}'"
            for behaviour in class_behaviours(asset, sibling):
                chain = game_object_chain(asset, behaviour, context)
                if dormant_node([(node, active) for node, active, _ in chain], role_nodes) is None:
                    where = " < ".join(name for _, _, name in chain)
                    raise ExtractionError(
                        f"role '{role}': class '{sibling}', which a Without field keeps out of the role, is not "
                        f"dormant: its instance at {where} lies below no inactive GameObject of its own branch; "
                        f"the game may use it in place of '{classes[role]}'"
                    )


# --- main -------------------------------------------------------------------------------------


def extract(snapshot: Path, index_path: Path) -> dict[str, Any]:
    document = unity_snapshot.read_index(index_path)
    classes = unity_snapshot.role_classes(document.roles, CELL_ROLES)
    data_path, managed_path, assembly_path = unity_snapshot.snapshot_paths(snapshot)
    unity_snapshot.verify_index_matches_assembly(document.assembly_sha256, assembly_path)

    asset = unity_snapshot.load_asset(data_path, managed_path)
    check_dormant_siblings(asset, document, classes)
    return {"roles": {role: read_role(asset, role, classes[role]) for role in CELL_ROLES}}


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf8", newline="\n") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Extract the Idle Hero TD upgrade tree cells.")
    parser.add_argument("--snapshot", type=Path, required=True, help="snapshot folder")
    parser.add_argument("--index", type=Path, required=True, help="index.json from GameIl index")
    parser.add_argument("--out", type=Path, required=True, help="raw upgrade cells JSON to write")
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    try:
        payload = extract(args.snapshot, args.index)
    except ExtractionError as error:
        raise SystemExit(f"error: {error}") from error

    write_json(args.out, payload)
    print(f"Wrote: {args.out}")
    for role, cells in payload["roles"].items():
        print(f"{role}: {len(cells)} cells")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
