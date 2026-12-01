import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { describe } from "node:test";
import { inspectBuildContext, prepareBuildSession } from "../src/core/build-config.js";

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

describe("Phase 4 Interactive and Persistent Build Configuration", () => {
  test("varies greenfield recommendations based on actual reference complexity", () => {
    // 1. Simple 1-page desktop viewport -> html-css
    const simpleDir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-build-simple-"));
    fs.writeFileSync(
      path.join(simpleDir, "references.json"),
      JSON.stringify({
        version: 1,
        references: [{ id: "home", route: "/", captureType: "viewport", viewport: { width: 1280, height: 720 }, image: "references/home.png" }],
      })
    );
    const simpleRes = prepareBuildSession({ dir: simpleDir });
    assert.equal(simpleRes.result.status, "needs_approval");
    assert.equal(simpleRes.result.canGenerateCode, false);
    assert.equal(simpleRes.result.recommendedDecisions.framework, "html-css");
    assert.equal(simpleRes.result.recommendedDecisions.language, "javascript");
    assert.ok(simpleRes.result.numberedPromptText.includes("1."));
    assert.equal(fs.existsSync(path.join(simpleDir, ".pixelproof", "build-config.json")), false);

    // 2. Multi-route (5+ routes) + mobile -> next + app-router + desktop-and-mobile
    const multiDir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-build-multi-"));
    fs.writeFileSync(
      path.join(multiDir, "references.json"),
      JSON.stringify({
        version: 1,
        references: [
          { id: "home", route: "/", captureType: "viewport", viewport: { width: 1280, height: 720 }, image: "a.png" },
          { id: "home-mob", route: "/", captureType: "viewport", viewport: { width: 390, height: 844 }, image: "b.png" },
          { id: "pricing", route: "/pricing", captureType: "viewport", viewport: { width: 1280, height: 720 }, image: "c.png" },
          { id: "about", route: "/about", captureType: "viewport", viewport: { width: 1280, height: 720 }, image: "d.png" },
          { id: "docs", route: "/docs", captureType: "viewport", viewport: { width: 1280, height: 720 }, image: "e.png" },
          { id: "login", route: "/login", captureType: "viewport", viewport: { width: 1280, height: 720 }, image: "f.png" },
        ],
      })
    );
    const multiRes = prepareBuildSession({ dir: multiDir });
    assert.equal(multiRes.result.recommendedDecisions.framework, "next");
    assert.equal(multiRes.result.recommendedDecisions.routingStrategy, "app-router");
    assert.equal(multiRes.result.recommendedDecisions.responsiveDesign, "desktop-and-mobile");

    fs.rmSync(simpleDir, { recursive: true, force: true });
    fs.rmSync(multiDir, { recursive: true, force: true });
  });

  test("persists approved build-config.json, generates implementation-plan.md, and supports resume/edit", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-build-persist-"));
    fs.writeFileSync(
      path.join(dir, "references.json"),
      JSON.stringify({
        version: 1,
        references: [
          { id: "home", route: "/", captureType: "fullPage", viewport: { width: 1280, height: 900 }, image: "a.png" },
          { id: "pricing", route: "/pricing", captureType: "viewport", viewport: { width: 1280, height: 720 }, image: "b.png" },
        ],
      })
    );

    const approved = runCli(["build", "--dir", dir, "--accept-recommended"], dir);
    assert.equal(approved.code, 0);
    assert.equal(approved.doc.status, "approved");
    assert.equal(approved.doc.canGenerateCode, true);
    assert.ok(fs.existsSync(path.join(dir, ".pixelproof", "build-config.json")));
    assert.ok(fs.existsSync(path.join(dir, ".pixelproof", "implementation-plan.md")));

    // Validate persisted config against build-config.schema.json in Python jsonschema
    const pyCheck = `
import json, jsonschema
schema = json.load(open("schemas/build-config.schema.json"))
doc = json.load(open(${JSON.stringify(path.join(dir, ".pixelproof", "build-config.json"))}))
jsonschema.validate(instance=doc, schema=schema)
`;
    const pyRes = spawnSync(".venv/bin/python", ["-c", pyCheck], { encoding: "utf8" });
    assert.equal(pyRes.status, 0, pyRes.stderr);

    // Resume without repeating completed questions
    const resumed = runCli(["build", "--dir", dir], dir);
    assert.equal(resumed.code, 0);
    assert.equal(resumed.doc.resumed, true);
    assert.equal(resumed.doc.canGenerateCode, true);

    // Edit a single field cleanly
    const edited = runCli(["build", "--dir", dir, "--edit", "styling=css-modules"], dir);
    assert.equal(edited.code, 0);
    assert.equal(edited.doc.config.decisions.styling, "css-modules");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("preserves existing project technologies and requires explicit approval before stack changes", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-build-existing-"));
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "existing-vite-app",
        dependencies: { react: "^18.0.0", tailwindcss: "^3.4.0" },
        devDependencies: { vite: "^5.0.0", typescript: "^5.5.0" },
      })
    );
    fs.writeFileSync(path.join(dir, "package-lock.json"), "{}");

    const ctx = inspectBuildContext(dir);
    assert.equal(ctx.mode, "existing_project");
    assert.equal(ctx.detected.framework, "vite-react");
    assert.equal(ctx.detected.language, "typescript");
    assert.equal(ctx.detected.styling, "tailwind");

    // Existing project should not ask redundant framework/language/styling questions
    const pending = prepareBuildSession({ dir });
    assert.equal(pending.result.status, "needs_approval");
    const qKeys = pending.result.pendingQuestions.map((q: any) => q.key);
    assert.equal(qKeys.includes("framework"), false);
    assert.equal(qKeys.includes("language"), false);
    assert.equal(qKeys.includes("styling"), false);

    // Changing framework without approveChanges must fail with approval_required
    const blocked = prepareBuildSession({
      dir,
      approve: true,
      decisions: { framework: "next" },
    });
    assert.equal(blocked.exitCode, 1);
    assert.equal(blocked.result.status, "failed");
    assert.equal(blocked.result.error.code, "approval_required");
    assert.equal(blocked.result.canGenerateCode, false);

    // Passing approveChanges: true succeeds
    const allowed = prepareBuildSession({
      dir,
      approve: true,
      approveChanges: true,
      decisions: { framework: "next" },
    });
    assert.equal(allowed.exitCode, 0);
    assert.equal(allowed.result.status, "approved");
    assert.equal(allowed.result.config.changeApprovals.frameworkChangeApproved, true);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
