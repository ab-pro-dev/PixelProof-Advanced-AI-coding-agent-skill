"""PixelProof Phase 4: Multidimensional Visual Verification.

Moves beyond raw pixel MAE/SSIM by evaluating:
- Layout and positioning (global shift detection vs structural divergence)
- Component sizing, spacing, and visual hierarchy
- Typography and text-band alignment
- Color and background consistency
- Image sizing and cropping / clipped edges
- Responsive cross-viewport consistency
- Meaningful visual defect vs harmless rendering difference classification
"""

from __future__ import annotations

from typing import Any

import numpy as np


def _to_luma(arr: np.ndarray) -> np.ndarray:
    """Convert uint8 RGB (H, W, 3) to float64 luminance (H, W) in [0, 255]."""
    return (
        0.299 * arr[:, :, 0].astype(np.float64)
        + 0.587 * arr[:, :, 1].astype(np.float64)
        + 0.114 * arr[:, :, 2].astype(np.float64)
    )


def _dominant_border_rgb(arr: np.ndarray) -> tuple[int, int, int]:
    h, w, _ = arr.shape
    bw = max(1, min(4, w // 8 or 1, h // 8 or 1))
    samples = np.concatenate(
        [
            arr[:bw, :, :].reshape(-1, 3),
            arr[h - bw :, :, :].reshape(-1, 3),
            arr[:, :bw, :].reshape(-1, 3),
            arr[:, w - bw :, :].reshape(-1, 3),
        ],
        axis=0,
    )
    med = np.median(samples.astype(np.float64), axis=0)
    return (int(round(med[0])), int(round(med[1])), int(round(med[2])))


def _estimate_global_shift(
    ref_luma: np.ndarray,
    act_luma: np.ndarray,
    max_shift: int = 6,
) -> tuple[int, int, float, float]:
    """Estimate small global (dx, dy) layout shift via 1D edge-energy profile alignment.

    Returns (best_dx, best_dy, base_residual, shifted_residual).
    """
    h, w = ref_luma.shape
    if h < 16 or w < 16:
        return 0, 0, 0.0, 0.0

    ref_gy = np.mean(np.abs(np.diff(ref_luma, axis=0)), axis=1)
    act_gy = np.mean(np.abs(np.diff(act_luma, axis=0)), axis=1)
    ref_gx = np.mean(np.abs(np.diff(ref_luma, axis=1)), axis=0)
    act_gx = np.mean(np.abs(np.diff(act_luma, axis=1)), axis=0)

    def _best_1d_shift(a: np.ndarray, b: np.ndarray) -> tuple[int, float, float]:
        n = len(a)
        margin = min(max_shift, max(1, n // 8))
        base = float(np.mean(np.abs(a[margin : n - margin] - b[margin : n - margin])))
        best_s = 0
        best_err = base
        for s in range(-margin, margin + 1):
            if s == 0:
                continue
            err = float(
                np.mean(np.abs(a[margin : n - margin] - b[margin + s : n - margin + s]))
            )
            if err < best_err:
                best_err = err
                best_s = s
        return best_s, base, best_err

    dy, base_y, best_y = _best_1d_shift(ref_gy, act_gy)
    dx, base_x, best_x = _best_1d_shift(ref_gx, act_gx)
    base_res = (base_y + base_x) / 2.0
    shifted_res = (best_y + best_x) / 2.0
    return dx, dy, base_res, shifted_res


def _analyze_layout_and_blocks(
    ref_arr: np.ndarray,
    act_arr: np.ndarray,
    ref_luma: np.ndarray,
    act_luma: np.ndarray,
) -> dict[str, Any]:
    h, w = ref_luma.shape
    dx, dy, base_res, shifted_res = _estimate_global_shift(ref_luma, act_luma)
    shift_magnitude = abs(dx) + abs(dy)
    shift_explains_diff = (
        shift_magnitude > 0
        and base_res > 0.5
        and (base_res - shifted_res) / max(1e-6, base_res) >= 0.25
    )

    # Partition into horizontal bands to detect missing or extra structural blocks
    num_bands = min(8, max(1, h // 40))
    band_h = max(1, h // num_bands)
    ref_bg = np.array(_dominant_border_rgb(ref_arr), dtype=np.float64)
    act_bg = np.array(_dominant_border_rgb(act_arr), dtype=np.float64)

    missing_blocks: list[dict[str, Any]] = []
    extra_blocks: list[dict[str, Any]] = []
    for i in range(num_bands):
        y0 = i * band_h
        y1 = h if i == num_bands - 1 else (i + 1) * band_h
        r_fg = np.mean(np.max(np.abs(ref_arr[y0:y1].astype(np.float64) - ref_bg), axis=-1) > 18.0)
        a_fg = np.mean(np.max(np.abs(act_arr[y0:y1].astype(np.float64) - act_bg), axis=-1) > 18.0)
        delta = float(a_fg - r_fg)
        if delta < -0.12:
            missing_blocks.append({"x": 0, "y": y0, "width": w, "height": y1 - y0, "fgDelta": round(delta, 4)})
        elif delta > 0.12:
            extra_blocks.append({"x": 0, "y": y0, "width": w, "height": y1 - y0, "fgDelta": round(delta, 4)})

    return {
        "estimatedGlobalShift": {"dx": dx, "dy": dy},
        "shiftExplainsEdgeDiff": shift_explains_diff,
        "edgeResidualBeforeShift": round(base_res, 4),
        "edgeResidualAfterShift": round(shifted_res, 4),
        "missingBlocks": missing_blocks,
        "extraBlocks": extra_blocks,
    }


def _analyze_components_and_hierarchy(
    ref_arr: np.ndarray,
    act_arr: np.ndarray,
) -> dict[str, Any]:
    ref_bg = np.array(_dominant_border_rgb(ref_arr), dtype=np.float64)
    act_bg = np.array(_dominant_border_rgb(act_arr), dtype=np.float64)

    ref_fg_mask = np.max(np.abs(ref_arr.astype(np.float64) - ref_bg), axis=-1) > 16.0
    act_fg_mask = np.max(np.abs(act_arr.astype(np.float64) - act_bg), axis=-1) > 16.0

    ref_fg_pct = float(np.mean(ref_fg_mask) * 100.0)
    act_fg_pct = float(np.mean(act_fg_mask) * 100.0)

    # Top-half vs bottom-half visual weight (hierarchy balance)
    mid_y = max(1, ref_arr.shape[0] // 2)
    ref_top_fg = float(np.mean(ref_fg_mask[:mid_y, :]))
    act_top_fg = float(np.mean(act_fg_mask[:mid_y, :]))
    ref_bot_fg = float(np.mean(ref_fg_mask[mid_y:, :])) if ref_arr.shape[0] > 1 else ref_top_fg
    act_bot_fg = float(np.mean(act_fg_mask[mid_y:, :])) if act_arr.shape[0] > 1 else act_top_fg

    return {
        "refForegroundPct": round(ref_fg_pct, 2),
        "actForegroundPct": round(act_fg_pct, 2),
        "foregroundCoverageDeltaPct": round(act_fg_pct - ref_fg_pct, 2),
        "topHalfBalanceDelta": round(act_top_fg - ref_top_fg, 4),
        "bottomHalfBalanceDelta": round(act_bot_fg - ref_bot_fg, 4),
    }


def _analyze_typography_and_alignment(
    ref_luma: np.ndarray,
    act_luma: np.ndarray,
) -> dict[str, Any]:
    """Detect high-frequency horizontal edge bands characteristic of text lines."""
    h, w = ref_luma.shape
    if h < 4 or w < 4:
        return {
            "refTextDensity": 0.0,
            "actTextDensity": 0.0,
            "textDensityDelta": 0.0,
            "rowProfileCorrelation": 1.0,
        }

    # Horizontal gradient captures vertical strokes of glyphs
    ref_hgrad = np.mean(np.abs(np.diff(ref_luma, axis=1)) > 20.0, axis=1)
    act_hgrad = np.mean(np.abs(np.diff(act_luma, axis=1)) > 20.0, axis=1)

    ref_density = float(np.mean(ref_hgrad))
    act_density = float(np.mean(act_hgrad))

    r_centered = ref_hgrad - np.mean(ref_hgrad)
    a_centered = act_hgrad - np.mean(act_hgrad)
    denom = float(np.linalg.norm(r_centered) * np.linalg.norm(a_centered))
    corr = float(np.dot(r_centered, a_centered) / denom) if denom > 1e-8 else 1.0

    return {
        "refTextDensity": round(ref_density, 4),
        "actTextDensity": round(act_density, 4),
        "textDensityDelta": round(act_density - ref_density, 4),
        "rowProfileCorrelation": round(max(-1.0, min(1.0, corr)), 4),
    }


def _analyze_color_and_background(
    ref_arr: np.ndarray,
    act_arr: np.ndarray,
    ref_luma: np.ndarray,
    act_luma: np.ndarray,
) -> dict[str, Any]:
    ref_bg = _dominant_border_rgb(ref_arr)
    act_bg = _dominant_border_rgb(act_arr)
    bg_delta = max(abs(ref_bg[0] - act_bg[0]), abs(ref_bg[1] - act_bg[1]), abs(ref_bg[2] - act_bg[2]))
    mean_luma_delta = float(np.mean(act_luma) - np.mean(ref_luma))

    # Coarse 4x4x4 RGB histogram cosine similarity
    def _hist4(arr: np.ndarray) -> np.ndarray:
        q = (arr // 64).astype(np.int32)
        idx = q[:, :, 0] * 16 + q[:, :, 1] * 4 + q[:, :, 2]
        counts = np.bincount(idx.ravel(), minlength=64).astype(np.float64)
        return counts

    h_ref = _hist4(ref_arr)
    h_act = _hist4(act_arr)
    denom = float(np.linalg.norm(h_ref) * np.linalg.norm(h_act))
    hist_sim = float(np.dot(h_ref, h_act) / denom) if denom > 1e-8 else 1.0

    return {
        "refBackgroundRgb": list(ref_bg),
        "actBackgroundRgb": list(act_bg),
        "backgroundMaxChannelDelta": int(bg_delta),
        "meanLuminanceDelta": round(mean_luma_delta, 2),
        "colorHistogramSimilarity": round(max(0.0, min(1.0, hist_sim)), 4),
    }


def _analyze_image_and_cropping(
    comp_res: dict[str, Any] | None,
    ref_arr: np.ndarray,
    act_arr: np.ndarray,
) -> dict[str, Any]:
    dim_comp = (comp_res or {}).get("dimensionComparison") or {}
    unmatched = dim_comp.get("unmatchedRegions") or []
    clipped_edges = sorted({str(u.get("reason")) for u in unmatched if u.get("reason")})

    h, w, _ = ref_arr.shape
    bottom_edge_diff = float(np.mean(np.abs(ref_arr[h - 1, :, :].astype(np.float64) - act_arr[h - 1, :, :].astype(np.float64))))
    right_edge_diff = float(np.mean(np.abs(ref_arr[:, w - 1, :].astype(np.float64) - act_arr[:, w - 1, :].astype(np.float64))))

    return {
        "exactDimensions": bool(dim_comp.get("exactMatch", True)),
        "widthDelta": int(dim_comp.get("widthDelta", 0)),
        "heightDelta": int(dim_comp.get("heightDelta", 0)),
        "clippedEdges": clipped_edges,
        "bottomEdgeMae": round(bottom_edge_diff, 2),
        "rightEdgeMae": round(right_edge_diff, 2),
    }


def evaluate_multidimensional(
    ref_arr: np.ndarray,
    act_arr: np.ndarray,
    comp_res: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run deterministic multidimensional visual verification on aligned RGB arrays."""
    ref_luma = _to_luma(ref_arr)
    act_luma = _to_luma(act_arr)

    layout = _analyze_layout_and_blocks(ref_arr, act_arr, ref_luma, act_luma)
    components = _analyze_components_and_hierarchy(ref_arr, act_arr)
    typography = _analyze_typography_and_alignment(ref_luma, act_luma)
    color_bg = _analyze_color_and_background(ref_arr, act_arr, ref_luma, act_luma)
    cropping = _analyze_image_and_cropping(comp_res, ref_arr, act_arr)

    defects: list[dict[str, Any]] = []

    if color_bg["backgroundMaxChannelDelta"] >= 30:
        defects.append({
            "dimension": "color",
            "severity": "critical" if color_bg["backgroundMaxChannelDelta"] >= 100 else "major",
            "summary": (
                f"Background color mismatch: reference {color_bg['refBackgroundRgb']} "
                f"vs actual {color_bg['actBackgroundRgb']}."
            ),
        })

    for blk in layout["missingBlocks"]:
        defects.append({
            "dimension": "layout",
            "severity": "critical",
            "summary": f"Missing foreground content in band y={blk['y']}..{blk['y'] + blk['height']}.",
            "region": {"x": blk["x"], "y": blk["y"], "width": blk["width"], "height": blk["height"]},
        })

    for blk in layout["extraBlocks"]:
        defects.append({
            "dimension": "layout",
            "severity": "major",
            "summary": f"Extra unexpected foreground content in band y={blk['y']}..{blk['y'] + blk['height']}.",
            "region": {"x": blk["x"], "y": blk["y"], "width": blk["width"], "height": blk["height"]},
        })

    dx = layout["estimatedGlobalShift"]["dx"]
    dy = layout["estimatedGlobalShift"]["dy"]
    if (abs(dx) > 0 or abs(dy) > 0) and layout["shiftExplainsEdgeDiff"]:
        shift_mag = max(abs(dx), abs(dy))
        defects.append({
            "dimension": "spacing",
            "severity": "minor" if shift_mag <= 2 else "major",
            "summary": f"Global layout/spacing shift detected (dx={dx}px, dy={dy}px).",
        })

    if typography["rowProfileCorrelation"] < 0.75 and abs(typography["textDensityDelta"]) > 0.02:
        defects.append({
            "dimension": "typography",
            "severity": "major",
            "summary": (
                f"Text/heading distribution differs (correlation={typography['rowProfileCorrelation']}, "
                f"densityDelta={typography['textDensityDelta']})."
            ),
        })

    if cropping["clippedEdges"]:
        defects.append({
            "dimension": "image_cropping",
            "severity": "minor" if abs(cropping["heightDelta"]) <= 8 and cropping["widthDelta"] == 0 else "major",
            "summary": f"Unmatched/clipped edges detected: {', '.join(cropping['clippedEdges'])}.",
        })

    raw_mae = float((comp_res or {}).get("metrics", {}).get("mae", np.mean(np.abs(ref_arr.astype(np.float64) - act_arr.astype(np.float64)))))
    if not defects and raw_mae > 0.0:
        if raw_mae <= 3.0 and color_bg["colorHistogramSimilarity"] >= 0.98:
            defects.append({
                "dimension": "rendering_noise",
                "severity": "harmless",
                "summary": "Minor subpixel/anti-aliasing rendering differences only; layout, color, and typography align.",
            })

    meaningful_count = sum(1 for d in defects if d["severity"] != "harmless")
    harmless_count = sum(1 for d in defects if d["severity"] == "harmless")

    return {
        "dimensions": {
            "layout": layout,
            "componentSizing": components,
            "typography": typography,
            "colorBackground": color_bg,
            "imageCropping": cropping,
        },
        "defects": defects,
        "meaningfulDefectCount": meaningful_count,
        "harmlessDiffCount": harmless_count,
        "assessment": (
            "meaningful_defects_detected"
            if meaningful_count > 0
            else ("harmless_rendering_differences" if harmless_count > 0 else "visually_aligned")
        ),
    }


def verify_responsive_consistency(
    reference_reports: list[dict[str, Any]],
) -> dict[str, Any]:
    """Evaluate cross-viewport responsive consistency across compared reference reports."""
    by_page: dict[str, list[dict[str, Any]]] = {}
    for rep in reference_reports:
        pid = str(rep.get("pageId") or "default")
        by_page.setdefault(pid, []).append(rep)

    pages: list[dict[str, Any]] = []
    issues: list[str] = []
    for pid, reps in by_page.items():
        viewports = [str(r.get("viewportState") or "desktop") for r in reps]
        compared = [r for r in reps if r.get("status") == "compared"]
        bg_themes = {
            "dark" if sum(r.get("multidimensional", {}).get("dimensions", {}).get("colorBackground", {}).get("actBackgroundRgb", [255, 255, 255])) / 3.0 < 128 else "light"
            for r in compared
            if r.get("multidimensional")
        }
        theme_consistent = len(bg_themes) <= 1
        if not theme_consistent:
            issues.append(f"Page '{pid}' has inconsistent background theme across viewports.")
        pages.append({
            "pageId": pid,
            "viewports": viewports,
            "comparedCount": len(compared),
            "themeConsistent": theme_consistent,
        })

    return {
        "pageCount": len(pages),
        "pages": pages,
        "consistent": len(issues) == 0,
        "issues": issues,
    }
