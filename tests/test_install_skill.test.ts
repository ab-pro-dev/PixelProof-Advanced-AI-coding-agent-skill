import assert from "node:assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test, { describe, beforeEach, afterEach } from "node:test";
import {
  installForAntigravity,
  installForClaude,
  installForCopilot,
  installForAgentsMarkdown,
  installForCursor,
  installSkill,
  uninstallForAntigravity,
  uninstallForClaude,
  uninstallForCopilot,
  uninstallForAgentsMarkdown,
  uninstallForCursor,
  uninstallSkill,
} from "../src/core/install-skill.js";

describe("install-skill tool", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pixelproof-test-install-"));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  test("installForClaude creates CLAUDE.md and .claude/commands slash commands", () => {
    const res = installForClaude(tmpDir);
    assert.strictEqual(res.status, "installed");
    assert.ok(fs.existsSync(res.targetPath));

    const content = fs.readFileSync(res.targetPath, "utf8");
    assert.match(content, /PixelProof Visual Verification/);
    assert.match(content, /pixelproof compare/);
    assert.ok(fs.existsSync(path.join(tmpDir, ".claude", "commands", "pixelproof.md")));
    assert.ok(fs.existsSync(path.join(tmpDir, ".claude", "commands", "pixelproof", "init.md")));
    assert.ok(fs.existsSync(path.join(tmpDir, ".claude", "commands", "pixelproof", "verify.md")));
    const cmdContent = fs.readFileSync(path.join(tmpDir, ".claude", "commands", "pixelproof.md"), "utf8");
    assert.match(cmdContent, /\$ARGUMENTS/);
  });

  test("installForCursor creates .cursor/rules/pixelproof.mdc and .cursor/commands", () => {
    const res = installForCursor("# Fake Skill Content", tmpDir);
    assert.strictEqual(res.status, "installed");
    assert.ok(fs.existsSync(res.targetPath));

    const content = fs.readFileSync(res.targetPath, "utf8");
    assert.match(content, /description: PixelProof/);
    assert.match(content, /Fake Skill Content/);
    assert.ok(fs.existsSync(path.join(tmpDir, ".cursor", "commands", "pixelproof.md")));
    assert.ok(fs.existsSync(path.join(tmpDir, ".cursor", "commands", "pixelproof-init.md")));
    assert.ok(fs.existsSync(path.join(tmpDir, ".cursor", "commands", "pixelproof-verify.md")));
  });

  test("installForAntigravity in local mode creates .gemini and .agents skills & workflows", () => {
    const res = installForAntigravity("# Antigravity Skill", false, tmpDir);
    assert.strictEqual(res.status, "installed");
    assert.ok(fs.existsSync(res.targetPath));

    const content = fs.readFileSync(res.targetPath, "utf8");
    assert.match(content, /Antigravity Skill/);
    assert.ok(fs.existsSync(path.join(tmpDir, ".agents", "skills", "pixelproof", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(tmpDir, ".agents", "workflows", "pixelproof.md")));
    assert.ok(fs.existsSync(path.join(tmpDir, ".agents", "workflows", "pixelproof-init.md")));
    assert.ok(fs.existsSync(path.join(tmpDir, ".agents", "workflows", "pixelproof-verify.md")));
  });

  test("installSkill installs for all specified agents", () => {
    const results = installSkill({ agent: "all", projectDir: tmpDir, global: false });
    assert.strictEqual(results.length, 3);
    assert.ok(results.every((r) => r.status === "installed" || r.status === "updated"));
  });

  test("re-installing reports already_installed without duplicating content", () => {
    const firstRun = installSkill({ agent: "all", projectDir: tmpDir, global: false });
    assert.ok(firstRun.every((r) => r.status === "installed"));

    const secondRun = installSkill({ agent: "all", projectDir: tmpDir, global: false });
    assert.strictEqual(secondRun.length, 3);
    assert.ok(secondRun.every((r) => r.status === "already_installed"));

    // Verify CLAUDE.md does not duplicate content
    const claudeContent = fs.readFileSync(path.join(tmpDir, "CLAUDE.md"), "utf8");
    const occurrences = (claudeContent.match(/PixelProof Visual Verification/g) || []).length;
    assert.strictEqual(occurrences, 1);
  });

  test("uninstallForClaude removes empty CLAUDE.md and preserves custom user content", () => {
    installForClaude(tmpDir);
    const claudePath = path.join(tmpDir, "CLAUDE.md");
    assert.ok(fs.existsSync(claudePath));

    const delRes = uninstallForClaude(tmpDir);
    assert.strictEqual(delRes.status, "uninstalled");
    assert.strictEqual(fs.existsSync(claudePath), false);

    // Existing custom CLAUDE.md preserves user sections
    fs.writeFileSync(claudePath, "# My Project\n\nCustom instructions.\n", "utf8");
    installForClaude(tmpDir);
    assert.match(fs.readFileSync(claudePath, "utf8"), /PixelProof Visual Verification/);

    const stripRes = uninstallForClaude(tmpDir);
    assert.strictEqual(stripRes.status, "uninstalled");
    assert.ok(fs.existsSync(claudePath));
    const remaining = fs.readFileSync(claudePath, "utf8");
    assert.match(remaining, /Custom instructions\./);
    assert.doesNotMatch(remaining, /PixelProof Visual Verification/);
  });

  test("uninstallSkill removes Cursor, Copilot, AGENTS.md, and local Antigravity files cleanly", () => {
    installSkill({ agent: "all", projectDir: tmpDir, global: false });
    installForCopilot(tmpDir);
    installForAgentsMarkdown("AGENTS.md", "codex", tmpDir);

    const results = uninstallSkill({ agent: "all", projectDir: tmpDir, global: false });
    assert.ok(results.every((r) => r.status === "uninstalled"));
    assert.strictEqual(fs.existsSync(path.join(tmpDir, ".gemini")), false);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, ".agents")), false);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, ".claude")), false);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, ".cursor")), false);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, "CLAUDE.md")), false);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, ".github")), false);
    assert.strictEqual(fs.existsSync(path.join(tmpDir, "AGENTS.md")), false);

    // Second run reports not_installed safely
    const secondRun = uninstallSkill({ agent: "all", projectDir: tmpDir, global: false });
    assert.ok(secondRun.every((r) => r.status === "not_installed"));

    // Explicit helper calls behave consistently
    assert.strictEqual(uninstallForAntigravity(false, tmpDir).status, "not_installed");
    assert.strictEqual(uninstallForCursor(tmpDir).status, "not_installed");
    assert.strictEqual(uninstallForCopilot(tmpDir).status, "not_installed");
    assert.strictEqual(uninstallForAgentsMarkdown("AGENTS.md", "codex", tmpDir).status, "not_installed");
  });
});
