"""Unit & integration tests for PixelProof Core Redesign Phases 2-5 (Python)."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from pixelproof_image.analyze import analyze_image
from pixelproof_image.compare import compare_images
from pixelproof_image.discover import discover_references
from pixelproof_image.iteration import record_iteration
from pixelproof_image.multidimensional import evaluate_multidimensional, verify_responsive_consistency
from pixelproof_image.report import run_comparison


def test_phase2_minor_height_overlap_and_strict_mode(tmp_path: Path):
    ref_path = tmp_path / "ref.png"
    act_path = tmp_path / "act.png"
    Image.new("RGB", (1280, 2000), (20, 30, 40)).save(ref_path)
    Image.new("RGB", (1280, 2001), (20, 30, 40)).save(act_path)

    # Auto mode handles 1px fullPage height drift via overlap comparison
    res_auto = compare_images(ref_path, act_path)
    assert res_auto["status"] == "compared"
    assert res_auto["dimensionComparison"]["mode"] == "overlap"
    assert res_auto["dimensionComparison"]["isMinorVariation"] is True
    assert res_auto["dimensionComparison"]["heightDelta"] == 1
    assert res_auto["dimensionAdjustedMetrics"]["overlapMae"] == 0.0
    assert len(res_auto["dimensionComparison"]["unmatchedRegions"]) == 1

    # Strict mode still rejects 1px difference
    res_strict = compare_images(ref_path, act_path, dimension_mode="strict")
    assert res_strict["status"] == "failed"
    assert res_strict["error"]["code"] == "dimension_mismatch"

    # Full run_comparison generates artifacts without crashing on 1px height drift
    rep = run_comparison("tall-page", ref_path, act_path, tmp_path / "out", overwrite=True)
    assert rep["status"] == "compared"
    assert (tmp_path / "out" / "comparison" / "tall-page-diff.png").exists()


def test_phase2_rgba_dark_background_compositing(tmp_path: Path):
    ref_path = tmp_path / "dark_ref.png"
    act_path = tmp_path / "rgba_act.png"
    Image.new("RGB", (100, 100), (10, 10, 10)).save(ref_path)
    Image.new("RGBA", (100, 100), (10, 10, 10, 200)).save(act_path)

    res = compare_images(ref_path, act_path)
    assert res["status"] == "compared"
    assert res["compositing"]["method"] == "inferred_reference_border"
    assert res["compositing"]["backgroundRgb"] == [10, 10, 10]
    assert res["metrics"]["mae"] == 0.0


def test_phase3_intelligent_reference_mapping(tmp_path: Path):
    # Single arbitrary filename defaults safely to '/'
    single_refs = tmp_path / "single" / "references"
    single_refs.mkdir(parents=True)
    Image.new("RGB", (1280, 800), "white").save(single_refs / "daniel-gidey.png")
    single_res = discover_references(single_refs, tmp_path / "single" / "references.json")
    assert single_res["status"] == "discovered"
    assert single_res["manifest"]["references"][0]["route"] == "/"
    assert single_res["manifest"]["references"][0]["routeInference"] == "single_root_default"

    # Multi-screenshot + responsive + semantic section mapping
    multi_refs = tmp_path / "multi" / "references"
    multi_refs.mkdir(parents=True)
    Image.new("RGB", (1280, 2400), "white").save(multi_refs / "home-desktop.png")
    Image.new("RGB", (390, 844), "white").save(multi_refs / "home-mobile.png")
    Image.new("RGB", (1280, 500), "white").save(multi_refs / "home-hero.png")

    multi_res = discover_references(multi_refs, tmp_path / "multi" / "references.json")
    assert multi_res["status"] == "discovered"
    by_id = {r["id"]: r for r in multi_res["manifest"]["references"]}
    assert by_id["home-mobile"]["parentId"] == "home-desktop"
    assert by_id["home-mobile"]["viewportState"] == "mobile"
    assert by_id["home-hero"]["sectionId"] == "hero"
    assert by_id["home-hero"]["parentId"] == "home-desktop"
    assert len(by_id["home-hero"]["suggestedSelectors"]) > 0
    assert len(multi_res["referenceMap"]) == 1
    assert multi_res["referenceMap"][0]["primaryReferenceId"] == "home-desktop"


def test_phase4_analyze_tall_accent_and_multicolumn_and_multidimensional(tmp_path: Path):
    # Baseline F-05 reproduction scenario: 1588x3000 tall page with 40x40 #ff5108 badge and 2 dark cards
    tall_path = tmp_path / "tall.png"
    img = Image.new("RGB", (1588, 3000), (250, 250, 248))
    draw = ImageDraw.Draw(img)
    draw.rectangle([100, 100, 140, 140], fill=(255, 81, 8))  # #ff5108 accent
    draw.rectangle([120, 900, 620, 1300], fill=(20, 30, 40))  # left card
    draw.rectangle([800, 900, 1300, 1300], fill=(20, 30, 40))  # right card
    img.save(tall_path)

    analysis = analyze_image(tall_path)
    assert analysis["status"] == "analyzed"
    assert len(analysis["layoutBands"]) >= 3

    # Multidimensional: missing CTA block is critical layout defect
    ref_arr = np.full((300, 400, 3), 255, dtype=np.uint8)
    ref_arr[200:260, 100:300, :] = [255, 81, 8]  # CTA block
    act_arr = np.full((300, 400, 3), 255, dtype=np.uint8)
    md_missing = evaluate_multidimensional(ref_arr, act_arr)
    assert md_missing["meaningfulDefectCount"] >= 1
    assert any(d["dimension"] == "layout" and d["severity"] == "critical" for d in md_missing["defects"])

    # Responsive consistency check
    rc = verify_responsive_consistency([
        {"pageId": "home", "viewportState": "desktop", "status": "compared", "multidimensional": md_missing},
        {"pageId": "home", "viewportState": "mobile", "status": "compared", "multidimensional": md_missing},
    ])
    assert rc["consistent"] is True
    assert rc["pages"][0]["comparedCount"] == 2


def test_phase5_best_iteration_protection(tmp_path: Path):
    out_dir = tmp_path / "out"
    (out_dir / "final").mkdir(parents=True)
    (out_dir / "comparison").mkdir(parents=True)
    state_dir = out_dir / "state"

    (out_dir / "final" / "home.png").write_bytes(b"iter1")
    (out_dir / "comparison" / "home-diff.png").write_bytes(b"diff1")
    it1 = record_iteration(
        state_dir,
        [{"referenceId": "home", "status": "compared", "metrics": {"mae": 1.0}, "differingPixels": 100}],
        out_dir=out_dir,
    )
    assert it1["bestComparison"]["isNewBest"] is True
    assert it1["bestComparison"]["bestIterationNumber"] == 1
    assert (out_dir / "best" / "final" / "home.png").read_bytes() == b"iter1"

    # Iteration 2 regresses -> best snapshot must NOT be overwritten
    (out_dir / "final" / "home.png").write_bytes(b"iter2-worse")
    it2 = record_iteration(
        state_dir,
        [{"referenceId": "home", "status": "compared", "metrics": {"mae": 5.0}, "differingPixels": 500}],
        out_dir=out_dir,
    )
    assert it2["bestComparison"]["isNewBest"] is False
    assert it2["bestComparison"]["regressedVsBest"] is True
    assert it2["bestComparison"]["bestIterationNumber"] == 1
    assert (out_dir / "best" / "final" / "home.png").read_bytes() == b"iter1"
    assert any(r["kind"] == "revert_regression" for r in it2["recommendations"])
