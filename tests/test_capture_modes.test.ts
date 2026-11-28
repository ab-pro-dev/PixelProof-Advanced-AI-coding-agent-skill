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
    proc.stdout.on("data", (c) => {
      stdout += c;
    });
    proc.stderr.on("data", (c) => {
      stderr += c;
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      try {
        resolve({ code: code ?? 0, doc: JSON.parse(stdout) });
      } catch (err) {
        reject(new Error(`Parse failure (${code}): ${stdout}\n${stderr}\n${err}`));
      }
    });
  });
}

function imageSize(pngPath: string): { width: number; height: number } {
  const py = `import json; from PIL import Image; im=Image.open(${JSON.stringify(pngPath)}); print(json.dumps({'width':im.size[0],'height':im.size[1]}))`;
  const out = spawnSync("python", ["-c", py], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

describe("fullPage, selector, analyze, tolerance & ssim", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#0f172a;">
  <div style="width:300px;height:600px;background:#1e293b;"></div>
  <div id="target-card" style="width:150px;height:90px;background:#38bdf8;"></div>
</body>
</html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("fullPage and selector captures match exact element/scroll heights and reject missing selectors", async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-modes-"));
    const refsDir = path.join(dir, "references");
    fs.mkdirSync(refsDir, { recursive: true });

    const py = `
from PIL import Image, ImageDraw
tall = Image.new('RGB', (300, 690), '#1e293b')
ImageDraw.Draw(tall).rectangle([0, 600, 149, 689], fill='#38bdf8')
tall.save(${JSON.stringify(path.join(refsDir, "full.png"))})
Image.new('RGB', (150, 90), '#38bdf8').save(${JSON.stringify(path.join(refsDir, "card.png"))})
`;
    assert.equal(spawnSync("python", ["-c", py]).status, 0);

    const mp = path.join(dir, "references.json");
    fs.writeFileSync(
      mp,
      JSON.stringify({
        version: 1,
        project: { baseUrl },
        references: [
          {
            id: "full",
            route: "/",
            captureType: "fullPage",
            viewport: { width: 300, height: 200 },
            image: "references/full.png",
          },
          {
            id: "card",
            route: "/",
            captureType: "selector",
            selector: "#target-card",
            viewport: { width: 300, height: 200 },
            image: "references/card.png",
          },
        ],
      })
    );

    const checkRes = await runCli(["check", "--manifest", mp, "--out", path.join(dir, ".pixelproof"), "--ssim"]);
    assert.equal(checkRes.code, 0);
    assert.equal(checkRes.doc.status, "checked");

    assert.deepEqual(imageSize(path.join(dir, ".pixelproof", "final", "full.png")), { width: 300, height: 690 });
    assert.deepEqual(imageSize(path.join(dir, ".pixelproof", "final", "card.png")), { width: 150, height: 90 });
    assert.equal(checkRes.doc.references[1].differingPixels, 0);
    assert.equal(checkRes.doc.references[1].ssim, 1.0);

    // analyze --manifest --markdown works on the same manifest
    const analyzeRes = await runCli(["analyze", "--manifest", mp, "--markdown"]);
    assert.equal(analyzeRes.code, 0);
    assert.equal(analyzeRes.doc.status, "analyzed");
    assert.equal(analyzeRes.doc.referenceCount, 2);
    assert.match(analyzeRes.doc.markdown, /Extracted Design Tokens/);

    // Missing CSS selector reports selector_not_found cleanly
    const badMp = path.join(dir, "bad_sel.json");
    fs.writeFileSync(
      badMp,
      JSON.stringify({
        version: 1,
        project: { baseUrl },
        references: [{
          id: "card",
          route: "/",
          captureType: "selector",
          selector: "#does-not-exist",
          viewport: { width: 300, height: 200 },
          image: "references/card.png",
        }],
      })
    );
    const failSel = await runCli(["capture", "--manifest", badMp, "--out", path.join(dir, "out_bad"), "--timeout-ms", "1200"]);
    assert.equal(failSel.code, 1);
    assert.equal(failSel.doc.results[0].error.code, "selector_not_found");

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
