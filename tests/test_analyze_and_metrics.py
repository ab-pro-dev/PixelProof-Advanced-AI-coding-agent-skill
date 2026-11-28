"""Tests for pixelproof analyze, --tolerance, --ssim, and fullPage/selector manifest validation."""

from __future__ import annotations

import json
from pathlib import Path

import jsonschema
import numpy as np
from PIL import Image, ImageDraw
import pytest

from pixelproof_image.analyze import analyze_image, analyze_manifest, format_analysis_markdown
from pixelproof_image.compare import compare_images, compute_ssim
from pixelproof_image.manifest import validate_manifest
from pixelproof_image.report import run_comparison


def test_analyze_extracts_theme_palette_bands_and_markdown(tmp_path: Path):
    img = Image.new("RGB", (200, 180), "#0f172a")
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, 199, 39], fill="#1e293b")      # header band (40px)
    draw.rectangle([20, 60, 179, 130], fill="#38bdf8")    # accent block
    img_path = tmp_path / "home.png"
    img.save(img_path)

    res = analyze_image(img_path)
    assert res["status"] == "analyzed"
    assert res["theme"] == "dark"
    assert res["backgroundColor"] in {"#1e293b", "#0f172a"}
    hexes = {s["hex"] for s in res["palette"]}
    assert "#0f172a" in hexes
    assert "#38bdf8" in hexes
    assert len(res["layoutBands"]) >= 2
    assert res["layoutBands"][0]["likelyRole"] == "header"

    md = format_analysis_markdown(res)
    assert "Extracted Design Tokens" in md
    assert "#38bdf8" in md

    manifest_path = tmp_path / "references.json"
    manifest_path.write_text(
        json.dumps({
            "version": 1,
            "project": {"name": "tok-app", "baseUrl": "http://127.0.0.1:3000"},
            "references": [{
                "id": "home",
                "route": "/",
                "captureType": "viewport",
                "viewport": {"width": 200, "height": 180},
                "image": "home.png",
            }],
        }),
        encoding="utf-8",
    )
    m_res = analyze_manifest(manifest_path)
    assert m_res["status"] == "analyzed"
    assert m_res["referenceCount"] == 1
    assert m_res["references"][0]["id"] == "home"


def test_ssim_and_tolerance_behavior(tmp_path: Path):
    ref_arr = np.full((32, 32, 3), 100, dtype=np.uint8)
    act_arr = np.full((32, 32, 3), 103, dtype=np.uint8)  # subtle delta of 3 per channel

    assert compute_ssim(ref_arr, ref_arr) == pytest.approx(1.0)
    near_ssim = compute_ssim(ref_arr, act_arr)
    assert 0.99 < near_ssim < 1.0

    ref_p = tmp_path / "ref.png"
    act_p = tmp_path / "act.png"
    Image.fromarray(ref_arr).save(ref_p)
    Image.fromarray(act_arr).save(act_p)

    # Strict compare catches all 1024 pixels; tolerance=4 masks them cleanly
    strict = run_comparison("s1", ref_p, act_p, tmp_path / "strict", regions=True, ssim=True)
    assert strict["differingPixels"] == 1024
    assert strict["metrics"]["ssim"] == pytest.approx(near_ssim)
    assert len(strict["regions"]["ranking"]) == 16

    tolerant = run_comparison("t1", ref_p, act_p, tmp_path / "tol", regions=True, tolerance=4, ssim=True)
    assert tolerant["differingPixels"] == 0
    assert tolerant["tolerance"] == 4
    assert tolerant["metrics"]["mae"] == pytest.approx(3.0)
    assert tolerant["regions"]["ranking"] == []

    bad_tol = run_comparison("bad", ref_p, act_p, tmp_path / "bad", tolerance=999)
    assert bad_tol["status"] == "failed"
    assert bad_tol["error"]["code"] == "invalid_tolerance"


def test_manifest_accepts_fullpage_and_selector_capture_types(tmp_path: Path):
    Image.new("RGB", (320, 900), "white").save(tmp_path / "tall.png")
    Image.new("RGB", (180, 90), "gray").save(tmp_path / "card.png")

    manifest_data = {
        "version": 1,
        "project": {"baseUrl": "http://127.0.0.1:3000"},
        "references": [
            {
                "id": "tall-home",
                "route": "/",
                "captureType": "fullPage",
                "viewport": {"width": 320, "height": 200},
                "image": "tall.png",
            },
            {
                "id": "hero-card",
                "route": "/",
                "captureType": "selector",
                "selector": "#hero-card",
                "viewport": {"width": 320, "height": 200},
                "image": "card.png",
            },
        ],
    }

    schema = json.loads(Path("schemas/references.schema.json").read_text(encoding="utf-8"))
    jsonschema.validate(manifest_data, schema)

    mp = tmp_path / "references.json"
    mp.write_text(json.dumps(manifest_data), encoding="utf-8")
    res = validate_manifest(mp)
    assert res["status"] == "valid"
    assert res["references"][0]["captureType"] == "fullPage"
    assert res["references"][1]["captureType"] == "selector"
    assert res["references"][1]["selector"] == "#hero-card"

    # Missing selector for captureType=selector is rejected cleanly
    bad_manifest = dict(manifest_data)
    bad_manifest["references"] = [{
        "id": "broken-sel",
        "route": "/",
        "captureType": "selector",
        "viewport": {"width": 320, "height": 200},
        "image": "card.png",
    }]
    bad_mp = tmp_path / "bad.json"
    bad_mp.write_text(json.dumps(bad_manifest), encoding="utf-8")
    bad_res = validate_manifest(bad_mp)
    assert bad_res["status"] == "invalid"
    assert any(e["code"] == "selector_missing" for e in bad_res["errors"])
