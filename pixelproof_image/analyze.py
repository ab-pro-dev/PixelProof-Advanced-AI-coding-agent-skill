"""Deterministic visual token extraction from reference screenshots (`pixelproof analyze`)."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Union

import numpy as np
from PIL import Image

from pixelproof_image.compare import ImageLoadError, load_image
from pixelproof_image.hints import make_error
from pixelproof_image.manifest import validate_manifest


def _rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    return f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"


def _luminance(rgb: tuple[int, int, int] | np.ndarray) -> float:
    return float(0.299 * float(rgb[0]) + 0.587 * float(rgb[1]) + 0.114 * float(rgb[2]))


def _extract_palette(rgb_arr: np.ndarray, max_colors: int = 6) -> list[dict[str, Any]]:
    pil_img = Image.fromarray(rgb_arr)
    w, h = pil_img.size
    scale = min(1.0, 160.0 / max(1, max(w, h)))
    small = pil_img.resize(
        (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
        Image.Resampling.BILINEAR,
    )
    quantized = small.quantize(colors=max(2, min(16, max_colors * 2)), method=Image.Quantize.MEDIANCUT)
    palette = quantized.getpalette() or []
    counts = quantized.getcolors(maxcolors=256) or []
    total_px = small.size[0] * small.size[1]

    swatches: list[dict[str, Any]] = []
    seen_hex: set[str] = set()
    for count, idx in sorted(counts, key=lambda pair: -pair[0]):
        base = idx * 3
        if base + 2 >= len(palette):
            continue
        rgb = (int(palette[base]), int(palette[base + 1]), int(palette[base + 2]))
        hex_code = _rgb_to_hex(rgb)
        if hex_code in seen_hex:
            continue
        seen_hex.add(hex_code)
        swatches.append({
            "hex": hex_code,
            "rgb": list(rgb),
            "coveragePct": round((count / total_px) * 100.0, 2),
        })
        if len(swatches) >= max_colors:
            break
    return swatches


def _detect_horizontal_bands(rgb_arr: np.ndarray) -> list[dict[str, Any]]:
    """Detect major horizontal background/section transitions along the Y-axis."""
    height, width, _ = rgb_arr.shape
    if height < 1 or width < 1:
        return []

    row_medians = np.median(rgb_arr.astype(np.float64), axis=1)  # (H, 3)
    bands: list[dict[str, Any]] = []
    start_y = 0
    ref_color = row_medians[0]

    for y in range(1, height):
        dist = float(np.max(np.abs(row_medians[y] - ref_color)))
        if dist > 18.0:
            band_h = y - start_y
            if band_h >= max(8, int(height * 0.03)):
                rgb_int = tuple(int(round(v)) for v in ref_color)
                bands.append({
                    "y": start_y,
                    "height": band_h,
                    "backgroundColor": _rgb_to_hex(rgb_int),
                })
                start_y = y
                ref_color = row_medians[y]

    # Final band
    final_h = height - start_y
    if final_h > 0:
        rgb_int = tuple(int(round(v)) for v in ref_color)
        bands.append({
            "y": start_y,
            "height": final_h,
            "backgroundColor": _rgb_to_hex(rgb_int),
        })

    # Annotate likely roles deterministically from vertical position
    for idx, band in enumerate(bands):
        if idx == 0 and band["height"] <= max(140, int(height * 0.18)):
            band["likelyRole"] = "header"
        elif idx == len(bands) - 1 and band["height"] <= max(260, int(height * 0.25)) and len(bands) > 2:
            band["likelyRole"] = "footer"
        else:
            band["likelyRole"] = "section"

    return bands[:12]


def analyze_image(image_path: Union[str, os.PathLike]) -> dict[str, Any]:
    """Analyze one reference image and return deterministic colors, polarity, and section bands."""
    try:
        rgb_arr, size, mode = load_image(image_path)
    except ImageLoadError as exc:
        return {
            "status": "failed",
            "error": make_error(exc.code, exc.message),
        }

    border_w = max(1, min(4, size.width // 8 or 1))
    left_strip = rgb_arr[:, :border_w, :]
    right_strip = rgb_arr[:, size.width - border_w :, :]
    bottom_strip = rgb_arr[size.height - border_w :, :, :]
    edge_samples = np.concatenate(
        [left_strip.reshape(-1, 3), right_strip.reshape(-1, 3), bottom_strip.reshape(-1, 3)],
        axis=0,
    )
    unique_colors, counts = np.unique(edge_samples, axis=0, return_counts=True)
    bg_rgb_arr = unique_colors[int(np.argmax(counts))]
    bg_rgb = (int(bg_rgb_arr[0]), int(bg_rgb_arr[1]), int(bg_rgb_arr[2]))

    palette = _extract_palette(rgb_arr)
    bands = _detect_horizontal_bands(rgb_arr)
    theme = "dark" if _luminance(bg_rgb) < 128.0 else "light"

    return {
        "status": "analyzed",
        "image": str(Path(image_path)),
        "size": {"width": size.width, "height": size.height},
        "mode": mode,
        "theme": theme,
        "backgroundColor": _rgb_to_hex(bg_rgb),
        "palette": palette,
        "layoutBands": bands,
    }


def format_analysis_markdown(analysis: dict[str, Any]) -> str:
    """Format analysis output into a ready-to-use design-spec.md Markdown summary."""
    lines = ["# Extracted Design Tokens (Deterministic Analysis)", ""]
    entries = analysis.get("references", [analysis]) if "references" in analysis else [analysis]
    for item in entries:
        if item.get("status") != "analyzed":
            continue
        title = item.get("id") or Path(item["image"]).name
        sz = item["size"]
        lines.append(f"## {title} (`{sz['width']}x{sz['height']}`, {item['theme']} theme)")
        lines.append(f"- **Primary Background:** `{item['backgroundColor']}`")
        swatches = ", ".join(f"`{s['hex']}` ({s['coveragePct']}%)" for s in item.get("palette", []))
        lines.append(f"- **Dominant Palette:** {swatches}")
        lines.append("- **Horizontal Bands:**")
        for b in item.get("layoutBands", []):
            lines.append(
                f"  - `y={b['y']}..{b['y'] + b['height']}` (`height: {b['height']}px`, `{b['backgroundColor']}`, role: {b['likelyRole']})"
            )
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def analyze_manifest(manifest_path: Union[str, os.PathLike]) -> dict[str, Any]:
    """Validate manifest and extract design tokens for every registered reference."""
    val = validate_manifest(manifest_path)
    if val.get("status") != "valid":
        return {
            "status": "failed",
            "error": make_error("manifest_invalid", "Manifest validation failed."),
            "errors": val.get("errors", []),
        }

    analyzed_refs: list[dict[str, Any]] = []
    for ref in val["references"]:
        res = analyze_image(ref["image"])
        res["id"] = ref["id"]
        res["route"] = ref["route"]
        analyzed_refs.append(res)

    return {
        "status": "analyzed",
        "manifestPath": str(manifest_path),
        "referenceCount": len(analyzed_refs),
        "references": analyzed_refs,
    }
