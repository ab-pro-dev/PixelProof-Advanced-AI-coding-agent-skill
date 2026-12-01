"""Deterministic visual overlap detection and lossless vertical screenshot stitching."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Sequence, Union

import numpy as np
from PIL import Image

from pixelproof_image.hints import make_error


def detect_vertical_overlap(
    top_path: Union[str, os.PathLike],
    bottom_path: Union[str, os.PathLike],
    min_overlap: int = 32,
    max_overlap: int = 450,
    max_mae: float = 2.5,
    min_std: float = 4.0,
) -> dict[str, Any]:
    """Detect reliable vertical pixel overlap between the bottom of top_path and top of bottom_path."""
    with Image.open(top_path) as im1, Image.open(bottom_path) as im2:
        arr1 = np.asarray(im1.convert("RGB"), dtype=np.int16)
        arr2 = np.asarray(im2.convert("RGB"), dtype=np.int16)

    h1, w1, _ = arr1.shape
    h2, w2, _ = arr2.shape
    if w1 != w2:
        return {"matched": False, "reason": "width_mismatch", "overlapPx": 0, "mae": None}

    upper = min(max_overlap, h1 // 2, h2 // 2)
    if upper < min_overlap:
        return {"matched": False, "reason": "image_too_short", "overlapPx": 0, "mae": None}

    best_h = 0
    best_mae = float("inf")

    # Coarse scan (step 2) then fine refine around best candidate
    for h in range(upper, min_overlap - 1, -2):
        strip1 = arr1[h1 - h :, :, :]
        if float(np.std(strip1)) < min_std:
            continue
        strip2 = arr2[:h, :, :]
        mae = float(np.mean(np.abs(strip1 - strip2)))
        if mae < best_mae:
            best_mae = mae
            best_h = h

    if best_h > 0:
        for h in range(max(min_overlap, best_h - 2), min(upper, best_h + 2) + 1):
            strip1 = arr1[h1 - h :, :, :]
            if float(np.std(strip1)) < min_std:
                continue
            strip2 = arr2[:h, :, :]
            mae = float(np.mean(np.abs(strip1 - strip2)))
            if mae < best_mae:
                best_mae = mae
                best_h = h

    if best_h >= min_overlap and best_mae <= max_mae:
        return {
            "matched": True,
            "overlapPx": best_h,
            "mae": round(best_mae, 4),
            "confidence": "high",
        }

    return {
        "matched": False,
        "overlapPx": 0,
        "mae": None if best_mae == float("inf") else round(best_mae, 4),
        "reason": "no_reliable_overlap",
    }


def stitch_overlapping_images(
    image_paths: Sequence[Union[str, os.PathLike]],
    out_path: Union[str, os.PathLike],
    overwrite: bool = False,
) -> dict[str, Any]:
    """Stitch ordered screenshots vertically ONLY when reliable visual overlap establishes alignment."""
    paths = [Path(p) for p in image_paths]
    if len(paths) < 2:
        return {
            "status": "failed",
            "error": make_error("invalid_option", "At least 2 images are required for stitching."),
        }

    dest = Path(out_path)
    if dest.exists() and not overwrite:
        return {
            "status": "failed",
            "error": make_error("output_exists", f"Output already exists: {dest}"),
        }

    arrays: list[np.ndarray] = []
    for p in paths:
        with Image.open(p) as im:
            arrays.append(np.asarray(im.convert("RGBA"), dtype=np.uint8))

    overlaps: list[dict[str, Any]] = []
    scroll_offsets: list[int] = [0]
    cumulative_y = 0

    for idx in range(len(paths) - 1):
        res = detect_vertical_overlap(paths[idx], paths[idx + 1])
        if not res.get("matched"):
            return {
                "status": "failed",
                "error": make_error(
                    "invalid_option",
                    f"Refusing to stitch '{paths[idx].name}' and '{paths[idx + 1].name}': {res.get('reason', 'no_reliable_overlap')}.",
                ),
                "overlapCheck": res,
            }
        overlap_px = int(res["overlapPx"])
        cumulative_y += arrays[idx].shape[0] - overlap_px
        scroll_offsets.append(cumulative_y)
        overlaps.append(res)

    stitched_parts = [arrays[0]]
    for idx in range(1, len(arrays)):
        ov = int(overlaps[idx - 1]["overlapPx"])
        stitched_parts.append(arrays[idx][ov:, :, :])

    combined = np.vstack(stitched_parts)
    dest.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(combined, mode="RGBA").save(dest, format="PNG")

    return {
        "status": "stitched",
        "outputPath": str(dest),
        "size": {"width": int(combined.shape[1]), "height": int(combined.shape[0])},
        "scrollOffsets": scroll_offsets,
        "overlaps": overlaps,
    }
