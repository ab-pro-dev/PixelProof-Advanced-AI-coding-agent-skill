import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { describe } from "node:test";
import { FOLLOW_UP_CATALOG, evaluateProjectFollowUps } from "../src/core/followups.js";

const cli = path.resolve("dist/src/cli/index.js");

function runCli(args: string[], cwd: string) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PYTHONPATH: process.cwd() },
  });
  assert.equal(result.error, undefined);
  return { code: result.status, doc: JSON.parse(result.stdout) };
}

function createPng(dest: string, w = 400, h = 300) {
  const py = `from PIL import Image; Image.new('RGB', (${w}, ${h}), 'navy').save(${JSON.stringify(dest)})`;
  assert.equal(spawnSync("python", ["-c", py]).status, 0);
}

describe("Phase 3 Standardized Suggested Follow-ups", () => {
  test("catalog defines all 11 standardized action IDs and never auto-executes", () => {
    const expectedIds = [
      "analyze_design",
      "build_website",
      "review_references",
      "fix_references",
      "review_design_spec",
      "inspect_project",
      "verify_implementation",
      "refine_implementation",
      "show_progress",
      "generate_report",
      "show_help",
    ];
    for (const id of expectedIds) {
      assert.ok(id in FOLLOW_UP_CATALOG, `Missing catalog action: ${id}`);
    }
  });

  test("post-init summary and follow-ups omit verify/refine when no implementation exists", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-followups-ready-"));
    createPng(path.join(dir, "home.png"), 1280, 720);

    const initRes = runCli(["init", "--dir", dir], dir);
    assert.equal(initRes.code, 0);
    assert.equal(initRes.doc.initSummary.projectState, "references_ready");
    assert.equal(initRes.doc.initSummary.discoveredCount, 1);
    assert.equal(initRes.doc.initSummary.importedCount, 1);
    assert.deepEqual(initRes.doc.initSummary.routes, ["/"]);
    assert.equal(initRes.doc.followUps.autoExecute, false);

    const ids = initRes.doc.followUps.actions.map((a: any) => a.id);
    assert.ok(ids.includes("analyze_design"));
    assert.ok(ids.includes("build_website"));
    assert.ok(ids.includes("show_help"));
    assert.equal(ids.includes("verify_implementation"), false);
    assert.equal(ids.includes("refine_implementation"), false);
    assert.match(initRes.doc.followUps.numberedText, /1\. \*\*Analyze design\*\*/);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("recommends refine_implementation instead of build_website when minor visual diffs remain", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-followups-refine-"));
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "App.tsx"), "export default function App() { return null; }");
    fs.writeFileSync(
      path.join(dir, "references.json"),
      JSON.stringify({
        version: 1,
        references: [{ id: "home", route: "/", captureType: "viewport", viewport: { width: 400, height: 300 }, image: "references/home.png" }],
      })
    );
    fs.mkdirSync(path.join(dir, ".pixelproof", "state"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".pixelproof", "state", "iterations.json"),
      JSON.stringify({
        iterations: [{ iteration: 1, references: [{ id: "home", differingPixels: 42 }] }],
        stopReason: null,
      })
    );
    fs.writeFileSync(path.join(dir, ".pixelproof", "state", "run_summary.json"), "{}");

    const ev = evaluateProjectFollowUps(dir);
    assert.equal(ev.summary.projectState, "needs_refinement");
    const ids = ev.followUps.actions.map((a) => a.id);
    assert.equal(ids[0], "refine_implementation");
    assert.ok(ids.includes("verify_implementation"));
    assert.ok(ids.includes("show_progress"));
    assert.ok(ids.includes("generate_report"));
    assert.equal(ids.includes("build_website"), false);
    assert.equal(ev.followUps.autoExecute, false);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("recommends generate_report when verified cleanly with zero diffs", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-followups-clean-"));
    fs.writeFileSync(path.join(dir, "index.html"), "<html></html>");
    fs.writeFileSync(
      path.join(dir, "references.json"),
      JSON.stringify({
        version: 1,
        references: [{ id: "home", route: "/", captureType: "viewport", viewport: { width: 400, height: 300 }, image: "references/home.png" }],
      })
    );
    fs.mkdirSync(path.join(dir, ".pixelproof", "state"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".pixelproof", "state", "iterations.json"),
      JSON.stringify({
        iterations: [{ iteration: 2, references: [{ id: "home", differingPixels: 0 }] }],
        stopReason: "no_differences",
      })
    );
    fs.writeFileSync(path.join(dir, ".pixelproof", "state", "run_summary.json"), "{}");

    const ev = evaluateProjectFollowUps(dir);
    assert.equal(ev.summary.projectState, "verified_clean");
    const ids = ev.followUps.actions.map((a) => a.id);
    assert.equal(ids[0], "generate_report");
    assert.equal(ids.includes("build_website"), false);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
