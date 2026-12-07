"""Canonical project-root and bundled asset path helpers."""

from __future__ import annotations

from pathlib import Path

PROJECT_ROOT: Path = Path(__file__).resolve().parents[2]
ROOT_DIR: str = str(PROJECT_ROOT)


def root_path(*parts: str) -> Path:
    """Return a Path rooted at the repository root."""
    return PROJECT_ROOT.joinpath(*parts)


def fonts_dir() -> str:
    """Return the bundled fonts directory at the repository root."""
    return str(PROJECT_ROOT / "fonts")
