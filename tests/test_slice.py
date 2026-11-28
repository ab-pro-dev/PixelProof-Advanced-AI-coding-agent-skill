"""Tests for tall screenshot auto-fullPage detection and pixelproof_image.slice."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw

from pixelproof_image.discover import discover_references
from pixelproof_image.slice import slice_image, slice_manifest


def test_discover_tags_tall_desktop_as_fullpage_and_preserves_mobile_viewport(tmp_path: Path):
    refs = tmp_path / "references"
    refs.mkdir()
    Image.new("RGB", (1280, 3200), "white").save(refs / "home.png")
    Image.new("RGB", (780, 1688), "blue").save(refs / "pricing_mobile@2x.png")

    mp = tmp_path / "references.json"
    res = discover_references(refs, mp)
    assert res["status"] == "discovered"

    entries = {r["id"]: r for r in res["manifest"]["references"]}
    assert entries["home"]["captureType"] == "fullPage"
    assert entries["home"]["viewport"] == {"width": 1280, "height": 900}

    assert entries["pricing_mobile-2x"]["captureType"] == "viewport"
    assert entries["pricing_mobile-2x"]["viewport"] == {"width": 390, "height": 844}


def test_slice_image_and_slice_manifest_crop_overlapping_strips(tmp_path: Path):
    refs = tmp_path / "references"
    refs.mkdir()
    tall_img = Image.new("RGB", (400, 2200), "white")
    draw = ImageDraw.Draw(tall_img)
    draw.rectangle([0, 0, 399, 999], fill="navy")
    draw.rectangle([0, 1000, 399, 2199], fill="teal")
    tall_img.save(refs / "long.png")
    Image.new("RGB", (400, 300), "gray").save(refs / "short.png")

    out_dir = tmp_path / "slices"
    res = slice_image(refs / "long.png", out_dir, slice_height=1000, overlap=100)
    assert res["status"] == "sliced"
    assert res["sliceCount"] == 3
    assert [s["y"] for s in res["slices"]] == [0, 900, 1800]
    assert [s["height"] for s in res["slices"]] == [1000, 1000, 400]
    for s in res["slices"]:
        assert Path(s["path"]).is_file()

    # Without overwrite -> output_exists
    refused = slice_image(refs / "long.png", out_dir, slice_height=1000, overlap=100)
    assert refused["status"] == "failed"
    assert refused["error"]["code"] == "output_exists"

    # slice_manifest skips short.png cleanly and slices long.png with overwrite=True
    mp = tmp_path / "references.json"
    discover_references(refs, mp)
    m_res = slice_manifest(mp, out_dir, slice_height=1000, overlap=100, overwrite=True)
    assert m_res["status"] == "sliced"
    assert m_res["totalSlices"] == 3
    by_id = {r["id"]: r for r in m_res["references"]}
    assert by_id["short"]["status"] == "skipped"
    assert by_id["long"]["sliceCount"] == 3
