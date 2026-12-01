import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { after, before, describe } from "node:test";
import { prepareBuildSession } from "../src/core/build-config.js";
import { evaluateProjectFollowUps } from "../src/core/followups.js";
import { installSkill } from "../src/core/install-skill.js";

const cli = path.resolve("dist/src/cli/index.js");
const root = process.cwd();

function runCliAsync(args: string[], cwd: string): Promise<{ code: number; doc: any }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, PYTHONPATH: root },
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (c) => (stdout += c));
    proc.stderr.on("data", (c) => (stderr += c));
    proc.on("error", reject);
    proc.on("close", (code) => {
      try {
        resolve({ code: code ?? 0, doc: JSON.parse(stdout) });
      } catch (err) {
        reject(new Error(`Parse failed (${code}): ${stdout}\n${stderr}\n${err}`));
      }
    });
  });
}

describe("Phase 5 Complete 15-Step End-to-End Workflow & Cross-Agent Handover", () => {
  let server: http.Server;
  let baseUrl: string;
  let homeColor = "rgb(255,0,0)";

  before(async () => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      if (req.url === "/pricing") {
        res.end(`<!DOCTYPE html><html><body style="margin:0;">
          <div style="height:260px;background:rgb(0,128,0);"></div>
          <div style="height:280px;background:rgb(0,0,255);"></div>
        </body></html>`);
        return;
      }
      res.end(`<!DOCTYPE html><html><body style="margin:0;height:2000px;background:${homeColor};"></body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("executes full 15-step workflow from empty folder to final report", async () => {
    // 1. Create empty project folder
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-phase5-e2e-"));

    // 2. Drop screenshots directly into project root (tall home + 2 overlapping pricing sections)
    const pyGen = `
from PIL import Image
Image.new("RGB", (600, 2000), (0, 0, 255)).save(${JSON.stringify(path.join(dir, "Screenshot From 2026-12-01.png"))})
full_pricing = Image.new("RGB", (400, 540), (0, 128, 0))
for y in range(260, 540):
    for x in range(400):
        full_pricing.putpixel((x, y), (0, 0, 255))
# Paint a non-flat band inside overlap zone (y=230..290) so overlap detection matches deterministically
for y in range(240, 290):
    for x in range(400):
        full_pricing.putpixel((x, y), ((x * 5 + y * 9) % 256, 40, 180))
full_pricing.crop((0, 0, 400, 300)).save(${JSON.stringify(path.join(dir, "pricing-section-1.png"))})
full_pricing.crop((0, 240, 400, 540)).save(${JSON.stringify(path.join(dir, "pricing-section-2.png"))})
`;
    assert.equal(spawnSync(".venv/bin/python", ["-c", pyGen]).status, 0);

    // 3. Dry-run /pixelproof init
    const dryInit = await runCliAsync(["init", "--dir", dir, "--dry-run"], dir);
    assert.equal(dryInit.code, 0);
    assert.equal(dryInit.doc.status, "planned");
    assert.equal(dryInit.doc.followUps.autoExecute, false);

    // 4-6. Apply /pixelproof init with semantic classification for generic screenshot
    const clsPath = path.join(dir, "cls.json");
    fs.writeFileSync(
      clsPath,
      JSON.stringify([
        {
          source: "Screenshot From 2026-12-01.png",
          targetName: "home-desktop.png",
          id: "home-desktop",
          route: "/",
          group: "home",
          confidence: "high",
        },
      ])
    );
    const initRes = await runCliAsync(["init", "--dir", dir, "--classifications", clsPath, "--base-url", baseUrl], dir);
    assert.equal(initRes.code, 0);
    assert.equal(initRes.doc.status, "created");
    assert.equal(initRes.doc.referenceCount, 3);
    assert.ok(fs.existsSync(path.join(dir, ".pixelproof", "slices", "home-desktop-slice-01.png")));
    assert.equal(initRes.doc.initSummary.projectState, "references_ready");
    assert.ok(initRes.doc.initSummary.routes.includes("/"));
    assert.ok(initRes.doc.initSummary.routes.includes("/pricing"));

    // Verify section alignment via visual overlap on pricing-section-2 (scrollY === 240)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "references.json"), "utf8"));
    const p2 = manifest.references.find((r: any) => r.id === "pricing-section-2");
    assert.equal(p2.route, "/pricing");
    assert.equal(p2.captureType, "section");
    assert.equal(p2.scrollY, 240);

    // Fix pricing-section-1/2 reference colors? Actually let's keep home-desktop focus or test capture on / + /pricing
    // 7. Analyze reference designs
    const analyzeRes = await runCliAsync(["analyze", "--manifest", path.join(dir, "references.json"), "--markdown"], dir);
    assert.equal(analyzeRes.code, 0);
    assert.equal(analyzeRes.doc.status, "analyzed");
    fs.writeFileSync(path.join(dir, "design-spec.md"), analyzeRes.doc.markdown);

    // 8-9. /pixelproof build (must gate before approval)
    const buildGate = await runCliAsync(["build", "--dir", dir], dir);
    assert.equal(buildGate.code, 0);
    assert.equal(buildGate.doc.status, "needs_approval");
    assert.equal(buildGate.doc.canGenerateCode, false);

    // 10-11. Persist approved build configuration & generate implementation plan
    const buildApproved = await runCliAsync(["build", "--dir", dir, "--accept-recommended"], dir);
    assert.equal(buildApproved.code, 0);
    assert.equal(buildApproved.doc.status, "approved");
    assert.equal(buildApproved.doc.canGenerateCode, true);
    assert.ok(fs.existsSync(path.join(dir, ".pixelproof", "build-config.json")));
    assert.ok(fs.existsSync(path.join(dir, ".pixelproof", "implementation-plan.md")));

    // 12. Simulate frontend source created
    fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><html><body></body></html>");
    fs.unlinkSync(clsPath);

    // 13-14a. Capture & compare iteration 1 with mismatched color on / (red vs blue reference)
    homeColor = "rgb(255,0,0)";
    const check1 = await runCliAsync(
      ["check", "--manifest", path.join(dir, "references.json"), "--out", path.join(dir, ".pixelproof")],
      dir
    );
    assert.equal(check1.code, 0);
    assert.equal(check1.doc.iteration, 1);
    const home1 = check1.doc.references.find((r: any) => r.id === "home-desktop");
    assert.ok(home1.differingPixels > 0);
    assert.equal(check1.doc.followUps.actions[0].id, "refine_implementation");

    // 14b. Refine implementation (fix / to blue) and verify convergence on iteration 2
    homeColor = "rgb(0,0,255)";
    const check2 = await runCliAsync(
      ["check", "--manifest", path.join(dir, "references.json"), "--out", path.join(dir, ".pixelproof")],
      dir
    );
    assert.equal(check2.code, 0);
    assert.equal(check2.doc.iteration, 2);
    const home2 = check2.doc.references.find((r: any) => r.id === "home-desktop");
    assert.equal(home2.differingPixels, 0);

    // 15. Generate final verification report
    const rep = await runCliAsync(
      ["report", "--summary", check2.doc.summaryPath, "--out", path.join(dir, ".pixelproof"), "--overwrite"],
      dir
    );
    assert.equal(rep.code, 0);
    assert.equal(rep.doc.status, "written");
    assert.ok(fs.existsSync(path.join(dir, ".pixelproof", "reports", "report.json")));
    assert.ok(fs.existsSync(path.join(dir, ".pixelproof", "reports", "report.md")));

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("cross-agent adapter installation and state handover stay consistent across all 6 agents", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-phase5-handover-"));
    const results = [
      ...installSkill({ agent: "all", global: false, projectDir: dir, mcp: true }),
      ...installSkill({ agent: "copilot", global: false, projectDir: dir }),
      ...installSkill({ agent: "opencode", global: false, projectDir: dir }),
      ...installSkill({ agent: "codex", global: false, projectDir: dir }),
    ];
    assert.ok(results.length >= 6);
    for (const r of results) {
      assert.ok(r.status === "installed" || r.status === "updated" || r.status === "already_installed");
    }

    // Verify all 3 workflow files exist in .agents/workflows/ and .claude/commands/
    assert.ok(fs.existsSync(path.join(dir, ".agents", "workflows", "pixelproof.md")));
    assert.ok(fs.existsSync(path.join(dir, ".agents", "workflows", "pixelproof-init.md")));
    assert.ok(fs.existsSync(path.join(dir, ".agents", "workflows", "pixelproof-build.md")));
    assert.ok(fs.existsSync(path.join(dir, ".agents", "workflows", "pixelproof-verify.md")));
    assert.ok(fs.existsSync(path.join(dir, ".claude", "commands", "pixelproof", "build.md")));
    assert.ok(fs.existsSync(path.join(dir, ".cursor", "commands", "pixelproof-build.md")));

    // Cross-agent handover: Agent A approves build config, Agent B resumes & reads followUps seamlessly
    const approved = prepareBuildSession({ dir, acceptRecommended: true });
    assert.equal(approved.result.canGenerateCode, true);
    const resumed = prepareBuildSession({ dir });
    assert.equal(resumed.result.resumed, true);
    assert.equal(resumed.result.canGenerateCode, true);
    const followups = evaluateProjectFollowUps(dir);
    assert.equal(followups.followUps.autoExecute, false);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
