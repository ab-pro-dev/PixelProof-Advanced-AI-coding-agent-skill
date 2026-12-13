/**
 * PixelProof zero-dependency stdio MCP Server (`pixelproof mcp`).
 *
 * Strictly reserves process.stdout for newline-delimited JSON-RPC 2.0 responses.
 * Exposes PixelProof tools and automatically attaches generated diff/overlay PNGs
 * as inline MCP image content blocks when available.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import { prepareBuildSession } from "../core/build-config.js";
import { runCheckWorkflow } from "../core/check.js";
import { checkEnvironment } from "../core/check-environment.js";
import { discoverProject } from "../core/discover.js";
import { evaluateProjectFollowUps } from "../core/followups.js";
import { hintFor } from "../core/hints.js";
import { smartInitProject } from "../core/init.js";
import { runPythonCli } from "../core/manifest.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: any;
}

interface McpToolContent {
  type: "text" | "image";
  text?: string;
  data?: string;
  mimeType?: string;
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-03-26", "2024-11-05"]);
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_INLINE_IMAGES = 4;

const TOOL_DEFINITIONS = [
  {
    name: "pixelproof_doctor",
    description:
      "Check Node.js, Python, Pillow, NumPy, and Playwright Chromium runtime readiness.",
    inputSchema: {
      type: "object",
      properties: {
        pythonCommand: { type: "string", description: "Python executable path or name." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_init",
    description:
      "Smart-initialize PixelProof: auto-discover project-root screenshots (or import explicit paths), deduplicate via SHA-256, safely move/rename into references/, generate references.json + pixelproof.config.json, and slice tall fullPage screenshots.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Target project directory (default: .)." },
        sources: { type: "array", items: { type: "string" }, description: "Optional explicit screenshot paths." },
        classifications: {
          type: "array",
          description: "Optional AI semantic classifications per screenshot.",
          items: {
            type: "object",
            required: ["source"],
            properties: {
              source: { type: "string" },
              targetName: { type: "string" },
              id: { type: "string" },
              route: { type: "string" },
              group: { type: "string" },
              confidence: { type: "string", enum: ["high", "medium", "low"] },
              uncertain: { type: "boolean" },
              reason: { type: "string" },
            },
          },
        },
        copyRootImages: { type: "boolean", description: "Copy root screenshots instead of moving them." },
        baseUrl: { type: "string", description: "Explicit localhost base URL." },
        overwrite: { type: "boolean" },
        dryRun: { type: "boolean", description: "Preview discovery, hashes, skipped assets, and uncertain items without moving files." },
        pythonCommand: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_discover",
    description:
      "Scan a references/ directory for screenshot images, infer routes and viewports, detect active localhost port, and generate references.json.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Project root directory (default: .)." },
        referencesDir: { type: "string", description: "Directory containing screenshots." },
        out: { type: "string", description: "Output references.json path." },
        baseUrl: { type: "string", description: "Explicit localhost base URL." },
        overwrite: { type: "boolean", description: "Overwrite existing references.json." },
        dryRun: { type: "boolean", description: "Preview discovered manifest without writing." },
        pythonCommand: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_analyze",
    description:
      "Deterministically extract background color, light/dark theme polarity, dominant palette hex swatches, and layout bands from screenshot references.",
    inputSchema: {
      type: "object",
      properties: {
        image: { type: "string", description: "Path to one reference image." },
        manifest: { type: "string", description: "Path to references.json manifest." },
        markdown: { type: "boolean", description: "Include design-spec.md Markdown summary." },
        pythonCommand: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_slice",
    description:
      "Slice tall fullPage screenshots into overlapping readable PNG strips so AI vision reads small text sharply.",
    inputSchema: {
      type: "object",
      properties: {
        image: { type: "string", description: "Path to one reference image." },
        manifest: { type: "string", description: "Path to references.json manifest." },
        out: { type: "string", description: "Output slice folder (default: .pixelproof/slices)." },
        sliceHeight: { type: "integer", minimum: 100 },
        overlap: { type: "integer", minimum: 0 },
        overwrite: { type: "boolean" },
        pythonCommand: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_inspect",
    description:
      "Inspect a frontend project directory in read-only mode to detect framework, package manager, scripts, and git status.",
    inputSchema: {
      type: "object",
      required: ["project"],
      properties: {
        project: { type: "string", description: "Path to frontend project directory." },
        pythonCommand: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_check",
    description:
      "Capture live localhost screenshots, run region-based comparison, update iteration history, evaluate progress/stop reasons, and return inline diff images.",
    inputSchema: {
      type: "object",
      properties: {
        manifestPath: { type: "string", description: "Manifest path (default: references.json)." },
        outputDir: { type: "string", description: "Artifacts directory (default: .pixelproof)." },
        baseUrl: { type: "string", description: "Override localhost URL." },
        maxIterations: { type: "integer", minimum: 1 },
        stallWindow: { type: "integer", minimum: 1 },
        readySelector: { type: "string" },
        waitUntil: { type: "string", enum: ["load", "domcontentloaded", "networkidle"] },
        timeoutMs: { type: "integer", minimum: 1 },
        regions: { type: "boolean", description: "Include top 4x4 failing region bounds (default: true)." },
        tolerance: { type: "integer", minimum: 0, maximum: 255 },
        ssim: { type: "boolean", description: "Include pure-NumPy SSIM score." },
        colorScheme: {
          type: "string",
          enum: ["auto", "light", "dark", "no-preference"],
          description: "Browser color scheme (default: auto).",
        },
        locale: { type: "string", description: "Browser locale (default: en-US)." },
        zoom: { type: "number", exclusiveMinimum: 0, description: "Browser CSS zoom factor." },
        background: {
          type: "string",
          description: "Compositing background for RGBA images: auto, white, black, or #RRGGBB.",
        },
        dimensionMode: {
          type: "string",
          enum: ["auto", "strict", "overlap"],
          description: "Dimension handling mode: auto (overlap minor height drift), strict, or overlap.",
        },
        includeImages: { type: "boolean", description: "Attach diff/overlay PNG images inline (default: true)." },
        compact: { type: "boolean", description: "Omit verbose nested payloads to reduce token overhead." },
        pythonCommand: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_report",
    description:
      "Generate final audit-ready Markdown and JSON reports from a run_summary.json file.",
    inputSchema: {
      type: "object",
      required: ["summaryPath", "outputDir"],
      properties: {
        summaryPath: { type: "string", description: "Path to run_summary.json." },
        outputDir: { type: "string", description: "Base output directory for reports/." },
        overwrite: { type: "boolean" },
        pythonCommand: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_followups",
    description:
      "Evaluate current project state (references, design-spec, implementation, verification iterations) and return standardized summary & non-auto-executing next actions.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Project directory (default: .)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "pixelproof_build",
    description:
      "Inspect existing project architecture/references/design-spec, return context-aware build questions or resume/persist approved .pixelproof/build-config.json and implementation-plan.md. Supports adaptive (default), guided, and verification-only operating modes.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Project directory (default: .)." },
        mode: {
          type: "string",
          enum: ["adaptive", "guided", "verification-only"],
          description: "Operating mode: adaptive (default), guided, or verification-only.",
        },
        complexity: {
          type: "string",
          enum: ["simple", "moderate", "complex"],
          description: "Optional greenfield complexity hint.",
        },
        interactive: { type: "boolean" },
        acceptRecommended: { type: "boolean" },
        approve: { type: "boolean" },
        approveChanges: { type: "boolean" },
        decisions: { type: "object", description: "Custom build decisions object." },
        edit: { type: "object", description: "Fields to edit on existing build-config.json." },
        reset: { type: "boolean" },
        nonInteractive: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
];

function sendMessage(msg: Record<string, any>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id: string | number | null, result: any): void {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id: string | number | null, code: number, message: string): void {
  sendMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

function toolJsonResponse(payload: any, isError = false, extraContent: McpToolContent[] = []) {
  if (payload && typeof payload === "object" && payload.error && typeof payload.error === "object" && !payload.error.hint && typeof payload.error.code === "string") {
    const h = hintFor(payload.error.code);
    if (h) {
      payload = { ...payload, error: { ...payload.error, hint: h } };
    }
  }
  const content: McpToolContent[] = [
    { type: "text", text: JSON.stringify(payload, null, 2) },
    ...extraContent,
  ];
  return { content, ...(isError ? { isError: true } : {}) };
}

function collectDiffImages(outputDir: string, checkResult: any): McpToolContent[] {
  const outRoot = path.resolve(outputDir);
  const refs = Array.isArray(checkResult?.references) ? [...checkResult.references] : [];
  // Prioritize references with the largest visual differences first
  refs.sort((a: any, b: any) => Number(b?.differingPixels ?? 0) - Number(a?.differingPixels ?? 0));
  const images: McpToolContent[] = [];

  for (const ref of refs) {
    if (images.length >= MAX_INLINE_IMAGES) break;
    if (ref?.status !== "compared" || !ref?.differingPixels || ref.differingPixels <= 0) {
      continue;
    }
    const diffRel = ref?.artifacts?.diff;
    if (typeof diffRel !== "string") continue;

    const absDiff = path.resolve(outRoot, diffRel);
    if (!absDiff.startsWith(outRoot + path.sep) || !fs.existsSync(absDiff)) {
      continue;
    }
    try {
      const stat = fs.statSync(absDiff);
      if (stat.size <= 0 || stat.size > MAX_INLINE_IMAGE_BYTES) continue;
      const b64 = fs.readFileSync(absDiff).toString("base64");
      images.push({ type: "image", data: b64, mimeType: "image/png" });
    } catch {
      // Skip unreadable diff artifact gracefully
    }
  }
  return images;
}

const TOOL_HANDLERS: Record<string, (args: any) => Promise<any>> = {
  pixelproof_doctor: async (args) => {
    const report = await checkEnvironment({
      pythonCmd: typeof args?.pythonCommand === "string" ? args.pythonCommand : undefined,
    });
    return toolJsonResponse(report, !report.allRequiredPassed);
  },

  pixelproof_init: async (args) => {
    const { exitCode, result } = await smartInitProject({
      dir: args?.dir,
      sources: Array.isArray(args?.sources) ? args.sources : undefined,
      classifications: Array.isArray(args?.classifications) ? args.classifications : undefined,
      copyRootImages: Boolean(args?.copyRootImages),
      baseUrl: args?.baseUrl,
      overwrite: Boolean(args?.overwrite),
      dryRun: Boolean(args?.dryRun),
      pythonCommand: args?.pythonCommand,
    });
    return toolJsonResponse(result, exitCode !== 0);
  },

  pixelproof_discover: async (args) => {
    const { exitCode, result } = await discoverProject({
      dir: args?.dir,
      referencesDir: args?.referencesDir,
      out: args?.out,
      baseUrl: args?.baseUrl,
      overwrite: Boolean(args?.overwrite),
      dryRun: Boolean(args?.dryRun),
      pythonCommand: args?.pythonCommand,
    });
    return toolJsonResponse(result, exitCode !== 0);
  },

  pixelproof_analyze: async (args) => {
    const cliArgs = ["analyze"];
    if (typeof args?.manifest === "string" && args.manifest.trim()) {
      cliArgs.push("--manifest", args.manifest);
    } else if (typeof args?.image === "string" && args.image.trim()) {
      cliArgs.push("--image", args.image);
    } else {
      return toolJsonResponse(
        { status: "failed", error: { code: "usage_error", message: "Provide 'image' or 'manifest'." } },
        true
      );
    }
    if (args?.markdown) cliArgs.push("--markdown");

    const res = await runPythonCli(cliArgs, {
      pythonCommand: args?.pythonCommand,
      unavailableCode: "analyze_unavailable",
    });
    const payload = res.parsedJson ?? { status: "failed", error: res.error };
    return toolJsonResponse(payload, res.exitCode !== 0 || res.status === "failed");
  },

  pixelproof_slice: async (args) => {
    const cliArgs = ["slice", "--out", typeof args?.out === "string" ? args.out : ".pixelproof/slices"];
    if (typeof args?.manifest === "string" && args.manifest.trim()) {
      cliArgs.push("--manifest", args.manifest);
    } else if (typeof args?.image === "string" && args.image.trim()) {
      cliArgs.push("--image", args.image);
    } else {
      return toolJsonResponse(
        { status: "failed", error: { code: "usage_error", message: "Provide 'image' or 'manifest'." } },
        true
      );
    }
    if (typeof args?.sliceHeight === "number") cliArgs.push("--slice-height", String(args.sliceHeight));
    if (typeof args?.overlap === "number") cliArgs.push("--overlap", String(args.overlap));
    if (args?.overwrite) cliArgs.push("--overwrite");

    const res = await runPythonCli(cliArgs, {
      pythonCommand: args?.pythonCommand,
      unavailableCode: "slice_unavailable",
    });
    const payload = res.parsedJson ?? { status: "failed", error: res.error };
    return toolJsonResponse(payload, res.exitCode !== 0 || res.status === "failed");
  },

  pixelproof_inspect: async (args) => {
    if (typeof args?.project !== "string" || !args.project.trim()) {
      return toolJsonResponse(
        { status: "failed", error: { code: "usage_error", message: "Missing required 'project' path." } },
        true
      );
    }
    const res = await runPythonCli(["inspect", "--project", args.project], {
      pythonCommand: args?.pythonCommand,
      unavailableCode: "inspector_unavailable",
    });
    const payload = res.parsedJson ?? { status: "failed", error: res.error };
    return toolJsonResponse(payload, res.exitCode !== 0 || res.status === "failed");
  },

  pixelproof_check: async (args) => {
    const outputDir = typeof args?.outputDir === "string" ? args.outputDir : ".pixelproof";
    const { exitCode, result } = await runCheckWorkflow({
      manifestPath: args?.manifestPath,
      outputDir,
      baseUrl: args?.baseUrl,
      maxIterations: typeof args?.maxIterations === "number" ? args.maxIterations : undefined,
      stallWindow: typeof args?.stallWindow === "number" ? args.stallWindow : undefined,
      readySelector: args?.readySelector,
      waitUntil: args?.waitUntil,
      timeoutMs: typeof args?.timeoutMs === "number" ? args.timeoutMs : undefined,
      regions: typeof args?.regions === "boolean" ? args.regions : true,
      tolerance: typeof args?.tolerance === "number" ? args.tolerance : 0,
      ssim: Boolean(args?.ssim),
      colorScheme: args?.colorScheme,
      locale: args?.locale,
      zoom: typeof args?.zoom === "number" ? args.zoom : undefined,
      background: args?.background,
      dimensionMode: args?.dimensionMode,
      pythonCommand: args?.pythonCommand,
    });

    const includeImages = args?.includeImages !== false;
    const extraImages =
      includeImages && result?.status === "checked"
        ? collectDiffImages(outputDir, result)
        : [];

    const isError = exitCode !== 0 && result?.status === "failed";
    const outputPayload =
      args?.compact && result && typeof result === "object"
        ? {
            status: result.status,
            iteration: result.iteration,
            baseUrl: result.baseUrl,
            capture: result.capture,
            bestComparison: result.bestComparison,
            recommendations: result.recommendations,
            progress: result.progress,
            summaryPath: result.summaryPath,
          }
        : result;
    return toolJsonResponse(outputPayload, isError, extraImages);
  },

  pixelproof_report: async (args) => {
    if (
      typeof args?.summaryPath !== "string" ||
      !args.summaryPath.trim() ||
      typeof args?.outputDir !== "string" ||
      !args.outputDir.trim()
    ) {
      return toolJsonResponse(
        {
          status: "failed",
          error: { code: "usage_error", message: "Required parameters: 'summaryPath' and 'outputDir'." },
        },
        true
      );
    }
    const cliArgs = ["report", "--summary", args.summaryPath, "--out", args.outputDir];
    if (args?.overwrite) cliArgs.push("--overwrite");

    const res = await runPythonCli(cliArgs, {
      pythonCommand: args?.pythonCommand,
      unavailableCode: "report_unavailable",
    });
    const payload = res.parsedJson ?? { status: "failed", error: res.error };
    return toolJsonResponse(payload, res.exitCode !== 0 || res.status === "failed");
  },

  pixelproof_followups: async (args) => {
    const dir = typeof args?.dir === "string" && args.dir.trim() ? args.dir : ".";
    return toolJsonResponse(evaluateProjectFollowUps(dir), false);
  },

  pixelproof_build: async (args) => {
    const { exitCode, result } = prepareBuildSession({
      dir: args?.dir,
      mode: args?.mode,
      complexity: args?.complexity,
      interactive: args?.interactive,
      acceptRecommended: Boolean(args?.acceptRecommended),
      approve: Boolean(args?.approve),
      approveChanges: Boolean(args?.approveChanges),
      decisions: args?.decisions,
      edit: args?.edit,
      reset: Boolean(args?.reset),
      nonInteractive: Boolean(args?.nonInteractive),
    });
    return toolJsonResponse(result, exitCode !== 0);
  },
};

export async function handleMcpRequest(
  req: JsonRpcRequest,
  version: string
): Promise<void> {
  const hasId = req.id !== undefined && req.id !== null;
  const reqId = req.id ?? null;

  if (req.method === "notifications/initialized" || req.method.startsWith("notifications/")) {
    return;
  }

  if (req.method === "initialize") {
    const requestedVersion = req.params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
      ? requestedVersion
      : "2024-11-05";
    sendResult(reqId, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "pixelproof-ui", version },
    });
    return;
  }

  if (req.method === "ping") {
    sendResult(reqId, {});
    return;
  }

  if (req.method === "tools/list") {
    sendResult(reqId, { tools: TOOL_DEFINITIONS });
    return;
  }

  if (req.method === "tools/call") {
    const toolName = req.params?.name;
    const toolArgs = req.params?.arguments ?? {};
    const handler = typeof toolName === "string" ? TOOL_HANDLERS[toolName] : undefined;
    if (!handler) {
      if (hasId) {
        sendError(reqId, -32601, `Unknown PixelProof MCP tool: ${String(toolName)}`);
      }
      return;
    }
    try {
      const result = await handler(toolArgs);
      if (hasId) sendResult(reqId, result);
    } catch (err: any) {
      if (hasId) {
        sendResult(
          reqId,
          toolJsonResponse(
            { status: "failed", error: { code: "internal_error", message: err?.message ?? String(err) } },
            true
          )
        );
      }
    }
    return;
  }

  if (hasId) {
    sendError(reqId, -32601, `Method not found: ${req.method}`);
  }
}

export async function runMcpServer(version: string): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  // Process sequential requests deterministically while keeping stdin open until EOF
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err: any) {
      sendError(null, -32700, `Parse error: ${err?.message ?? String(err)}`);
      continue;
    }
    if (!parsed || typeof parsed.method !== "string") {
      sendError(parsed?.id ?? null, -32600, "Invalid JSON-RPC request: missing method.");
      continue;
    }
    await handleMcpRequest(parsed, version);
  }
}
