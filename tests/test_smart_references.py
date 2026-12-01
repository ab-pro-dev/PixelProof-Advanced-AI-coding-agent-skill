"""Tests for Phase 2 Smart Reference Management: grouping, overlap stitching, composite detection, and metadata validation."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image

from pixelproof_image.discover import discover_references
from pixelproof_image.manifest import validate_manifest
from pixelproof_image.stitch import detect_vertical_overlap, stitch_overlapping_images


def _textured_strip(width: int, height: int, y_offset: int) -> np.ndarray:
    """Create deterministic non-flat RGB gradient/stripes so overlap detection is unambiguous."""
    ys = (np.arange(height, dtype=np.int32) + y_offset)[:, None]
    xs = np.arange(width, dtype=np.int32)[None, :]
    r = ((ys * 7 + xs * 3) % 256).astype(np.uint8)
    g = ((ys * 13 + xs * 5) % 256).astype(np.uint8)
    b = ((ys * 19 + xs * 11) % 256).astype(np.uint8)
    return np.stack([r, g, b], axis=-1)


def test_section_grouping_and_visual_overlap_alignment(tmp_path: Path) -> None:
    refs_dir = tmp_path / "references"
    refs_dir.mkdir()

    # Full continuous 400x700 textured page split into 2 overlapping 400x400 viewport sections (100px overlap)
    full_arr = _textured_strip(400, 700, 0)
    sec1_path = refs_dir / "home-section-1.png"
    sec2_path = refs_dir / "home-section-2.png"
    Image.fromarray(full_arr[:400, :, :], mode="RGB").save(sec1_path)
    Image.fromarray(full_arr[300:700, :, :], mode="RGB").save(sec2_path)

    ov = detect_vertical_overlap(sec1_path, sec2_path)
    assert ov["matched"] is True
    assert ov["overlapPx"] == 100

    stitched_out = tmp_path / "stitched.png"
    stitched = stitch_overlapping_images([sec1_path, sec2_path], stitched_out)
    assert stitched["status"] == "stitched"
    assert stitched["size"] == {"width": 400, "height": 700}
    assert stitched["scrollOffsets"] == [0, 300]

    manifest_path = tmp_path / "references.json"
    disc = discover_references(refs_dir, manifest_path)
    assert disc["status"] == "discovered"
    refs = disc["manifest"]["references"]
    assert len(refs) == 2

    # Both sections belong to the same pageId and route "/", not two separate routes
    assert refs[0]["pageId"] == "home"
    assert refs[1]["pageId"] == "home"
    assert refs[0]["route"] == "/"
    assert refs[1]["route"] == "/"
    assert refs[0]["captureType"] == "section"
    assert refs[1]["captureType"] == "section"
    assert refs[0]["scrollY"] == 0
    assert refs[1]["scrollY"] == 300
    assert refs[0]["sectionOrder"] == 0
    assert refs[1]["sectionOrder"] == 1

    val = validate_manifest(manifest_path)
    assert val["status"] == "valid"


def test_stitch_refuses_when_no_reliable_overlap(tmp_path: Path) -> None:
    p1 = tmp_path / "a.png"
    p2 = tmp_path / "b.png"
    rng1 = np.random.default_rng(101)
    rng2 = np.random.default_rng(202)
    Image.fromarray(rng1.integers(0, 256, (300, 300, 3), dtype=np.uint8), mode="RGB").save(p1)
    Image.fromarray(rng2.integers(0, 256, (300, 300, 3), dtype=np.uint8), mode="RGB").save(p2)

    res = stitch_overlapping_images([p1, p2], tmp_path / "out.png")
    assert res["status"] == "failed"
    assert not (tmp_path / "out.png").exists()


def test_nested_folder_sections_without_overlap_report_uncertain_alignment(tmp_path: Path) -> None:
    pricing_dir = tmp_path / "references" / "pricing"
    pricing_dir.mkdir(parents=True)

    rng1 = np.random.default_rng(11)
    rng2 = np.random.default_rng(22)
    Image.fromarray(rng1.integers(0, 256, (300, 400, 3), dtype=np.uint8), mode="RGB").save(pricing_dir / "hero.png")
    Image.fromarray(rng2.integers(0, 256, (300, 400, 3), dtype=np.uint8), mode="RGB").save(pricing_dir / "faq.png")

    manifest_path = tmp_path / "references.json"
    disc = discover_references(tmp_path / "references", manifest_path)
    assert disc["status"] == "discovered"
    refs = disc["manifest"]["references"]
    assert all(r["route"] == "/pricing" and r["pageId"] == "pricing" for r in refs)
    assert len(disc["uncertainClassifications"]) >= 1
    assert "overlap" in disc["uncertainClassifications"][0]["reason"].lower()


def test_wide_composite_and_mixed_fullpage_plus_section_validation(tmp_path: Path) -> None:
    refs_dir = tmp_path / "references"
    refs_dir.mkdir()

    Image.new("RGB", (2600, 900), "white").save(refs_dir / "composite-all-pages.png")
    Image.new("RGB", (1280, 2400), "navy").save(refs_dir / "about.png")
    Image.new("RGB", (1280, 720), "teal").save(refs_dir / "home-section-1.png")

    manifest_path = tmp_path / "references.json"
    disc = discover_references(refs_dir, manifest_path)
    assert disc["status"] == "discovered"

    comp = next(r for r in disc["manifest"]["references"] if r["id"] == "composite-all-pages")
    assert comp["sourceKind"] == "composite"
    assert any(u["id"] == "composite-all-pages" for u in disc["uncertainClassifications"])

    val = validate_manifest(manifest_path)
    assert val["status"] == "valid"

    # Also verify optional Phase 2 metadata fields validate cleanly
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    data["references"][0].update({
        "parentId": "about",
        "anchor": "#team",
        "viewportState": "desktop",
        "confidence": "high",
        "cropRegion": {"x": 0, "y": 0, "width": 1280, "height": 720},
    })
    manifest_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    assert validate_manifest(manifest_path)["status"] == "valid"
