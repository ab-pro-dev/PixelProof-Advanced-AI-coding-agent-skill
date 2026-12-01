import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { after, before, describe } from "node:test";
import { installSkill, uninstallSkill } from "../src/core/install-skill.js";

const cli = path.resolve("dist/src/cli/index.js");
const root = process.cwd();

class McpClient {
  private proc;
  private buffer = "";
  private nextId = 1;
  private waiters = new Map<number, (msg: any) => void>();

  constructor() {
    this.proc = spawn(process.execPath, [cli, "mcp"], {
      cwd: root,
      env: { ...process.env, PYTHONPATH: root },
    });
    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      while (true) {
        const nl = this.buffer.indexOf("\n");
        if (nl === -1) break;
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && msg.id !== null && this.waiters.has(msg.id)) {
          const resolve = this.waiters.get(msg.id)!;
          this.waiters.delete(msg.id);
          resolve(msg);
        }
      }
    });
  }

  request(method: string, params?: any): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiters.set(id, resolve);
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  notify(method: string, params?: any): void {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  close(): Promise<number> {
    return new Promise((resolve) => {
      this.proc.on("close", (code) => resolve(code ?? 0));
      this.proc.stdin.end();
    });
  }
}

describe("PixelProof MCP server & --mcp installer", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = http.createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end('<!DOCTYPE html><html><body style="margin:0;background:blue;"></body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test("serves initialize, tools/list, discover, analyze, check (with inline diff PNG) and doctor cleanly", async () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-mcp-test-"));
    const refsDir = path.join(dir, "references");
    fs.mkdirSync(refsDir, { recursive: true });
    const py = `from PIL import Image; Image.new('RGB', (120, 80), 'red').save(${JSON.stringify(path.join(refsDir, "home.png"))})`;
    assert.equal(spawnSync("python", ["-c", py]).status, 0);

    const client = new McpClient();

    const init = await client.request("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
    assert.equal(init.result.protocolVersion, "2025-03-26");
    assert.equal(init.result.serverInfo.name, "pixelproof-ui");
    client.notify("notifications/initialized");

    const list = await client.request("tools/list");
    const names = list.result.tools.map((t: any) => t.name);
    for (const expected of [
      "pixelproof_doctor",
      "pixelproof_init",
      "pixelproof_discover",
      "pixelproof_analyze",
      "pixelproof_slice",
      "pixelproof_inspect",
      "pixelproof_check",
      "pixelproof_report",
      "pixelproof_followups",
      "pixelproof_build",
    ]) {
      assert.ok(names.includes(expected), `Missing MCP tool: ${expected}`);
    }

    const dryInitDir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-mcp-init-"));
    const pyInit = `from PIL import Image; Image.new('RGB', (320, 240), 'green').save(${JSON.stringify(path.join(dryInitDir, "pricing.png"))})`;
    assert.equal(spawnSync("python", ["-c", pyInit]).status, 0);
    const mcpInit = await client.request("tools/call", {
      name: "pixelproof_init",
      arguments: { dir: dryInitDir, dryRun: true },
    });
    const mcpInitDoc = JSON.parse(mcpInit.result.content[0].text);
    assert.equal(mcpInitDoc.status, "planned");
    assert.equal(mcpInitDoc.plan.imports.length, 1);
    assert.equal(mcpInitDoc.plan.imports[0].target, "references/pricing.png");
    fs.rmSync(dryInitDir, { recursive: true, force: true });

    const disc = await client.request("tools/call", {
      name: "pixelproof_discover",
      arguments: { dir, baseUrl },
    });
    assert.equal(disc.result.isError, undefined);
    const discDoc = JSON.parse(disc.result.content[0].text);
    assert.equal(discDoc.status, "discovered");

    const analyze = await client.request("tools/call", {
      name: "pixelproof_analyze",
      arguments: { manifest: path.join(dir, "references.json"), markdown: true },
    });
    const analyzeDoc = JSON.parse(analyze.result.content[0].text);
    assert.equal(analyzeDoc.status, "analyzed");
    assert.match(analyzeDoc.markdown, /Extracted Design Tokens/);

    const outDir = path.join(dir, ".pixelproof");
    const check = await client.request("tools/call", {
      name: "pixelproof_check",
      arguments: { manifestPath: path.join(dir, "references.json"), outputDir: outDir, ssim: true },
    });
    assert.equal(check.result.isError, undefined);
    const checkDoc = JSON.parse(check.result.content[0].text);
    assert.equal(checkDoc.status, "checked");
    assert.ok(checkDoc.references[0].differingPixels > 0);

    // Inline base64 diff image attached directly in MCP tool response!
    const imageContent = check.result.content.find((c: any) => c.type === "image");
    assert.ok(imageContent, "Expected inline MCP diff image content block");
    assert.equal(imageContent.mimeType, "image/png");
    assert.ok(Buffer.from(imageContent.data, "base64").length > 50);

    const unknown = await client.request("tools/call", { name: "no_such_tool", arguments: {} });
    assert.equal(unknown.error.code, -32601);

    const exitCode = await client.close();
    assert.equal(exitCode, 0);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("installSkill --mcp and uninstallSkill --mcp safely merge and preserve existing MCP servers", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "pixelproof-mcp-cfg-"));
    const mcpJson = path.join(dir, ".mcp.json");
    fs.writeFileSync(
      mcpJson,
      JSON.stringify({ mcpServers: { github: { command: "npx", args: ["-y", "server-github"] } } }, null, 2)
    );

    const installed = installSkill({ agent: "all", projectDir: dir, global: false, mcp: true });
    const mcpRes = installed.find((r) => r.agent === "mcp");
    assert.ok(mcpRes && mcpRes.status === "updated");

    const afterInstall = JSON.parse(fs.readFileSync(mcpJson, "utf8"));
    assert.ok(afterInstall.mcpServers.github);
    assert.deepEqual(afterInstall.mcpServers.pixelproof, { command: "pixelproof", args: ["mcp"] });

    // Idempotent second run
    const second = installSkill({ agent: "all", projectDir: dir, global: false, mcp: true });
    assert.equal(second.find((r) => r.agent === "mcp")?.status, "already_installed");

    // Uninstall preserves github server while removing pixelproof
    const removed = uninstallSkill({ agent: "all", projectDir: dir, global: false, mcp: true });
    assert.equal(removed.find((r) => r.agent === "mcp")?.status, "uninstalled");

    const afterRemove = JSON.parse(fs.readFileSync(mcpJson, "utf8"));
    assert.ok(afterRemove.mcpServers.github);
    assert.equal("pixelproof" in afterRemove.mcpServers, false);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
