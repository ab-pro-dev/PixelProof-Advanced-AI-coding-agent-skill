import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { captureUrl } from "../src/browser/capture.js";
import { resolveEffectiveBaseUrl } from "../src/core/discover.js";
import { evaluateProjectFollowUps } from "../src/core/followups.js";
import { handleMcpRequest } from "../src/mcp/server.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function startLocalServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((resClose) => server.close(() => resClose())),
      });
    });
  });
}

describe("PixelProof Core Redesign Phases 2-7 (TypeScript)", () => {
  it("supports dark/auto colorScheme, app-level themeStorage/themeAttribute, and capture metadata", async () => {
    const srv = await startLocalServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`
        <!doctype html>
        <html>
          <head>
            <style>
              body { margin: 0; background: #ffffff; color: #111111; }
              @media (prefers-color-scheme: dark) {
                body { background: #121212; color: #ffffff; }
              }
              html[data-theme="midnight"] body { background: #0a0a18; }
            </style>
          </head>
          <body><h1>Theme Test</h1></body>
        </html>
      `);
    });

    try {
      const tmpDir = makeTempDir("pp-p2-theme-");
      const outDark = path.join(tmpDir, "dark.png");
      const metaDark = path.join(tmpDir, "dark.meta.json");
      const resDark = await captureUrl({
        url: srv.url,
        outputPath: outDark,
        metadataPath: metaDark,
        viewport: { width: 320, height: 240 },
        colorScheme: "dark",
        themeStorage: { theme: "midnight" },
        themeAttribute: { target: "html", attribute: "data-theme", value: "midnight" },
      });
      assert.equal(resDark.status, "captured");
      assert.equal(resDark.colorScheme, "dark");
      assert.equal(resDark.colorSchemeSource, "explicit");
      assert.deepEqual(resDark.outputDimensions, { width: 320, height: 240 });
      assert.equal(resDark.readiness.status, "ready");
      assert.ok(fs.existsSync(metaDark));

      // Auto mode without hint defaults to no-preference with recorded assumption
      const outAuto = path.join(tmpDir, "auto.png");
      const resAuto = await captureUrl({
        url: srv.url,
        outputPath: outAuto,
        viewport: { width: 320, height: 240 },
        colorScheme: "auto",
      });
      assert.equal(resAuto.status, "captured");
      assert.equal(resAuto.colorScheme, "no-preference");
      assert.equal(resAuto.colorSchemeSource, "default_no_preference");
      assert.ok(resAuto.assumptions.length > 0);
    } finally {
      await srv.close();
    }
  });

  it("respects explicit baseUrl and verification-only follow-ups and enriches MCP errors with hints", async () => {
    const tmpDir = makeTempDir("pp-p6-followups-");
    fs.writeFileSync(
      path.join(tmpDir, "references.json"),
      JSON.stringify({
        version: 1,
        references: [
          {
            id: "home",
            route: "/",
            captureType: "viewport",
            viewport: { width: 1280, height: 800 },
            image: "references/home.png",
          },
        ],
      }),
      "utf8"
    );
    fs.mkdirSync(path.join(tmpDir, ".pixelproof"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".pixelproof", "build-config.json"),
      JSON.stringify({ version: 1, approved: true, operatingMode: "verification-only" }),
      "utf8"
    );

    const resolved = await resolveEffectiveBaseUrl(
      path.join(tmpDir, "references.json"),
      "http://127.0.0.1:4321"
    );
    assert.equal(resolved.baseUrl, "http://127.0.0.1:4321");
    assert.equal(resolved.source, "flag");

    const followUps = evaluateProjectFollowUps(tmpDir);
    const ids = followUps.followUps.actions.map((a) => a.id);
    assert.equal(ids.includes("build_website"), false);
    assert.equal(ids.includes("analyze_design"), false);
    assert.equal(ids.includes("verify_implementation"), true);

    // MCP error enrichment check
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
          id: 99,
          method: "tools/call",
          params: {
            name: "pixelproof_inspect",
            arguments: { project: "/nonexistent/pixelproof/path/xyz" },
          },
        },
        "0.3.0"
      );
    } finally {
      process.stdout.write = origWrite;
    }
    const jsonLine = chunks.find((c) => c.trim().startsWith('{"jsonrpc"')) ?? chunks.join("");
    const mcpRes = JSON.parse(jsonLine);
    const payload = JSON.parse(mcpRes.result.content[0].text);
    assert.equal(payload.status, "failed");
    assert.ok(typeof payload.error.hint === "string" && payload.error.hint.length > 0);
  });
});
