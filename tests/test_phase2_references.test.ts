import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { after, before, describe } from "node:test";
import { captureFromManifest } from "../src/browser/capture-manifest.js";
import { validateDevServerCandidate } from "../src/core/discover.js";

function createSolidPng(dest: string, w: number, h: number, color: string) {
  const py = `from PIL import Image; Image.new('RGB', (${w}, ${h}), ${JSON.stringify(color)}).save(${JSON.stringify(dest)})`;
  assert.equal(spawnSync("python", ["-c", py]).status, 0);
}

describe("Phase 2 Smart Reference capture & dev server validation", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/vite-other") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end('<!DOCTYPE html><html><head><title>Other App</title><script type="module" src="/@vite/client"></script></head><body>Other</body></html>');
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html><html><head><title>Acme SaaS</title></head>
        <body style="margin:0;">
          <section id="hero" style="height:600px;background:rgb(255,0,0);"></section>
          <section id="pricing" style="height:600px;background:rgb(0,255,0);"></section>
          <section id="faq" style="height:600px;background:rgb(0,0,255);"></section>
        </body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("captures section references at exact scrollY and anchor instead of top of route", async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-section-cap-"));
    const refsDir = path.join(dir, "references");
    fs.mkdirSync(refsDir, { recursive: true });

    const heroRef = path.join(refsDir, "hero.png");
    const pricingRef = path.join(refsDir, "pricing.png");
    const faqRef = path.join(refsDir, "faq.png");
    createSolidPng(heroRef, 400, 300, "rgb(255,0,0)");
    createSolidPng(pricingRef, 400, 300, "rgb(0,255,0)");
    createSolidPng(faqRef, 400, 300, "rgb(0,0,255)");

    const manifestPath = path.join(dir, "references.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        version: 1,
        project: { baseUrl },
        references: [
          {
            id: "home-hero",
            pageId: "home",
            sectionId: "hero",
            sectionOrder: 0,
            route: "/",
            captureType: "section",
            scrollY: 0,
            viewport: { width: 400, height: 300 },
            image: "references/hero.png",
          },
          {
            id: "home-pricing",
            pageId: "home",
            sectionId: "pricing",
            sectionOrder: 1,
            route: "/",
            captureType: "section",
            scrollY: 650,
            viewport: { width: 400, height: 300 },
            image: "references/pricing.png",
          },
          {
            id: "home-faq",
            pageId: "home",
            sectionId: "faq",
            sectionOrder: 2,
            route: "/",
            captureType: "section",
            anchor: "#faq",
            viewport: { width: 400, height: 300 },
            image: "references/faq.png",
          },
        ],
      })
    );

    const outDir = path.join(dir, ".pixelproof");
    const res = await captureFromManifest({ manifestPath, outputDir: outDir, overwrite: true });
    assert.equal(res.status, "completed");
    assert.equal(res.captured, 3);

    // Check center pixel of each captured PNG proves scrollY and anchor scrolled to distinct sections
    const pyCheck = `
import json
from PIL import Image
colors = {}
for name in ["home-hero", "home-pricing", "home-faq"]:
    im = Image.open(f"${path.join(outDir, "final").replace(/\\/g, "/")}/{name}.png").convert("RGB")
    colors[name] = im.getpixel((200, 150))
print(json.dumps(colors))
`;
    const pyRes = spawnSync("python", ["-c", pyCheck], { encoding: "utf8" });
    assert.equal(pyRes.status, 0, pyRes.stderr);
    const colors = JSON.parse(pyRes.stdout);
    assert.deepEqual(colors["home-hero"], [255, 0, 0]);
    assert.deepEqual(colors["home-pricing"], [0, 255, 0]);
    assert.deepEqual(colors["home-faq"], [0, 0, 255]);

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("validateDevServerCandidate rejects unrelated title or mismatched framework", async () => {
    const ok = await validateDevServerCandidate(baseUrl, {
      framework: "vite",
      expectedTitle: "Acme SaaS",
    });
    assert.equal(ok.valid, true);

    const wrongTitle = await validateDevServerCandidate(baseUrl, {
      framework: null,
      expectedTitle: "Totally Different App",
    });
    assert.equal(wrongTitle.valid, false);
    assert.match(wrongTitle.reason ?? "", /does not match/i);

    const wrongFramework = await validateDevServerCandidate(`${baseUrl}/vite-other`, {
      framework: "next",
    });
    assert.equal(wrongFramework.valid, false);
    assert.match(wrongFramework.reason ?? "", /Vite/i);
  });
});
