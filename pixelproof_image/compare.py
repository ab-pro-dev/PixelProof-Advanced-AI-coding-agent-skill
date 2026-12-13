"""PixelProof image loading, validation, compositing, and dimension-aware comparison.

Note on provisional choices:
- Status values "compared" and "failed" returned by compare_images are provisional;
  the complete report status vocabulary is flagged as an open architectural question
  (spec Q5 in Appendix A of docs/pixelproof-project-documentation.md).
- Transparency compositing supports configurable backgrounds ("auto", "white", "black",
  hex "#RRGGBB", or RGB tuple) and records compositing metadata alongside results.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, NamedTuple, Union

import numpy as np
from PIL import Image, ImageFile

from pixelproof_image.hints import make_error

# Ensure truncated images trigger errors rather than partial loading
ImageFile.LOAD_TRUNCATED_IMAGES = False

ALPHA_MODES = ("RGBA", "LA", "P")


class ImageSize(NamedTuple):
    """Image dimensions in pixels (width, height)."""

    width: int
    height: int


class ImageLoadError(Exception):
    """Raised when an image cannot be loaded or decoded."""

    def __init__(self, message: str, code: str):
        super().__init__(message)
        self.message = message
        self.code = code


def parse_background_color(
    background: Union[str, tuple[int, int, int], None],
    default: tuple[int, int, int] = (255, 255, 255),
) -> tuple[tuple[int, int, int], str]:
    """Parse a background color specification into an (R, G, B) tuple and label."""
    if background is None or background == "auto":
        return default, "auto"
    if isinstance(background, tuple) and len(background) == 3:
        rgb = (int(background[0]), int(background[1]), int(background[2]))
        return rgb, "explicit_rgb"
    if isinstance(background, str):
        val = background.strip().lower()
        if val == "white":
            return (255, 255, 255), "white"
        if val == "black":
            return (0, 0, 0), "black"
        if val.startswith("#") and len(val) == 7:
            try:
                r = int(val[1:3], 16)
                g = int(val[3:5], 16)
                b = int(val[5:7], 16)
                return (r, g, b), val
            except ValueError:
                pass
    raise ValueError(f"Unsupported background color specification: {background!r}")


def infer_border_rgb(path: Union[str, os.PathLike]) -> tuple[int, int, int] | None:
    """Infer dominant opaque border color from corner/edge pixels of an image."""
    try:
        with Image.open(Path(path)) as img:
            img.load()
            if img.mode in ALPHA_MODES:
                rgba = img.convert("RGBA")
                w, h = rgba.size
                pts = [(0, 0), (max(0, w - 1), 0), (0, max(0, h - 1)), (max(0, w - 1), max(0, h - 1))]
                opaque = [rgba.getpixel(p)[:3] for p in pts if rgba.getpixel(p)[3] >= 250]
                if not opaque:
                    return None
                arr = np.array(opaque, dtype=np.float64)
                med = np.median(arr, axis=0)
                return (int(round(med[0])), int(round(med[1])), int(round(med[2])))
            rgb = img.convert("RGB")
            w, h = rgb.size
            pts = [(0, 0), (max(0, w - 1), 0), (0, max(0, h - 1)), (max(0, w - 1), max(0, h - 1))]
            samples = [rgb.getpixel(p) for p in pts]
            arr = np.array(samples, dtype=np.float64)
            med = np.median(arr, axis=0)
            return (int(round(med[0])), int(round(med[1])), int(round(med[2])))
    except Exception:
        return None


def load_image(
    path: Union[str, os.PathLike],
    background: Union[str, tuple[int, int, int], None] = (255, 255, 255),
) -> tuple[np.ndarray, ImageSize, str]:
    """Fully decode an image from disk and return its RGB array, size, and mode.

    Args:
        path: Path to the image file.
        background: Background color used when compositing images with alpha channels.

    Returns:
        A tuple of (rgb_array, original_size, original_mode):
        - rgb_array: uint8 numpy array of shape (height, width, 3) in RGB order.
        - original_size: ImageSize namedtuple with (width, height).
        - original_mode: string mode of the original image (e.g. 'RGBA', 'RGB').

    Raises:
        ImageLoadError: with code 'missing_file' if path does not exist,
            or 'unreadable' if file is corrupted, truncated, or invalid.
    """
    path_obj = Path(path)
    if not path_obj.exists():
        raise ImageLoadError(f"File not found: {path}", code="missing_file")
    if path_obj.is_dir():
        raise ImageLoadError(f"Path is a directory: {path}", code="unreadable")

    bg_rgb, _ = parse_background_color(background)

    try:
        with Image.open(path_obj) as img:
            original_size = ImageSize(width=img.size[0], height=img.size[1])
            original_mode = img.mode

            # Fully decode pixel data so truncated or corrupted files are caught
            img.load()

            # Handle transparency: composite over configured background, then convert to RGB
            if original_mode in ALPHA_MODES:
                rgba_img = img.convert("RGBA")
                bg_layer = Image.new(
                    "RGBA",
                    (original_size.width, original_size.height),
                    (bg_rgb[0], bg_rgb[1], bg_rgb[2], 255),
                )
                composite = Image.alpha_composite(bg_layer, rgba_img)
                rgb_img = composite.convert("RGB")
            elif original_mode != "RGB":
                rgb_img = img.convert("RGB")
            else:
                rgb_img = img.copy()

            arr = np.array(rgb_img, dtype=np.uint8)
            return arr, original_size, original_mode
    except ImageLoadError:
        raise
    except FileNotFoundError as e:
        raise ImageLoadError(f"File not found: {path}", code="missing_file") from e
    except Exception as e:
        raise ImageLoadError(f"Unreadable image file {path}: {e}", code="unreadable") from e


def _box_mean_2d(arr: np.ndarray, k: int) -> np.ndarray:
    """Compute exact k x k valid sliding window mean using 2D integral image in float64."""
    h, w = arr.shape
    padded = np.zeros((h + 1, w + 1), dtype=np.float64)
    padded[1:, 1:] = np.cumsum(np.cumsum(arr, axis=0), axis=1)
    window_sum = padded[k:, k:] - padded[:-k, k:] - padded[k:, :-k] + padded[:-k, :-k]
    return window_sum / float(k * k)


def compute_ssim(ref_arr: np.ndarray, act_arr: np.ndarray, window_size: int = 8) -> float:
    """Compute deterministic luminance SSIM in [-1.0, 1.0] using pure NumPy."""
    if ref_arr.shape != act_arr.shape:
        raise ValueError(f"Array shapes must match: {ref_arr.shape} vs {act_arr.shape}")

    if np.array_equal(ref_arr, act_arr):
        return 1.0

    weights = np.array([0.299, 0.587, 0.114], dtype=np.float64)
    x = np.tensordot(ref_arr.astype(np.float64), weights, axes=([-1], [0]))
    y = np.tensordot(act_arr.astype(np.float64), weights, axes=([-1], [0]))

    c1 = (0.01 * 255.0) ** 2
    c2 = (0.03 * 255.0) ** 2

    h, w = x.shape
    if h < window_size or w < window_size:
        ux = float(np.mean(x))
        uy = float(np.mean(y))
        vx = float(np.var(x))
        vy = float(np.var(y))
        vxy = float(np.mean((x - ux) * (y - uy)))
        num = (2.0 * ux * uy + c1) * (2.0 * vxy + c2)
        den = (ux * ux + uy * uy + c1) * (vx + vy + c2)
        return float(max(-1.0, min(1.0, num / den))) if den != 0 else 1.0

    ux = _box_mean_2d(x, window_size)
    uy = _box_mean_2d(y, window_size)
    uxx = _box_mean_2d(x * x, window_size)
    uyy = _box_mean_2d(y * y, window_size)
    uxy = _box_mean_2d(x * y, window_size)

    vx = np.maximum(0.0, uxx - ux * ux)
    vy = np.maximum(0.0, uyy - uy * uy)
    vxy = uxy - ux * uy

    num = (2.0 * ux * uy + c1) * (2.0 * vxy + c2)
    den = (ux * ux + uy * uy + c1) * (vx + vy + c2)
    ssim_map = np.where(den != 0.0, num / den, 1.0)
    return float(max(-1.0, min(1.0, float(np.mean(ssim_map)))))


def resolve_compositing_background(
    reference_path: Union[str, os.PathLike],
    actual_path: Union[str, os.PathLike],
    background: Union[str, tuple[int, int, int], None] = "auto",
) -> tuple[tuple[int, int, int], str]:
    """Resolve the compositing background RGB color and method label."""
    if background is not None and background != "auto":
        return parse_background_color(background)

    inferred_ref = infer_border_rgb(reference_path)
    if inferred_ref is not None:
        return inferred_ref, "inferred_reference_border"

    inferred_act = infer_border_rgb(actual_path)
    if inferred_act is not None:
        return inferred_act, "inferred_actual_border"

    return (255, 255, 255), "default_white"


def is_minor_height_variation(ref_size: ImageSize, act_size: ImageSize) -> bool:
    """Return True when widths match and height delta is a minor full-page drift (<=5% or <=4px)."""
    if ref_size.width != act_size.width:
        return False
    if ref_size.height == act_size.height:
        return False
    min_h = min(ref_size.height, act_size.height)
    allowed = max(4, int(round(min_h * 0.05)))
    return abs(ref_size.height - act_size.height) <= allowed


def compare_images(
    reference_path: Union[str, os.PathLike],
    actual_path: Union[str, os.PathLike],
    ssim: bool = False,
    background: Union[str, tuple[int, int, int], None] = "auto",
    dimension_mode: str = "auto",
) -> dict[str, Any]:
    """Compare reference and actual images using Mean Absolute Error (MAE).

    Never stretches or distorts images. Supports strict exact-dimension checks
    as well as overlapping-region comparison for compatible height variations.
    """
    try:
        bg_rgb, bg_method = resolve_compositing_background(reference_path, actual_path, background)
    except ValueError as e:
        return {
            "status": "failed",
            "error": make_error("invalid_option", str(e)),
        }

    try:
        ref_arr, ref_size, ref_mode = load_image(reference_path, background=bg_rgb)
    except ImageLoadError as e:
        return {
            "status": "failed",
            "error": make_error(e.code, e.message),
        }

    try:
        act_arr, act_size, act_mode = load_image(actual_path, background=bg_rgb)
    except ImageLoadError as e:
        return {
            "status": "failed",
            "error": make_error(e.code, e.message),
        }

    ref_size_dict = {"width": ref_size.width, "height": ref_size.height}
    act_size_dict = {"width": act_size.width, "height": act_size.height}
    used_compositing = ref_mode in ALPHA_MODES or act_mode in ALPHA_MODES
    compositing_meta = {
        "method": bg_method if used_compositing else "none",
        "backgroundRgb": list(bg_rgb) if used_compositing else None,
        "referenceMode": ref_mode,
        "actualMode": act_mode,
    }

    width_delta = act_size.width - ref_size.width
    height_delta = act_size.height - ref_size.height

    if ref_size == act_size:
        diff = np.abs(ref_arr.astype(np.float64) - act_arr.astype(np.float64))
        mae = float(np.mean(diff))
        metrics: dict[str, float] = {"mae": mae}
        if ssim:
            metrics["ssim"] = compute_ssim(ref_arr, act_arr)
        return {
            "status": "compared",
            "referenceSize": ref_size_dict,
            "actualSize": act_size_dict,
            "metrics": metrics,
            "compositing": compositing_meta,
            "dimensionComparison": {
                "mode": "exact",
                "exactMatch": True,
                "widthDelta": 0,
                "heightDelta": 0,
            },
        }

    can_overlap = (
        dimension_mode == "overlap"
        or (dimension_mode == "auto" and is_minor_height_variation(ref_size, act_size))
    )

    if not can_overlap:
        return {
            "status": "failed",
            "error": make_error(
                "dimension_mismatch",
                (
                    f"Image dimensions do not match: reference is "
                    f"{ref_size.width}x{ref_size.height}, actual is "
                    f"{act_size.width}x{act_size.height}"
                ),
            ),
            "referenceSize": ref_size_dict,
            "actualSize": act_size_dict,
            "dimensionDelta": {
                "widthDelta": width_delta,
                "heightDelta": height_delta,
                "compatible": False,
                "reason": (
                    "Width mismatch prevents compatible overlap comparison"
                    if width_delta != 0
                    else "Height difference exceeds minor variation threshold (use dimension_mode='overlap' to inspect overlap)"
                ),
            },
            "compositing": compositing_meta,
        }

    overlap_w = min(ref_size.width, act_size.width)
    overlap_h = min(ref_size.height, act_size.height)
    ref_crop = ref_arr[:overlap_h, :overlap_w, :]
    act_crop = act_arr[:overlap_h, :overlap_w, :]

    diff = np.abs(ref_crop.astype(np.float64) - act_crop.astype(np.float64))
    overlap_mae = float(np.mean(diff))
    metrics = {"mae": overlap_mae}
    adjusted_metrics: dict[str, Any] = {
        "overlapMae": overlap_mae,
        "unmatchedAreaFraction": float(
            1.0
            - (overlap_w * overlap_h)
            / float(max(ref_size.width * ref_size.height, act_size.width * act_size.height))
        ),
    }
    if ssim:
        overlap_ssim = compute_ssim(ref_crop, act_crop)
        metrics["ssim"] = overlap_ssim
        adjusted_metrics["overlapSsim"] = overlap_ssim

    unmatched_regions: list[dict[str, Any]] = []
    if ref_size.height > overlap_h:
        unmatched_regions.append(
            {
                "source": "reference",
                "x": 0,
                "y": overlap_h,
                "width": ref_size.width,
                "height": ref_size.height - overlap_h,
                "reason": "missing_in_actual",
            }
        )
    if act_size.height > overlap_h:
        unmatched_regions.append(
            {
                "source": "actual",
                "x": 0,
                "y": overlap_h,
                "width": act_size.width,
                "height": act_size.height - overlap_h,
                "reason": "extra_in_actual",
            }
        )
    if ref_size.width > overlap_w:
        unmatched_regions.append(
            {
                "source": "reference",
                "x": overlap_w,
                "y": 0,
                "width": ref_size.width - overlap_w,
                "height": ref_size.height,
                "reason": "narrower_actual",
            }
        )
    if act_size.width > overlap_w:
        unmatched_regions.append(
            {
                "source": "actual",
                "x": overlap_w,
                "y": 0,
                "width": act_size.width - overlap_w,
                "height": act_size.height,
                "reason": "wider_actual",
            }
        )

    is_minor = is_minor_height_variation(ref_size, act_size)
    return {
        "status": "compared",
        "referenceSize": ref_size_dict,
        "actualSize": act_size_dict,
        "metrics": metrics,
        "dimensionAdjustedMetrics": adjusted_metrics,
        "compositing": compositing_meta,
        "dimensionComparison": {
            "mode": "overlap",
            "exactMatch": False,
            "isMinorVariation": is_minor,
            "widthDelta": width_delta,
            "heightDelta": height_delta,
            "overlapSize": {"width": overlap_w, "height": overlap_h},
            "unmatchedRegions": unmatched_regions,
        },
    }
