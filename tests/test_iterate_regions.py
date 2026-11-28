"""Unit test for Python iterate --regions output."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys

from PIL import Image, ImageDraw


def test_iterate_with_regions_outputs_top_regions_and_artifacts(tmp_path: Path):
    refs_dir = tmp_path / "references"
    actual_dir = tmp_path / "actual"
    out_dir = tmp_path / "out"
    refs_dir.mkdir()
    actual_dir.mkdir()

    ref_img = Image.new("RGB", (80, 80), "white")
    act_img = Image.new("RGB", (80, 80), "white")
    draw = ImageDraw.Draw(act_img)
    draw.rectangle([0, 0, 19, 19], fill="red")  # top-left quadrant (row 0, col 0)

    ref_img.save(refs_dir / "home.png")
    act_img.save(actual_dir / "home.png")

    manifest_path = tmp_path / "references.json"
    manifest_path.write_text(
        json.dumps({
            "version": 1,
            "project": {"baseUrl": "http://127.0.0.1:3000"},
            "references": [{
                "id": "home",
                "route": "/",
                "captureType": "viewport",
                "viewport": {"width": 80, "height": 80},
                "image": "references/home.png",
            }],
        }),
        encoding="utf-8",
    )

    proc = subprocess.run(
        [
            sys.executable,
            "-m",
            "pixelproof_image.cli",
            "iterate",
            "--manifest",
            str(manifest_path),
            "--actual-dir",
            str(actual_dir),
            "--out",
            str(out_dir),
            "--regions",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    doc = json.loads(proc.stdout)
    assert doc["status"] == "recorded"
    ref_entry = doc["references"][0]
    assert "artifacts" in ref_entry
    assert len(ref_entry["topRegions"]) == 1
    top = ref_entry["topRegions"][0]
    assert top["row"] == 0
    assert top["col"] == 0
    assert top["bounds"] == {"x": 0, "y": 0, "width": 20, "height": 20}
    assert top["differingPixels"] == 400
