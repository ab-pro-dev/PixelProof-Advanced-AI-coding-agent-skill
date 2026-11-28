"""Automatic reference screenshot discovery and manifest generation."""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
from typing import Any, Union

from PIL import Image

from pixelproof_image.hints import make_error
from pixelproof_image.manifest import validate_manifest

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
HOME_STEMS = {"home", "index", "landing", "main", "root"}
VARIANT_SUFFIX_RE = re.compile(
    r"(?:[_-](?:desktop|mobile|tablet|wide|narrow|laptop|phone|\d+x\d+))+$",
    re.IGNORECASE,
)
SCALE_2X_RE = re.compile(r"(?:@2x|[_-]2x)$", re.IGNORECASE)


def _sanitize_id(stem: str, used: set[str]) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "-", stem).strip("-_")
    if not cleaned:
        cleaned = "reference"
    base = cleaned[:60]
    candidate = base
    idx = 2
    while candidate in used:
        suffix = f"-{idx}"
        candidate = f"{base[: 64 - len(suffix)]}{suffix}"
        idx += 1
    used.add(candidate)
    return candidate


def _infer_route_and_scale(stem: str) -> tuple[str, int]:
    dsf = 1
    work = stem
    if SCALE_2X_RE.search(work):
        dsf = 2
        work = SCALE_2X_RE.sub("", work)
    work = VARIANT_SUFFIX_RE.sub("", work)
    normalized = re.sub(r"[^A-Za-z0-9_-]+", "-", work).strip("-_").lower()
    if not normalized or normalized in HOME_STEMS:
        return "/", dsf
    return f"/{normalized.replace('_', '-')}", dsf


def _is_tall_full_page(vp_w: int, vp_h: int) -> bool:
    """Detect tall scrolling pages while leaving standard mobile portrait screenshots as viewport."""
    return vp_h > 1400 and (vp_h >= 2000 or (vp_h / max(1, vp_w)) >= 1.6)


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def discover_references(
    references_dir: Union[str, os.PathLike],
    manifest_path: Union[str, os.PathLike],
    base_url: str = "http://127.0.0.1:3000",
    overwrite: bool = False,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Scan references_dir for images, infer metadata, and write references.json."""
    ref_dir = Path(references_dir)
    out_manifest = Path(manifest_path)
    manifest_dir = out_manifest.parent.resolve()

    if out_manifest.is_symlink():
        return {
            "status": "failed",
            "error": make_error(
                "path_escape",
                f"Refusing symbolic link output path: {out_manifest}",
            ),
        }

    if not ref_dir.exists() or not ref_dir.is_dir():
        return {
            "status": "failed",
            "error": make_error(
                "not_a_directory",
                f"References directory does not exist: {ref_dir}",
            ),
        }

    if ref_dir.is_symlink() or not _is_within(ref_dir, manifest_dir):
        return {
            "status": "failed",
            "error": make_error(
                "path_escape",
                f"References directory must stay inside manifest directory ({manifest_dir}): {ref_dir}",
            ),
        }

    if not dry_run and out_manifest.exists() and not overwrite:
        return {
            "status": "failed",
            "error": make_error(
                "output_exists",
                f"Manifest already exists (use --overwrite to replace): {out_manifest}",
            ),
        }

    image_files: list[Path] = []
    for root, dirs, files in os.walk(ref_dir):
        dirs.sort()
        root_path = Path(root)
        for fname in sorted(files):
            candidate = root_path / fname
            if candidate.suffix.lower() not in IMAGE_EXTENSIONS:
                continue
            if candidate.is_symlink() or not _is_within(candidate, manifest_dir):
                return {
                    "status": "failed",
                    "error": make_error(
                        "path_escape",
                        f"Refusing symlink or escaping image path: {candidate}",
                    ),
                }
            image_files.append(candidate)

    if not image_files:
        return {
            "status": "failed",
            "error": make_error(
                "no_references",
                f"No screenshot images ({', '.join(sorted(IMAGE_EXTENSIONS))}) found in: {ref_dir}",
            ),
        }

    used_ids: set[str] = set()
    references: list[dict[str, Any]] = []

    for img_path in image_files:
        try:
            with Image.open(img_path) as img:
                pixel_w, pixel_h = img.size
        except Exception as exc:
            return {
                "status": "failed",
                "error": make_error(
                    "image_unreadable",
                    f"Failed to read reference image '{img_path}': {exc}",
                ),
            }

        if pixel_w < 1 or pixel_h < 1:
            return {
                "status": "failed",
                "error": make_error(
                    "image_unreadable",
                    f"Invalid image dimensions ({pixel_w}x{pixel_h}) for '{img_path}'",
                ),
            }

        ref_id = _sanitize_id(img_path.stem, used_ids)
        route, dsf = _infer_route_and_scale(img_path.stem)

        if dsf == 2 and pixel_w % 2 == 0 and pixel_h % 2 == 0:
            vp_w, vp_h = pixel_w // 2, pixel_h // 2
        else:
            dsf = 1
            vp_w, vp_h = pixel_w, pixel_h

        rel_img = img_path.resolve().relative_to(manifest_dir).as_posix()
        is_tall = _is_tall_full_page(vp_w, vp_h)
        entry: dict[str, Any] = {
            "id": ref_id,
            "route": route,
            "captureType": "fullPage" if is_tall else "viewport",
            "viewport": {"width": vp_w, "height": 900 if is_tall else vp_h},
            "image": rel_img,
        }
        if dsf != 1:
            entry["deviceScaleFactor"] = dsf

        references.append(entry)

    manifest_doc: dict[str, Any] = {
        "version": 1,
        "project": {"baseUrl": base_url},
        "references": references,
    }

    if dry_run:
        return {
            "status": "discovered",
            "dryRun": True,
            "manifestPath": str(out_manifest),
            "referenceCount": len(references),
            "manifest": manifest_doc,
        }

    try:
        out_manifest.parent.mkdir(parents=True, exist_ok=True)
        if overwrite and out_manifest.exists():
            out_manifest.unlink()
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        fd = os.open(out_manifest, flags, 0o644)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(manifest_doc, indent=2) + "\n")
    except OSError as exc:
        return {
            "status": "failed",
            "error": make_error(
                "write_failed",
                f"Failed to write manifest '{out_manifest}': {exc}",
            ),
        }

    validation = validate_manifest(out_manifest)
    if validation.get("status") != "valid":
        return {
            "status": "failed",
            "error": make_error(
                "manifest_invalid",
                "Generated manifest failed validation checks.",
            ),
            "validation": validation,
        }

    return {
        "status": "discovered",
        "dryRun": False,
        "manifestPath": str(out_manifest),
        "referenceCount": len(references),
        "manifest": manifest_doc,
    }
