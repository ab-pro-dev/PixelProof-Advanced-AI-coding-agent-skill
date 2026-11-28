import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { after, before, describe } from "node:test";

const cli = path.resolve("dist/src/cli/index.js");
const root = process.cwd();

function runCli(args: string[], cwd = root): Promise<{ code: number; doc: any }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, PYTHONPATH: root },
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      try {
        resolve({ code: code ?? 0, doc: JSON.parse(stdout) });
      } catch (err) {
        reject(new Error(`Failed to parse CLI output (${code}): ${stdout}\n${stderr}\n${err}`));
      }
    });
  });
}

describe("pixelproof check unified workflow", () => {
  let server: http.Server;
  let baseUrl: string;
  let currentColor = "blue";
  let closedPort: number;

  before(async () => {
    server = http.createServer((req, res) => {
      const heightCss = req.url === "/pricing" ? "height:2200px;" : "";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html><html><body style="margin:0;${heightCss}background:${currentColor};"></body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const dummy = http.createServer();
    await new Promise<void>((resolve) => {
      dummy.listen(0, "127.0.0.1", () => {
        const dAddr = dummy.address();
        assert.ok(dAddr && typeof dAddr === "object");
        closedPort = dAddr.port;
        dummy.close(() => resolve());
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("runs capture + iterate --regions + progress and writes valid run_summary.json across two iterations", async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-check-"));
    const refPng = path.join(dir, "references", "home.png");
    fs.mkdirSync(path.dirname(refPng), { recursive: true });

    const py = `from PIL import Image; Image.new('RGB', (120, 80), 'red').save(${JSON.stringify(refPng)})`;
    assert.equal(spawnSync("python", ["-c", py]).status, 0);

    const manifestPath = path.join(dir, "references.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        version: 1,
        project: { name: "check-demo", baseUrl },
        references: [{
          id: "home",
          route: "/",
          captureType: "viewport",
          viewport: { width: 120, height: 80 },
          image: "references/home.png",
        }],
      })
    );

    const outDir = path.join(dir, ".pixelproof");

    // Iteration 1: blue actual vs red reference -> differs
    currentColor = "blue";
    const run1 = await runCli(["check", "--manifest", manifestPath, "--out", outDir]);
    assert.equal(run1.code, 0);
    assert.equal(run1.doc.status, "checked");
    assert.equal(run1.doc.iteration, 1);
    assert.equal(run1.doc.capture.captured, 1);
    assert.ok(run1.doc.references[0].differingPixels > 0);
    assert.ok(run1.doc.references[0].topRegions.length > 0);
    assert.ok(fs.existsSync(run1.doc.summaryPath));

    // Confirm pixelproof report can consume generated run_summary.json immediately
    const rep = await runCli(["report", "--summary", run1.doc.summaryPath, "--out", outDir, "--overwrite"]);
    assert.equal(rep.code, 0);

    // Iteration 2: fix color to red -> 0 differingPixels -> stopReason = no_differences
    currentColor = "red";
    const run2 = await runCli(["check", "--manifest", manifestPath, "--out", outDir]);
    assert.equal(run2.code, 0);
    assert.equal(run2.doc.iteration, 2);
    assert.equal(run2.doc.references[0].differingPixels, 0);
    assert.equal(run2.doc.progress.stopReason, "no_differences");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("halts without consuming an iteration when dev server is unreachable", async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-check-down-"));
    const refPng = path.join(dir, "references", "home.png");
    fs.mkdirSync(path.dirname(refPng), { recursive: true });
    const py = `from PIL import Image; Image.new('RGB', (120, 80), 'red').save(${JSON.stringify(refPng)})`;
    assert.equal(spawnSync("python", ["-c", py]).status, 0);

    const manifestPath = path.join(dir, "references.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        version: 1,
        project: { baseUrl: `http://127.0.0.1:${closedPort}` },
        references: [{
          id: "home",
          route: "/",
          captureType: "viewport",
          viewport: { width: 120, height: 80 },
          image: "references/home.png",
        }],
      })
    );

    const outDir = path.join(dir, ".pixelproof");
    const res = await runCli(["check", "--manifest", manifestPath, "--out", outDir]);
    assert.equal(res.code, 1);
    assert.equal(res.doc.status, "failed");
    assert.equal(res.doc.error.code, "navigation_failed");
    assert.equal(fs.existsSync(path.join(outDir, "state", "iterations.json")), false);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("auto-syncs empty init starter manifest when screenshot dropped in references/ later", async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-check-autosync-"));
    const initRes = await runCli(["init", "--dir", dir]);
    assert.equal(initRes.code, 0);

    // Owner drops a tall full-page screenshot into references/ AFTER running /pixelproof init
    const pricingPng = path.join(dir, "references", "pricing.png");
    const py = `from PIL import Image; Image.new('RGB', (400, 2200), 'blue').save(${JSON.stringify(pricingPng)})`;
    assert.equal(spawnSync("python", ["-c", py]).status, 0);

    currentColor = "blue";
    const manifestPath = path.join(dir, "references.json");
    const outDir = path.join(dir, ".pixelproof");
    const checkRes = await runCli([
      "check",
      "--manifest",
      manifestPath,
      "--base-url",
      baseUrl,
      "--out",
      outDir,
    ]);
    assert.equal(checkRes.code, 0);
    assert.equal(checkRes.doc.autoDiscovered, true);
    assert.equal(checkRes.doc.baseUrlSource, "flag");
    assert.equal(checkRes.doc.references[0].id, "pricing");

    const updatedManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.equal(updatedManifest.references[0].captureType, "fullPage");
    assert.equal(updatedManifest.references[0].image, "references/pricing.png");
    assert.ok(fs.existsSync(path.join(outDir, "slices", "pricing-slice-01.png")));

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
