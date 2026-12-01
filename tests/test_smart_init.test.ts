import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { describe } from "node:test";

const cli = path.resolve("dist/src/cli/index.js");
const root = process.cwd();

function runCli(args: string[], cwd = root) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PYTHONPATH: root },
  });
  assert.equal(result.error, undefined);
  return { code: result.status, doc: JSON.parse(result.stdout) };
}

function createPng(dest: string, w: number, h: number, color = "navy") {
  const py = `from PIL import Image; Image.new('RGB', (${w}, ${h}), ${JSON.stringify(color)}).save(${JSON.stringify(dest)})`;
  const res = spawnSync("python", ["-c", py], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
}

function sha256(filePath: string) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

describe("PixelProof Smart Init", () => {
  test("auto-discovers project-root screenshots, skips assets, deduplicates SHA-256, moves originals, slices tall pages, and is idempotent", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-smart-root-"));

    const tallShot = path.join(dir, "Screenshot From 2026-12-01 10-00-00.png");
    const dupShot = path.join(dir, "zzz-duplicate-tall.png");
    const mobileShot = path.join(dir, "pricing_mobile@2x.png");
    const favicon = path.join(dir, "favicon.png");
    const smallIcon = path.join(dir, "badge-64.png");

    createPng(tallShot, 800, 2200, "teal");
    fs.copyFileSync(tallShot, dupShot);
    createPng(mobileShot, 780, 1688, "purple");
    createPng(favicon, 32, 32, "orange");
    createPng(smallIcon, 64, 64, "red");

    const origTallHash = sha256(tallShot);

    // 1. Dry-run previews everything without moving files
    const dry = runCli(["init", "--dir", dir, "--dry-run"]);
    assert.equal(dry.code, 0);
    assert.equal(dry.doc.status, "planned");
    assert.equal(dry.doc.plan.imports.length, 2);
    assert.equal(dry.doc.plan.duplicatesSkipped.length, 1);
    assert.equal(dry.doc.plan.skippedAssets.length, 2);
    assert.equal(dry.doc.plan.uncertainClassifications.length, 1);
    assert.ok(fs.existsSync(tallShot), "dry-run must not move root files");

    // 2. Apply with AI semantic classification for the generic screenshot
    const clsFile = path.join(dir, "cls.json");
    fs.writeFileSync(
      clsFile,
      JSON.stringify([
        {
          source: "Screenshot From 2026-12-01 10-00-00.png",
          targetName: "home-desktop.png",
          id: "home-desktop",
          route: "/",
          group: "home",
          confidence: "high",
        },
      ])
    );

    const initRes = runCli(["init", "--dir", dir, "--classifications", clsFile]);
    assert.equal(initRes.code, 0);
    assert.equal(initRes.doc.status, "created");
    assert.equal(initRes.doc.mode, "root_imported_and_discovered");
    assert.equal(initRes.doc.referenceCount, 2);
    assert.equal(initRes.doc.duplicatesSkipped.length, 1);
    assert.equal(initRes.doc.skippedAssets.length, 2);
    assert.equal(initRes.doc.groups.length, 1);
    assert.equal(initRes.doc.groups[0].name, "home");

    // Original moved into references/ with exact byte-for-byte quality preserved
    const movedTarget = path.join(dir, "references", "home-desktop.png");
    assert.ok(fs.existsSync(movedTarget));
    assert.equal(sha256(movedTarget), origTallHash);
    assert.equal(fs.existsSync(tallShot), false, "confirmed root screenshot should be moved, not duplicated");

    // Assets stayed untouched in root
    assert.ok(fs.existsSync(favicon));
    assert.ok(fs.existsSync(smallIcon));

    // Tall screenshot auto-tagged fullPage and sliced
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "references.json"), "utf8"));
    const homeRef = manifest.references.find((r: any) => r.id === "home-desktop");
    const pricingRef = manifest.references.find((r: any) => r.id === "pricing_mobile-2x");
    assert.equal(homeRef.route, "/");
    assert.equal(homeRef.captureType, "fullPage");
    assert.equal(pricingRef.route, "/pricing");
    assert.equal(pricingRef.captureType, "viewport");
    assert.equal(pricingRef.deviceScaleFactor, 2);
    assert.ok(initRes.doc.slices && initRes.doc.slices.totalSlices >= 2);

    // 3. Remove duplicate copy in root, verify re-running init is idempotent
    fs.unlinkSync(dupShot);
    fs.unlinkSync(clsFile);
    const second = runCli(["init", "--dir", dir]);
    assert.equal(second.code, 0);
    assert.equal(second.doc.status, "created");
    assert.equal(second.doc.mode, "already_initialized");
    assert.equal(second.doc.idempotent, true);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("rolls back moved project-root screenshots when discovery/python step fails", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-smart-rollback-"));
    const rootShot = path.join(dir, "about.png");
    createPng(rootShot, 400, 300, "crimson");
    const originalHash = sha256(rootShot);

    const failed = runCli(["init", "--dir", dir, "--python", "nonexistent-python-cmd-xyz"]);
    assert.equal(failed.code, 1);
    assert.equal(failed.doc.status, "failed");
    assert.equal(failed.doc.rolledBack, true);

    // Root file MUST be restored cleanly with original bytes intact
    assert.ok(fs.existsSync(rootShot), "moved screenshot must be restored on rollback");
    assert.equal(sha256(rootShot), originalHash);
    assert.equal(fs.existsSync(path.join(dir, "references.json")), false);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("prevents filename collisions for distinct images and reports uncertain generic filenames", () => {
    const extDir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-ext-"));
    const projDir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-collision-"));

    const first = path.join(extDir, "Screenshot 1.png");
    const second = path.join(projDir, "Screenshot 1.png");
    createPng(first, 400, 300, "blue");
    createPng(second, 400, 300, "green");

    const r1 = runCli(["init", first, "--dir", projDir]);
    assert.equal(r1.code, 0);
    assert.equal(r1.doc.uncertainClassifications.length, 1);

    const r2 = runCli(["init", "--dir", projDir]);
    assert.equal(r2.code, 0);
    assert.ok(fs.existsSync(path.join(projDir, "references", "screenshot-1.png")));
    assert.ok(fs.existsSync(path.join(projDir, "references", "screenshot-1-2.png")));
    assert.equal(r2.doc.referenceCount, 2);

    fs.rmSync(extDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  });
});
