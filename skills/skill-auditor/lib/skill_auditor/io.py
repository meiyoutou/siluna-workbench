"""Structured input, bounded filesystem access and reproducible fingerprints."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any
from uuid import uuid4

import yaml
from yaml.constructor import ConstructorError


class AuditError(ValueError):
    pass


class UniqueSafeLoader(yaml.SafeLoader):
    pass


def _unique_mapping(loader: UniqueSafeLoader, node: yaml.MappingNode, deep: bool = False) -> dict:
    loader.flatten_mapping(node)
    result = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        try:
            repeated = key in result
        except TypeError as error:
            raise ConstructorError(None, None, "Unhashable YAML mapping key", key_node.start_mark) from error
        if repeated:
            raise ConstructorError(None, None, f"Duplicate YAML key: {key}", key_node.start_mark)
        result[key] = loader.construct_object(value_node, deep=deep)
    return result


UniqueSafeLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _unique_mapping)


def parse_yaml(text: str) -> Any:
    try:
        return yaml.load(text, Loader=UniqueSafeLoader)
    except yaml.YAMLError as error:
        raise AuditError(f"Invalid YAML: {error}") from error


def read_data(path: Path) -> Any:
    try:
        text = path.read_text(encoding="utf-8-sig")
        if path.suffix.lower() == ".json":
            return json.loads(text, object_pairs_hook=_unique_json)
        return parse_yaml(text)
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise AuditError(f"Cannot read {path}: {error}") from error


def _unique_json(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = {}
    for key, value in pairs:
        if key in result:
            raise AuditError(f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def canonical_hash(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")).hexdigest()


def file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def inside(root: Path, relative: str, *, must_exist: bool = False) -> Path:
    if not relative or Path(relative).is_absolute():
        raise AuditError(f"Expected a non-empty relative path: {relative}")
    candidate = (root / relative).resolve()
    if not candidate.is_relative_to(root.resolve()):
        raise AuditError(f"Path leaves the allowed directory: {relative}")
    if must_exist and not candidate.exists():
        raise AuditError(f"Path does not exist: {relative}")
    return candidate


def source_files(root: Path) -> list[Path]:
    ignored = {".git", "__pycache__", "node_modules", ".pytest_cache", ".mypy_cache", "dist", "build"}
    files = []
    for directory, directories, filenames in os.walk(root, followlinks=False):
        retained = []
        for name in sorted(directories):
            if name in ignored or name.startswith(".venv") or name.endswith(".egg-info"):
                continue
            child = Path(directory) / name
            if child.is_symlink():
                raise AuditError(f"Source tree contains a symbolic link; copy an explicit regular-file fixture instead: {child}")
            retained.append(name)
        directories[:] = retained
        for name in sorted(filenames):
            entry = Path(directory) / name
            if entry.is_symlink():
                raise AuditError(f"Source tree contains a symbolic link; copy an explicit regular-file fixture instead: {entry}")
            if entry.is_file():
                files.append(entry)
    return sorted(files)


def tree_hash(root: Path) -> str:
    return canonical_hash([(path.relative_to(root).as_posix(), file_hash(path)) for path in source_files(root)])


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    content = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    temporary = path.with_name(path.name + "." + uuid4().hex + ".tmp")
    try:
        with temporary.open("x", encoding="utf-8") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()