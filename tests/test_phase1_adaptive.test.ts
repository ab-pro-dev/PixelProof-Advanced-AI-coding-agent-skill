import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { prepareBuildSession, inspectBuildContext, recommendBuildDecisions } from "../src/core/build-config.js";
import {
  installForAgentsMarkdown,
  installForCopilot,
  installSkill,
} from "../src/core/install-skill.js";
import { handleMcpRequest } from "../src/mcp/server.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeManifest(dir: string, refs: Array<Record<string, any>>): void {
  fs.writeFileSync(
    path.join(dir, "references.json"),
    JSON.stringify({ version: 1, references: refs }, null, 2),
    "utf8"
  );
}

describe("Phase 1: Lightweight Skill and Adaptive Workflow", () => {
  it("supports adaptive, guided, and verification-only modes and persists operatingMode", () => {
    const adaptiveDir = makeTempDir("pp-p1-adaptive-");
    writeManifest(adaptiveDir, [
      { id: "home-desktop", route: "/", viewport: { width: 1280, height: 800 } },
    ]);

    // Adaptive mode with explicit user choice proceeds without blocking
    const adaptiveRes = prepareBuildSession({
      dir: adaptiveDir,
      mode: "adaptive",
      decisions: { framework: "astro" },
    });
    assert.equal(adaptiveRes.exitCode, 0);
    assert.equal(adaptiveRes.result.status, "approved");
    assert.equal(adaptiveRes.result.canGenerateCode, true);
    assert.equal(adaptiveRes.result.operatingMode, "adaptive");
    assert.equal(adaptiveRes.result.config.operatingMode, "adaptive");
    assert.equal(adaptiveRes.result.config.decisions.framework, "astro");

    // Guided mode keeps interactive questionnaire open even if partial choice is supplied
    const guidedDir = makeTempDir("pp-p1-guided-");
    writeManifest(guidedDir, [
      { id: "home-desktop", route: "/", viewport: { width: 1280, height: 800 } },
    ]);
    const guidedRes = prepareBuildSession({
      dir: guidedDir,
      mode: "guided",
      decisions: { framework: "astro" },
    });
    assert.equal(guidedRes.exitCode, 0);
    assert.equal(guidedRes.result.status, "needs_approval");
    assert.equal(guidedRes.result.canGenerateCode, false);
    assert.equal(guidedRes.result.operatingMode, "guided");
    assert.ok(guidedRes.result.pendingQuestions.length > 0);

    // Verification-only mode skips questionnaire and proceeds directly
    const verifyDir = makeTempDir("pp-p1-verify-");
    writeManifest(verifyDir, [
      { id: "home-desktop", route: "/", viewport: { width: 1280, height: 800 } },
    ]);
    const verifyRes = prepareBuildSession({
      dir: verifyDir,
      mode: "verification-only",
    });
    assert.equal(verifyRes.exitCode, 0);
    assert.equal(verifyRes.result.status, "approved");
    assert.equal(verifyRes.result.canGenerateCode, true);
    assert.equal(verifyRes.result.operatingMode, "verification-only");
    assert.equal(verifyRes.result.verificationOnly, true);
    const saved = JSON.parse(
      fs.readFileSync(path.join(verifyDir, ".pixelproof", "build-config.json"), "utf8")
    );
    assert.equal(saved.operatingMode, "verification-only");
  });

  it("uses complexity and interactivity rather than route count alone for greenfield recommendations", () => {
    const dir = makeTempDir("pp-p1-complex-");
    writeManifest(dir, [
      { id: "dashboard", route: "/", viewport: { width: 1280, height: 800 } },
    ]);
    const ctx = inspectBuildContext(dir);

    // 1-route static defaults to html-css
    const staticRec = recommendBuildDecisions(ctx);
    assert.equal(staticRec.framework, "html-css");

    // 1-route interactive app recommends vite-react instead of blindly forcing html-css
    const interactiveRec = recommendBuildDecisions(ctx, {
      decisions: { interactions: "interactive-forms-and-state" },
    });
    assert.equal(interactiveRec.framework, "vite-react");

    // 1-route complex app recommends next
    const complexRec = recommendBuildDecisions(ctx, { complexity: "complex" });
    assert.equal(complexRec.framework, "next");
  });

  it("supports CLI --mode and --complexity flags and MCP pixelproof_build mode parameter", async () => {
    const cliDir = makeTempDir("pp-p1-cli-");
    writeManifest(cliDir, [
      { id: "app", route: "/", viewport: { width: 1280, height: 800 } },
    ]);
    const cliPath = path.resolve("dist/src/cli/index.js");
    const cliOut = spawnSync(
      process.execPath,
      [cliPath, "build", "--dir", cliDir, "--mode", "verification-only"],
      { encoding: "utf8" }
    );
    assert.equal(cliOut.status, 0, cliOut.stderr);
    const parsedCli = JSON.parse(cliOut.stdout);
    assert.equal(parsedCli.operatingMode, "verification-only");
    assert.equal(parsedCli.canGenerateCode, true);

    // MCP pixelproof_build with mode=adaptive and complexity=moderate
    const mcpDir = makeTempDir("pp-p1-mcp-");
    writeManifest(mcpDir, [
      { id: "app", route: "/", viewport: { width: 1280, height: 800 } },
    ]);
    const chunks: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: any) => {
      chunks.push(String(chunk));
      return true;
    }) as any;
    try {
      await handleMcpRequest(
        {
          jsonrpc: "2.0",
          id: 42,
          method: "tools/call",
          params: {
            name: "pixelproof_build",
            arguments: {
              dir: mcpDir,
              mode: "adaptive",
              complexity: "moderate",
              acceptRecommended: true,
            },
          },
        },
        "0.3.0"
      );
    } finally {
      process.stdout.write = origWrite;
    }
    const mcpPayload = JSON.parse(chunks.join(""));
    const mcpResult = JSON.parse(mcpPayload.result.content[0].text);
    assert.equal(mcpResult.operatingMode, "adaptive");
    assert.equal(mcpResult.config.decisions.framework, "vite-react");
  });

  it("preserves existing stack, resume/edit, and installs unified concise templates across all 6 adapters", () => {
    const existingDir = makeTempDir("pp-p1-existing-");
    fs.writeFileSync(
      path.join(existingDir, "package.json"),
      JSON.stringify({ name: "app", dependencies: { next: "15.0.0", react: "19.0.0" } }),
      "utf8"
    );
    const first = prepareBuildSession({
      dir: existingDir,
      mode: "adaptive",
      acceptRecommended: true,
    });
    assert.equal(first.result.config.decisions.framework, "next");

    // Resume directly without repeating questions
    const resumed = prepareBuildSession({ dir: existingDir });
    assert.equal(resumed.result.resumed, true);
    assert.equal(resumed.result.canGenerateCode, true);

    // Adapters install cleanly using unified canonical policy
    const adapterDir = makeTempDir("pp-p1-adapters-");
    const installed = installSkill({
      agent: "all",
      projectDir: adapterDir,
      global: false,
    });
    assert.equal(installed.length, 3);
    for (const entry of installed) {
      assert.equal(entry.status, "installed");
    }
    const copilotRes = installForCopilot(adapterDir);
    const agentsRes = installForAgentsMarkdown(adapterDir, "codex");
    assert.equal(copilotRes.status, "installed");
    assert.equal(agentsRes.status, "installed");
  });

  it("reduces SKILL.md and agent-templates.ts footprint and removes stale NOT BUILT YET claims", () => {
    const skillText = fs.readFileSync(path.resolve("SKILL.md"), "utf8");
    const templatesText = fs.readFileSync(path.resolve("src/core/agent-templates.ts"), "utf8");
    const workflowText = fs.readFileSync(path.resolve("docs/workflow.md"), "utf8");

    // Baseline Phase 0: SKILL.md = 11,184 chars; agent-templates.ts = 10,903 chars
    assert.ok(
      skillText.length < 4000,
      `Expected SKILL.md < 4000 chars, got ${skillText.length}`
    );
    assert.ok(
      templatesText.length < 7500,
      `Expected agent-templates.ts < 7500 chars, got ${templatesText.length}`
    );
    assert.equal(skillText.includes("NOT BUILT YET"), false);
    assert.equal(workflowText.includes("NOT BUILT YET"), false);
  });
});
