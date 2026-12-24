"""English map names from the localization tables of a snapshot.

A name is found through the shared key table: the key entry gives the table the key lives in and
its entry id, and the English string table that belongs to that shared table gives the text.
"""

from collections.abc import Sequence
from pathlib import Path
from typing import Any

import UnityPy

LOCALIZATION_RELATIVE_PATH = Path("IdleHeroTD_Data") / "StreamingAssets" / "aa" / "StandaloneWindows64"
SHARED_TABLE_BUNDLE = "localization-assets-shared_assets_all.bundle"
ENGLISH_TABLE_BUNDLE = "localization-string-tables-english(en)_assets_all.bundle"
ENGLISH_LOCALE = "en"

# (path id, serialized data) of one localization table.
Table = tuple[int, dict[str, Any]]


class LocalizationError(Exception):
    """A bundle, a key or a text is missing or ambiguous."""


def table_behaviours(bundle: Path, entries_field: str) -> list[Table]:
    """The localization tables in a bundle that have `entries_field`."""
    if not bundle.exists():
        raise LocalizationError(f"snapshot has no localization bundle {bundle.name}")
    env = UnityPy.load(str(bundle))
    tables = []
    for obj in env.objects:
        if obj.type.name != "MonoBehaviour":
            continue
        data = obj.read_typetree()
        if isinstance(data.get(entries_field), list):
            tables.append((obj.path_id, data))
    return tables


def map_names(snapshot: Path, keys: Sequence[str]) -> list[str]:
    """English text of each localization key, in the order of `keys`."""
    directory = snapshot / LOCALIZATION_RELATIVE_PATH
    shared = table_behaviours(directory / SHARED_TABLE_BUNDLE, "m_Entries")
    english = [
        (path_id, data)
        for path_id, data in table_behaviours(directory / ENGLISH_TABLE_BUNDLE, "m_TableData")
        if data.get("m_LocaleId", {}).get("m_Code") == ENGLISH_LOCALE
    ]
    return [map_name(key, shared, english) for key in keys]


def map_name(key: str, shared: list[Table], english: list[Table]) -> str:
    owners = [
        (path_id, entry["m_Id"])
        for path_id, table in shared
        for entry in table["m_Entries"]
        if entry.get("m_Key") == key
    ]
    if len(owners) != 1:
        raise LocalizationError(f"localization key '{key}' is in {len(owners)} shared tables, not 1")
    shared_id, entry_id = owners[0]

    tables = [table for _, table in english if table.get("m_SharedData", {}).get("m_PathID") == shared_id]
    if len(tables) != 1:
        raise LocalizationError(f"localization key '{key}': {len(tables)} English tables, not 1")
    texts = [entry.get("m_Localized") for entry in tables[0]["m_TableData"] if entry.get("m_Id") == entry_id]
    if len(texts) != 1 or not isinstance(texts[0], str) or not texts[0]:
        raise LocalizationError(f"localization key '{key}' has no English text")
    return texts[0]
