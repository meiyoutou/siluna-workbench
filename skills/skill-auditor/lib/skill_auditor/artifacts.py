"""Artifact snapshots and explicit judge evidence availability."""

from __future__ import annotations

import os
from pathlib import Path
import shutil
import re
from typing import Any

from .io import AuditError, file_hash, inside


def artifact_files(workspace: Path) -> list[Path]:
    result = []
    for directory, directories, filenames in os.walk(workspace, followlinks=False):
        directories[:] = sorted(name for name in directories if name not in {"_skill", "__pycache__"} and not (Path(directory) / name).is_symlink())
        for name in sorted(filenames):
            path = Path(directory) / name
            if not path.is_symlink() and path.is_file():
                result.append(path)
    return sorted(result)


def capture_artifacts(workspace: Path, destination: Path) -> list[dict[str, Any]]:
    if not workspace.is_dir() or destination.resolve().is_relative_to(workspace.resolve()):
        raise AuditError("Artifact capture needs an existing workspace and a separate output directory")
    destination.mkdir(parents=True, exist_ok=False)
    manifest = []
    for source in artifact_files(workspace):
        relative = source.relative_to(workspace).as_posix()
        target = inside(destination, relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        manifest.append({"path": relative, "bytes": target.stat().st_size, "sha256": file_hash(target)})
    return manifest


def changed_artifacts(manifest: list[dict[str, Any]], directory: Path) -> list[str]:
    changed = []
    for item in manifest:
        path = inside(directory, item["path"])
        if not path.is_file() or file_hash(path) != item["sha256"]:
            changed.append(item["path"])
    return changed


def validate_artifact_manifest(manifest: Any, directory: Path, *, expected_paths: list[str] | None = None) -> None:
    if not isinstance(manifest, list) or not directory.is_dir():
        raise AuditError("Artifact evidence requires a manifest array and an existing snapshot directory")
    paths = []
    for item in manifest:
        if not isinstance(item, dict) or set(item) != {"path", "bytes", "sha256"}:
            raise AuditError("Artifact manifest entries require path, bytes and sha256")
        relative = item["path"]
        if not isinstance(relative, str) or not isinstance(item["bytes"], int) or isinstance(item["bytes"], bool) or item["bytes"] < 0 or not isinstance(item["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", item["sha256"]):
            raise AuditError("Invalid artifact path, size or SHA256")
        target = inside(directory, relative, must_exist=True)
        if not target.is_file() or target.stat().st_size != item["bytes"] or file_hash(target) != item["sha256"]:
            raise AuditError(f"Artifact snapshot differs from its manifest: {relative}")
        paths.append(relative)
    if len(paths) != len(set(paths)):
        raise AuditError("Duplicate artifact manifest paths")
    actual = []
    for path in directory.rglob("*"):
        if path.is_symlink():
            raise AuditError("Artifact snapshots must not contain links")
        if path.is_file():
            actual.append(path.relative_to(directory).as_posix())
    if set(paths) != set(actual) or expected_paths is not None and (len(expected_paths) != len(set(expected_paths)) or set(paths) != set(expected_paths)):
        raise AuditError("Artifact paths, manifest and actual snapshot contents do not match")


def judge_materials(snapshot: Path, manifest: list[dict[str, Any]], *, file_limit: int = 200_000, total_limit: int = 500_000) -> tuple[dict[str, str], list[dict[str, str]]]:
    text = {}
    omitted = []
    total = 0
    extensions = {".txt", ".md", ".json", ".csv", ".yaml", ".yml", ".html"}
    for item in manifest:
        relative = item["path"]
        path = inside(snapshot, relative, must_exist=True)
        reason = None
        if path.suffix.lower() not in extensions:
            reason = "unsupported_extension"
        elif item["bytes"] > file_limit:
            reason = "file_size_limit"
        elif total + item["bytes"] > total_limit:
            reason = "total_size_limit"
        else:
            try:
                text[relative] = path.read_text(encoding="utf-8-sig")
                total += item["bytes"]
            except UnicodeError:
                reason = "not_utf8"
        if reason:
            omitted.append({"path": relative, "reason": reason})
    return text, omitted