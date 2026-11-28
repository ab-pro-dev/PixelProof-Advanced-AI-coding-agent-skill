"""Unit tests for pixelproof_image.discover."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image
import pytest

from pixelproof_image.discover import discover_references


def test_discover_creates_valid_manifest_with_route_and_2x_inference(tmp_path: Path):
    refs = tmp_path / "references"
    refs.mkdir()
    Image.new("RGB", (1280, 720), "white").save(refs / "home-desktop.png")
    Image.new("RGB", (780, 1688), "blue").save(refs / "dashboard_mobile@2x.png")
    Image.new("RGB", (800, 600), "green").save(refs / "pricing.png")

    manifest_path = tmp_path / "references.json"
    res = discover_references(refs, manifest_path, base_url="http://127.0.0.1:5173")

    assert res["status"] == "discovered"
    assert res["referenceCount"] == 3
    entries = {r["id"]: r for r in res["manifest"]["references"]}

    assert entries["home-desktop"]["route"] == "/"
    assert entries["home-desktop"]["viewport"] == {"width": 1280, "height": 720}
    assert "deviceScaleFactor" not in entries["home-desktop"]

    assert entries["dashboard_mobile-2x"]["route"] == "/dashboard"
    assert entries["dashboard_mobile-2x"]["deviceScaleFactor"] == 2
    assert entries["dashboard_mobile-2x"]["viewport"] == {"width": 390, "height": 844}

    assert entries["pricing"]["route"] == "/pricing"
    assert entries["pricing"]["viewport"] == {"width": 800, "height": 600}

    written = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert written["project"]["baseUrl"] == "http://127.0.0.1:5173"
    assert len(written["references"]) == 3


def test_discover_refuses_overwrite_unless_flagged(tmp_path: Path):
    refs = tmp_path / "references"
    refs.mkdir()
    Image.new("RGB", (100, 100), "white").save(refs / "home.png")
    manifest_path = tmp_path / "references.json"
    manifest_path.write_text("existing", encoding="utf-8")

    refused = discover_references(refs, manifest_path)
    assert refused["status"] == "failed"
    assert refused["error"]["code"] == "output_exists"
    assert manifest_path.read_text(encoding="utf-8") == "existing"

    overwritten = discover_references(refs, manifest_path, overwrite=True)
    assert overwritten["status"] == "discovered"
    assert json.loads(manifest_path.read_text(encoding="utf-8"))["version"] == 1


def test_discover_rejects_empty_dir_and_symlinks(tmp_path: Path):
    empty_refs = tmp_path / "references"
    empty_refs.mkdir()
    empty_res = discover_references(empty_refs, tmp_path / "references.json")
    assert empty_res["status"] == "failed"
    assert empty_res["error"]["code"] == "no_references"

    outside = tmp_path / "outside.png"
    Image.new("RGB", (50, 50), "red").save(outside)
    sym_img = empty_refs / "evil.png"
    sym_img.symlink_to(outside)

    sym_res = discover_references(empty_refs, tmp_path / "references.json")
    assert sym_res["status"] == "failed"
    assert sym_res["error"]["code"] == "path_escape"
