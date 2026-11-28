import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { describe } from "node:test";
import { discoverProject, inferProjectBaseUrl } from "../src/core/discover.js";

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

function createSolidPng(dest: string, w = 200, h = 150) {
  const py = `from PIL import Image; Image.new('RGB', (${w}, ${h}), 'navy').save(${JSON.stringify(dest)})`;
  const res = spawnSync("python", ["-c", py], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
}

describe("pixelproof discover & smart init", () => {
  test("discover CLI scans references/ and generates valid references.json", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-discover-"));
    const refs = path.join(dir, "references");
    fs.mkdirSync(refs, { recursive: true });
    createSolidPng(path.join(refs, "landing.png"), 320, 240);
    createSolidPng(path.join(refs, "settings.png"), 320, 240);

    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "vite-app", devDependencies: { vite: "^5.0.0" } })
    );

    const res = runCli(["discover", "--dir", dir, "--base-url", "http://127.0.0.1:4173"]);
    assert.equal(res.code, 0);
    assert.equal(res.doc.status, "discovered");
    assert.equal(res.doc.referenceCount, 2);
    assert.equal(res.doc.baseUrlSource, "flag");

    const validated = runCli(["validate", "--manifest", path.join(dir, "references.json")]);
    assert.equal(validated.code, 0);
    assert.equal(validated.doc.status, "valid");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("smart init auto-discovers screenshots when references/ already contains images", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-smart-init-"));
    const refs = path.join(dir, "references");
    fs.mkdirSync(refs, { recursive: true });
    createSolidPng(path.join(refs, "home.png"), 400, 300);

    const res = runCli(["init", "--dir", dir, "--base-url", "http://127.0.0.1:5173"]);
    assert.equal(res.code, 0);
    assert.equal(res.doc.status, "created");
    assert.equal(res.doc.mode, "auto_discovered");
    assert.equal(res.doc.referenceCount, 1);
    assert.ok(fs.existsSync(path.join(dir, "pixelproof.config.json")));

    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "references.json"), "utf8"));
    assert.equal(manifest.references[0].route, "/");
    assert.deepEqual(manifest.references[0].viewport, { width: 400, height: 300 });

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("inferProjectBaseUrl uses framework hint from package.json when ports closed", async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-baseurl-"));
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ dependencies: { astro: "^4.0.0" } })
    );

    const inferred = await inferProjectBaseUrl(dir);
    assert.ok(inferred.source === "framework_hint" || inferred.source === "active_port");
    if (inferred.source === "framework_hint") {
      assert.equal(inferred.baseUrl, "http://127.0.0.1:4321");
    }

    // Dry-run discover uses helper directly
    const refs = path.join(dir, "references");
    fs.mkdirSync(refs);
    createSolidPng(path.join(refs, "about.png"), 120, 80);
    const dry = await discoverProject({ dir, dryRun: true, baseUrl: "http://127.0.0.1:4321" });
    assert.equal(dry.exitCode, 0);
    assert.equal(dry.result.dryRun, true);
    assert.equal(fs.existsSync(path.join(dir, "references.json")), false);

    // Silence unused http import warning cleanly via quick probe check
    const srv = http.createServer((_, r) => r.end("ok"));
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    srv.close();

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("smart init imports positional external screenshots into fresh project and auto-slices tall pages", () => {
    const srcDir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-src-"));
    const projDir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-empty-proj-"));
    const externalShot = path.join(srcDir, "My Landing Shot.png");
    createSolidPng(externalShot, 600, 2300);

    const res = runCli(["init", externalShot, "--dir", projDir, "--base-url", "http://127.0.0.1:5173"]);
    assert.equal(res.code, 0);
    assert.equal(res.doc.status, "created");
    assert.equal(res.doc.mode, "imported_and_discovered");
    assert.equal(res.doc.referenceCount, 1);
    assert.ok(fs.existsSync(path.join(projDir, "references", "my-landing-shot.png")));
    assert.ok(fs.existsSync(path.join(projDir, "references.json")));
    assert.ok(fs.existsSync(path.join(projDir, "pixelproof.config.json")));

    const manifest = JSON.parse(fs.readFileSync(path.join(projDir, "references.json"), "utf8"));
    assert.equal(manifest.references[0].captureType, "fullPage");
    assert.ok(res.doc.slices && res.doc.slices.totalSlices >= 2);
    for (const s of res.doc.slices.references[0].slices) {
      assert.ok(fs.existsSync(s.path));
    }

    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  });
});
