"""Slice ultra-tall reference screenshots into sharp viewport-sized strips for AI vision."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Union

from PIL import Image

from pixelproof_image.hints import make_error
from pixelproof_image.manifest import validate_manifest


def _is_within(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def slice_image(
    image_path: Union[str, os.PathLike],
    output_dir: Union[str, os.PathLike],
    slice_height: int = 1000,
    overlap: int = 120,
    overwrite: bool = False,
    prefix: str | None = None,
) -> dict[str, Any]:
    """Crop a tall image into overlapping horizontal PNG strips inside output_dir."""
    if slice_height < 100:
        return {
            "status": "failed",
            "error": make_error("invalid_option", f"sliceHeight must be >= 100, got {slice_height}"),
        }
    if overlap < 0 or overlap >= slice_height:
        return {
            "status": "failed",
            "error": make_error("invalid_option", f"overlap must be in 0..{slice_height - 1}, got {overlap}"),
        }

    src = Path(image_path)
    if not src.exists() or not src.is_file():
        return {
            "status": "failed",
            "error": make_error("missing_file", f"Reference image not found: {src}"),
        }

    out_dir = Path(output_dir)
    if out_dir.is_symlink():
        return {
            "status": "failed",
            "error": make_error("path_escape", f"Refusing symbolic link output directory: {out_dir}"),
        }

    try:
        with Image.open(src) as img:
            img.load()
            width, height = img.size
            rgb = img.convert("RGB")
    except Exception as exc:
        return {
            "status": "failed",
            "error": make_error("image_unreadable", f"Failed to read image '{src}': {exc}"),
        }

    base_name = prefix or src.stem
    out_dir.mkdir(parents=True, exist_ok=True)
    out_root = out_dir.resolve()

    step = max(1, slice_height - overlap)
    slices: list[dict[str, Any]] = []

    y = 0
    idx = 1
    while y < height:
        end_y = min(height, y + slice_height)
        crop_h = end_y - y
        if crop_h <= 0:
            break

        filename = f"{base_name}-slice-{idx:02d}.png"
        dest = (out_root / filename)
        if not _is_within(dest, out_root):
            return {
                "status": "failed",
                "error": make_error("path_escape", f"Output slice escapes directory: {dest}"),
            }
        if dest.exists():
            if dest.is_symlink():
                return {
                    "status": "failed",
                    "error": make_error("path_escape", f"Refusing symlink target: {dest}"),
                }
            if not overwrite:
                return {
                    "status": "failed",
                    "error": make_error("output_exists", f"Slice already exists (use --overwrite): {dest}"),
                }
            dest.unlink()

        strip = rgb.crop((0, y, width, end_y))
        strip.save(dest, format="PNG")
        slices.append({
            "index": idx,
            "path": str(dest),
            "y": y,
            "height": crop_h,
            "width": width,
        })

        if end_y >= height:
            break
        y += step
        idx += 1

    return {
        "status": "sliced",
        "sourceImage": str(src),
        "sourceSize": {"width": width, "height": height},
        "sliceCount": len(slices),
        "slices": slices,
    }


def slice_manifest(
    manifest_path: Union[str, os.PathLike],
    output_dir: Union[str, os.PathLike],
    slice_height: int = 1000,
    overlap: int = 120,
    overwrite: bool = False,
    min_height_ratio: float = 1.2,
) -> dict[str, Any]:
    """Slice all tall references in a manifest into overlapping readable PNG strips."""
    val = validate_manifest(manifest_path)
    if val.get("status") != "valid":
        return {
            "status": "failed",
            "error": make_error("manifest_invalid", "Manifest validation failed."),
            "errors": val.get("errors", []),
        }

    results: list[dict[str, Any]] = []
    threshold = int(slice_height * min_height_ratio)

    for ref in val["references"]:
        img_path = Path(ref["image"])
        try:
            with Image.open(img_path) as im:
                _, h = im.size
        except Exception as exc:
            return {
                "status": "failed",
                "error": make_error("image_unreadable", f"Failed to read '{img_path}': {exc}"),
            }

        if h <= threshold:
            results.append({
                "id": ref["id"],
                "status": "skipped",
                "reason": f"Image height ({h}px) is within threshold ({threshold}px)",
                "sliceCount": 0,
                "slices": [],
            })
            continue

        s_res = slice_image(
            image_path=img_path,
            output_dir=output_dir,
            slice_height=slice_height,
            overlap=overlap,
            overwrite=overwrite,
            prefix=ref["id"],
        )
        if s_res.get("status") != "sliced":
            return s_res
        s_res["id"] = ref["id"]
        results.append(s_res)

    total_slices = sum(r.get("sliceCount", 0) for r in results)
    return {
        "status": "sliced",
        "manifestPath": str(manifest_path),
        "totalSlices": total_slices,
        "references": results,
    }
