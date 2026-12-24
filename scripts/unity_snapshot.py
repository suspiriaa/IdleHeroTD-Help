"""Reads the game's serialized objects from a snapshot, for the extractors.

A snapshot is the integrity-checked copy of the game's data folder (forensics/snapshots/<build>/);
nothing is read from the live game folder. Classes are known by the role names of the index.json
written by `GameIl index`, which was built from the snapshot's own Assembly-CSharp.dll (checked by
its SHA-256). The objects are read with the type trees UnityPy generates from that assembly.
"""

import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any, NamedTuple

import UnityPy
from UnityPy.environment import Environment
from UnityPy.files import ObjectReader, SerializedFile
from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator

GAME_ASSEMBLY = "Assembly-CSharp"
DATA_RELATIVE_PATH = Path("IdleHeroTD_Data") / "data.unity3d"
MANAGED_RELATIVE_PATH = Path("IdleHeroTD_Data") / "Managed"
ASSEMBLY_RELATIVE_PATH = MANAGED_RELATIVE_PATH / f"{GAME_ASSEMBLY}.dll"

# (serialized file name, path id): path ids are only unique inside one serialized file.
ObjectKey = tuple[str, int]


class ExtractionError(Exception):
    """The snapshot, the index or the asset is missing something or is ambiguous."""


@dataclass(frozen=True)
class IndexDocument:
    """The parts of index.json the extractors read."""

    roles: dict[str, Any]
    enums: dict[str, Any]
    assembly_sha256: str
    # Per role with Without fields, the classes those fields kept out; None in an index of an older GameIl.
    excluded_siblings: dict[str, list[str]] | None = None


@dataclass(frozen=True)
class LoadedAsset:
    """The loaded asset with one pass over its objects."""

    env: Environment
    unity_version: str
    script_classes: dict[ObjectKey, str]
    behaviours: dict[ObjectKey, list[ObjectReader]]
    files: dict[str, SerializedFile]
    textures: dict[str, list[ObjectReader]]


class Instance(NamedTuple):
    key: ObjectKey
    owner: SerializedFile
    data: dict[str, Any]


# --- index.json -------------------------------------------------------------------------------


def read_index(index_path: Path) -> IndexDocument:
    try:
        document = json.loads(index_path.read_text(encoding="utf8"))
    except (OSError, ValueError) as error:
        raise ExtractionError(f"cannot read index {index_path.name}: {error}") from error

    roles = document.get("roles")
    enums = document.get("enums")
    if not isinstance(roles, dict) or not isinstance(enums, dict):
        raise ExtractionError("index has no 'roles' or no 'enums' section")
    sha256 = document.get("assemblySha256")
    if not isinstance(sha256, str) or not sha256:
        raise ExtractionError("index has no 'assemblySha256'")
    excluded = document.get("excludedSiblings")
    if excluded is not None and not (
        isinstance(excluded, dict)
        and all(isinstance(names, list) and all(isinstance(name, str) for name in names) for names in excluded.values())
    ):
        raise ExtractionError("index 'excludedSiblings' is not a map of role names to class name lists")
    return IndexDocument(roles, enums, sha256.lower(), excluded)


def role_classes(roles: dict[str, Any], names: tuple[str, ...]) -> dict[str, str]:
    """Role name -> class name for each of `names`; a role GameIl left null is an error."""
    classes: dict[str, str] = {}
    for role in names:
        class_name = roles.get(role)
        if not isinstance(class_name, str) or not class_name:
            raise ExtractionError(
                f"index role '{role}' is null: GameIl index found no class for it in the assembly"
            )
        classes[role] = class_name
    return classes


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


def verify_index_matches_assembly(index_sha256: str, assembly: Path) -> None:
    actual = hashlib.sha256(assembly.read_bytes()).hexdigest()
    if actual != index_sha256:
        raise ExtractionError(
            f"index was built from a different {GAME_ASSEMBLY}.dll than the snapshot's "
            f"(index {index_sha256[:12]}..., snapshot {actual[:12]}...)"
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


def typetree_version(file_versions: dict[str, str], read_files: set[str]) -> str:
    """The Unity version to generate the game classes' type trees for.

    It is the one version of the serialized files that hold game MonoBehaviours, the objects read
    through those type trees. A file nothing is read from that way (Unity's built-in resources, an
    Addressables bundle) may carry another version; two versions among the files that are read is an
    error, since one type tree generator serves them all.
    """
    if not read_files:
        raise ExtractionError("no serialized file in the asset holds a MonoBehaviour of a game class")
    versions = sorted({file_versions[name] for name in read_files})
    if len(versions) != 1:
        detail = ", ".join(f"{name} {file_versions[name]}" for name in sorted(read_files))
        raise ExtractionError(
            f"expected one Unity version in the files that hold game MonoBehaviours, found {versions} ({detail})"
        )
    return versions[0]


def game_behaviour_files(
    script_classes: dict[ObjectKey, str], behaviours: dict[ObjectKey, list[ObjectReader]]
) -> set[str]:
    """The serialized files that hold a MonoBehaviour of a game class."""
    return {obj.assets_file.name for key in script_classes for obj in behaviours.get(key, [])}


def scan_objects(env: Environment, texture_names: frozenset[str]) -> LoadedAsset:
    """One pass: Unity versions, files, game MonoScripts, MonoBehaviours by script, named textures."""
    file_versions: dict[str, str] = {}
    files: dict[str, SerializedFile] = {}
    script_classes: dict[ObjectKey, str] = {}
    behaviours: dict[ObjectKey, list[ObjectReader]] = defaultdict(list)
    textures: dict[str, list[ObjectReader]] = defaultdict(list)

    for obj in env.objects:
        files.setdefault(obj.assets_file.name, obj.assets_file)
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
        elif type_name == "Texture2D":
            name = obj.peek_name()
            if name in texture_names:
                textures[name].append(obj)

    version = typetree_version(file_versions, game_behaviour_files(script_classes, behaviours))
    return LoadedAsset(env, version, script_classes, behaviours, files, textures)


def load_asset(data_path: Path, managed_path: Path, texture_names: frozenset[str] = frozenset()) -> LoadedAsset:
    env = UnityPy.load(str(data_path))
    asset = scan_objects(env, texture_names)
    generator = TypeTreeGenerator(asset.unity_version)
    generator.load_local_dll_folder(str(managed_path))
    env.typetree_generator = generator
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


def required_list(data: dict[str, Any], field: str, context: str) -> list[Any]:
    value = required_field(data, field, context)
    if not isinstance(value, list):
        raise ExtractionError(f"{context}: field '{field}' is not a list")
    return value


def resolve(
    asset: LoadedAsset, owner: SerializedFile, pointer: Any, expected_type: str, context: str
) -> ObjectReader:
    """The object a pointer field points to, which must be of `expected_type`."""
    key = pointer_key(owner, pointer, context)
    if key is None:
        raise ExtractionError(f"{context}: pointer is null")
    target_file = asset.files.get(key[0])
    target = target_file.objects.get(key[1]) if target_file else None
    if target is None:
        raise ExtractionError(f"{context}: pointer reaches no object ({key[0]}, {key[1]})")
    if target.type.name != expected_type:
        raise ExtractionError(f"{context}: expected a {expected_type}, found {target.type.name}")
    return target
