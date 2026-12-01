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
from pixelproof_image.stitch import detect_vertical_overlap

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
HOME_STEMS = {"home", "index", "landing", "main", "root"}
VARIANT_SUFFIX_RE = re.compile(
    r"(?:[_-](?:desktop|mobile|tablet|wide|narrow|laptop|phone|\d+x\d+))+$",
    re.IGNORECASE,
)
SCALE_2X_RE = re.compile(r"(?:@2x|[_-]2x)$", re.IGNORECASE)
SECTION_SUFFIX_RE = re.compile(
    r"^(?P<page>.+?)[_-](?:section|sec|part|slice)[_-]?(?P<num>\d+)$",
    re.IGNORECASE,
)
COMPOSITE_NAME_RE = re.compile(
    r"(?:composite|sheet|all[-_]?pages|storyboard|overview[-_]?grid)",
    re.IGNORECASE,
)
GENERIC_STEM_RE = re.compile(
    r"^(?:screenshot|screen[-_\s]?shot|img|image|capture|untitled|cleanshot|photo|snap)(?:[-_\s]|\d|$)",
    re.IGNORECASE,
)
TIMESTAMP_STEM_RE = re.compile(r"^[\d_-]{6,}$")


def _is_generic_stem(stem: str) -> bool:
    return bool(GENERIC_STEM_RE.match(stem) or TIMESTAMP_STEM_RE.match(stem))


def _is_wide_composite(stem: str, vp_w: int, vp_h: int) -> bool:
    if COMPOSITE_NAME_RE.search(stem):
        return True
    return vp_w >= 2400 and (vp_w / max(1, vp_h)) >= 2.0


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
    classifications: dict[str, dict[str, Any]] | None = None,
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
    uncertain_list: list[dict[str, Any]] = []
    cls_map = classifications or {}
    section_groups: dict[str, list[tuple[int, Path, int]]] = {}
    ref_dir_resolved = ref_dir.resolve()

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

        rel_img = img_path.resolve().relative_to(manifest_dir).as_posix()
        rel_inside_refs = img_path.resolve().relative_to(ref_dir_resolved).parts
        ov = cls_map.get(rel_img) or cls_map.get(img_path.name) or cls_map.get(img_path.stem) or {}
        if not isinstance(ov, dict):
            ov = {}

        # Detect nested folder grouping (e.g. references/pricing/hero.png) or section suffix (home-section-2.png)
        folder_page = rel_inside_refs[0] if len(rel_inside_refs) > 1 else None
        sec_match = SECTION_SUFFIX_RE.match(img_path.stem)

        default_stem_for_id = f"{folder_page}-{img_path.stem}" if folder_page else img_path.stem
        raw_id = str(ov.get("id") or default_stem_for_id)
        ref_id = _sanitize_id(raw_id, used_ids)

        if folder_page:
            route, _ = _infer_route_and_scale(folder_page)
            _, dsf = _infer_route_and_scale(img_path.stem)
            inferred_page_id = re.sub(r"[^A-Za-z0-9_-]+", "-", folder_page).strip("-_").lower() or "page"
            inferred_section_id = re.sub(r"[^A-Za-z0-9_-]+", "-", img_path.stem).strip("-_").lower() or ref_id
            inferred_order: int | None = None
        elif sec_match:
            page_part = sec_match.group("page")
            route, _ = _infer_route_and_scale(page_part)
            _, dsf = _infer_route_and_scale(img_path.stem)
            inferred_page_id = re.sub(r"[^A-Za-z0-9_-]+", "-", page_part).strip("-_").lower() or "page"
            inferred_order = max(0, int(sec_match.group("num")) - 1)
            inferred_section_id = f"section-{sec_match.group('num')}"
        else:
            route, dsf = _infer_route_and_scale(img_path.stem)
            inferred_page_id = None
            inferred_section_id = None
            inferred_order = None

        if isinstance(ov.get("route"), str) and ov["route"].strip():
            raw_route = ov["route"].strip()
            route = raw_route if raw_route.startswith("/") else f"/{raw_route}"

        if dsf == 2 and pixel_w % 2 == 0 and pixel_h % 2 == 0:
            vp_w, vp_h = pixel_w // 2, pixel_h // 2
        else:
            dsf = 1
            vp_w, vp_h = pixel_w, pixel_h

        is_tall = _is_tall_full_page(vp_w, vp_h)
        is_composite = _is_wide_composite(img_path.stem, vp_w, vp_h) and not ov.get("cropRegion")
        is_section = bool(
            ov.get("captureType") == "section"
            or ov.get("sectionId")
            or ov.get("scrollY") is not None
            or folder_page
            or sec_match
        )

        capture_type = str(ov.get("captureType") or ("fullPage" if is_tall else ("section" if is_section else "viewport")))
        if capture_type not in ("viewport", "fullPage", "selector", "section"):
            capture_type = "fullPage" if is_tall else "viewport"

        entry: dict[str, Any] = {
            "id": ref_id,
            "route": route,
            "captureType": capture_type,
            "viewport": {"width": vp_w, "height": 900 if capture_type == "fullPage" else vp_h},
            "image": rel_img,
        }
        if dsf != 1:
            entry["deviceScaleFactor"] = dsf

        page_id = ov.get("pageId") or ov.get("group") or inferred_page_id
        if isinstance(page_id, str) and page_id.strip():
            entry["pageId"] = re.sub(r"[^A-Za-z0-9_-]+", "-", page_id.strip()).strip("-_")

        section_id = ov.get("sectionId") or inferred_section_id
        if isinstance(section_id, str) and section_id.strip():
            entry["sectionId"] = re.sub(r"[^A-Za-z0-9_-]+", "-", section_id.strip()).strip("-_")

        section_order = ov.get("sectionOrder") if isinstance(ov.get("sectionOrder"), int) else inferred_order
        if isinstance(section_order, int) and section_order >= 0:
            entry["sectionOrder"] = section_order

        for opt_key in ("parentId", "selector", "anchor", "viewportState", "confidence"):
            val = ov.get(opt_key)
            if isinstance(val, str) and val.strip():
                entry[opt_key] = val.strip()

        if isinstance(ov.get("scrollY"), int) and ov["scrollY"] >= 0:
            entry["scrollY"] = ov["scrollY"]
        if isinstance(ov.get("cropRegion"), dict):
            entry["cropRegion"] = ov["cropRegion"]

        source_kind = ov.get("sourceKind")
        if not source_kind:
            if is_composite:
                source_kind = "composite"
            elif capture_type == "fullPage":
                source_kind = "fullPage"
            elif is_section:
                source_kind = "section"
            elif dsf == 2 or "mobile" in img_path.stem.lower():
                source_kind = "viewportState"
            else:
                source_kind = "page"
        entry["sourceKind"] = source_kind

        confidence = str(ov.get("confidence") or "").lower()
        explicit_uncertain = bool(ov.get("uncertain", False)) or confidence == "low"
        if is_composite and confidence != "high":
            uncertain_list.append(
                {
                    "id": ref_id,
                    "image": rel_img,
                    "inferredRoute": route,
                    "reason": "Composite image likely contains multiple page designs; split into separate pages or provide cropRegion/classifications before capture.",
                }
            )
        elif explicit_uncertain or (confidence != "high" and not ov.get("route") and _is_generic_stem(img_path.stem)):
            uncertain_list.append(
                {
                    "id": ref_id,
                    "image": rel_img,
                    "inferredRoute": route,
                    "reason": str(
                        ov.get("reason")
                        or "Generic screenshot filename; verify page type and route visually."
                    ),
                }
            )

        idx_in_refs = len(references)
        references.append(entry)

        if is_section and capture_type == "section" and "scrollY" not in entry and "selector" not in entry and "anchor" not in entry:
            grp_key = f"{entry.get('pageId') or route}::{pixel_w}"
            section_groups.setdefault(grp_key, []).append((idx_in_refs, img_path, vp_h, dsf))

    # Align consecutive section screenshots using reliable visual overlap (never fabricate geometry)
    for grp_items in section_groups.values():
        if len(grp_items) < 2:
            if len(grp_items) == 1:
                idx0, _, _, _ = grp_items[0]
                if "sectionOrder" in references[idx0] and references[idx0]["sectionOrder"] == 0:
                    references[idx0]["scrollY"] = 0
                else:
                    uncertain_list.append(
                        {
                            "id": references[idx0]["id"],
                            "image": references[idx0]["image"],
                            "inferredRoute": references[idx0]["route"],
                            "reason": "Single section screenshot lacks scrollY, selector, or anchor; clarify capture alignment.",
                        }
                    )
            continue

        # Sort by explicit sectionOrder when available
        grp_items.sort(key=lambda t: (references[t[0]].get("sectionOrder", 9999), t[0]))
        cum_y = 0
        first_idx, _, first_h, first_dsf = grp_items[0]
        references[first_idx]["scrollY"] = 0
        if "sectionOrder" not in references[first_idx]:
            references[first_idx]["sectionOrder"] = 0

        prev_path = grp_items[0][1]
        prev_h = first_h
        for pos, (cur_idx, cur_path, cur_h, cur_dsf) in enumerate(grp_items[1:], start=1):
            if "sectionOrder" not in references[cur_idx]:
                references[cur_idx]["sectionOrder"] = pos
            ov_res = detect_vertical_overlap(prev_path, cur_path)
            if ov_res.get("matched"):
                overlap_css = round(int(ov_res["overlapPx"]) / max(1, cur_dsf))
                cum_y += max(0, prev_h - overlap_css)
                references[cur_idx]["scrollY"] = cum_y
            else:
                uncertain_list.append(
                    {
                        "id": references[cur_idx]["id"],
                        "image": references[cur_idx]["image"],
                        "inferredRoute": references[cur_idx]["route"],
                        "reason": "Section order or scroll alignment could not be reliably determined from visual overlap; provide selector, anchor, or scrollY.",
                    }
                )
            prev_path = cur_path
            prev_h = cur_h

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
            "uncertainClassifications": uncertain_list,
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
        "uncertainClassifications": uncertain_list,
        "manifest": manifest_doc,
    }
