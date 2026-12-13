#!/usr/bin/env node
/**
 * PixelProof TypeScript CLI entry point.
 *
 * Architecture and specification alignment:
 * - Exit codes (0 for full success, 1 for reference failure/pipeline failure, 2 for usage errors)
 *   and CLI flag names are AGENT PROPOSALS pending open questions Q2 and Q5.
 * - Adheres to spec §11 CLI requirements: clear help, predictable exit codes, actionable errors,
 *   JSON output on stdout for agents, explicit project/config options, and no silent overwriting.
 * - Bridges Phase 1 tools (validate, inspect, compare, report) to the Python CLI via execFile (no shell)
 *   while preserving byte-identical stdout JSON per spec §2.
 * - SECURITY: Connect-only, localhost-only default. External URLs and sandbox bypasses are prohibited.
 *   Environment variables and secrets are never logged.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareBuildSession } from "../core/build-config.js";
import { smartInitProject, type SmartClassificationInput } from "../core/init.js";
import { discoverProject } from "../core/discover.js";
import { runCheckWorkflow } from "../core/check.js";
import { loadConfig } from "../core/config.js";
import { parseArgs } from "node:util";
import { captureFromManifest } from "../browser/capture-manifest.js";
import type { WaitUntilStrategy } from "../browser/capture.js";
import { checkEnvironment, formatHumanReport } from "../core/check-environment.js";
import { makeError } from "../core/hints.js";
import { installSkill, uninstallSkill, type SupportedAgent } from "../core/install-skill.js";
import { runPythonCli } from "../core/manifest.js";
import { runMcpServer } from "../mcp/server.js";

const __cliFilename = fileURLToPath(import.meta.url);
const __cliDirname = path.dirname(__cliFilename);

function getPackageVersion(): string {
  const candidates = [
    path.resolve(__cliDirname, "../../..", "package.json"),
    path.resolve(process.cwd(), "package.json"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const pkg = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (typeof pkg.version === "string") {
          return pkg.version;
        }
      }
    } catch {
      // try next candidate
    }
  }
  return "unknown";
}

let config: ReturnType<typeof loadConfig>;

const VALID_WAIT_UNTIL = new Set(["load", "domcontentloaded", "networkidle"]);

function printUsageError(message: string): never {
  const errorDoc = {
    status: "failed",
    error: makeError("usage_error", message),
  };
  console.log(JSON.stringify(errorDoc, null, 2));
  process.exit(2);
}

function printRootHelp(): void {
  console.log(`PixelProof: AI coding-agent skill and deterministic visual verification toolkit.

Usage: pixelproof <command> [options]

Available Commands:
  init       Create starter reference manifest, folder, and configuration
  validate   Validate a reference manifest file
  inspect    Inspect a frontend project directory in read-only mode
  capture    Capture screenshots for all references registered in a manifest
  compare    Compare reference and actual images and output comparison artifacts
  report     Build and write final report files (JSON and Markdown)
  iterate    Record one refinement iteration and compute deltas vs previous iteration
  progress   Evaluate iteration progress, regressions, and stop reasons
  doctor     Check runtime environment, dependencies, and browser capabilities

Setup:
    discover         Auto-scan references/ screenshots and generate references.json
    build            Inspect project, configure stack/plan (.pixelproof/build-config.json)
    analyze          Extract palette colors, theme, and section bands from reference images
    slice            Crop tall fullPage screenshots into readable strips for AI vision
    check            Single-call capture + compare --regions + progress check
    mcp              Run stdio Model Context Protocol (MCP) server for AI agents
    install-skill    Install agent skill for Antigravity, Claude, Cursor, Copilot
    uninstall-skill  Remove installed agent skill instructions from AI assistants

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --version, -v      Show installed PixelProof version
  --help, -h Show help for pixelproof

Use 'pixelproof <command> --help' for more information about a command.
`);
  process.exit(0);
}

function printValidateHelp(): void {
  console.log(`Validate a reference manifest file against specification requirements.

Usage:
  pixelproof validate --manifest <path> [options]

Required flags:
  --manifest <path>  Path to reference manifest JSON file

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --python <cmd>     Python executable command or path (default: python)
  --help, -h         Show help for validate command
`);
  process.exit(0);
}

function printInspectHelp(): void {
  console.log(`Inspect a frontend project directory in read-only mode.

Usage:
  pixelproof inspect --project <dir> [options]

Required flags:
  --project <dir>  Path to target frontend project directory

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --python <cmd>   Python executable command or path (default: python)
  --help, -h       Show help for inspect command
`);
  process.exit(0);
}

function printCompareHelp(): void {
  console.log(`Compare reference and actual images and output comparison artifacts.

Usage:
  pixelproof compare --id <id> --reference <path> --actual <path> --out <dir> [options]

Required flags:
  --id <id>           Reference identifier ([A-Za-z0-9_-], max 64 chars)
  --reference <path>  Path to reference image
  --actual <path>     Path to actual rendered image
  --out <dir>         Output directory for comparison artifacts

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --regions           Include region-based comparison measurements
  --grid <RxC>        Grid dimensions for regions (default: 4x4)
  --weights <path>    Path to JSON file containing regionWeights object
  --tolerance <n>     Max RGB channel tolerance per pixel (0-255, default: 0)
  --ssim              Include Structural Similarity Index (SSIM) in metrics
  --overwrite         Overwrite existing comparison artifacts
  --python <cmd>      Python executable command or path (default: python)
  --help, -h          Show help for compare command
`);
  process.exit(0);
}

function printReportHelp(): void {
  console.log(`Build and write final report files (JSON and Markdown) under output directory.

Usage:
  pixelproof report --summary <path> --out <dir> [options]

Required flags:
  --summary <path>  Path to run summary JSON file
  --out <dir>       Base directory under which reports/ will be created

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --overwrite       Overwrite existing report files
  --python <cmd>    Python executable command or path (default: python)
  --help, -h        Show help for report command
`);
  process.exit(0);
}

function printIterateHelp(): void {
  console.log(`Record one refinement iteration and compute deltas vs previous iteration.

Usage:
  pixelproof iterate --manifest <path> --actual-dir <dir> --out <dir> [options]

Required flags:
  --manifest <path>    Path to reference manifest JSON file
  --actual-dir <dir>   Directory containing actual rendered screenshots (<id>.png)
  --out <dir>          Base output directory for comparison artifacts and state/

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --max-iterations <n> Maximum iterations (default: config maxIterations, 5)
  --overwrite          Accepted for compatibility; comparison artifacts are always regenerated
  --python <cmd>       Python executable command or path (default: python)
  --help, -h           Show help for iterate command
`);
  process.exit(0);
}

function printProgressHelp(): void {
  console.log(`Evaluate iteration progress, regressions, and stop reasons from state file.

Usage:
  pixelproof progress --state <path> [options]

Required flags:
  --state <path>        Path to iterations.json state file

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --stall-window <n>    Number of consecutive iterations required to detect stall (default: 2)
  --python <cmd>        Python executable command or path (default: python)
  --help, -h            Show help for progress command
`);
  process.exit(0);
}

function printDoctorHelp(): void {
  console.log(`Evaluate runtime environment and dependencies against specification requirements.

Usage:
  pixelproof doctor [options]

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --json          Output full diagnostics as JSON document
  --python <cmd>  Python executable command or path (default: python)
  --help, -h      Show help for doctor command
`);
  process.exit(0);
}

function printCaptureHelp(): void {
  console.log(`Capture screenshots for all references registered in a manifest file.

Usage:
  pixelproof capture --manifest <path> --out <dir> [options]

Required flags:
  --manifest <path>            Path to reference manifest JSON file
  --out <dir>                  Output directory for captured screenshots

Options:
  --config <path>    Configuration JSON (default: config/default.json, else built-in defaults)
  --base-url <url>             Target application base URL (localhost only)
  --overwrite                  Overwrite existing output files
  --timeout-ms <n>            Capture timeout in milliseconds (default: config browser.timeoutMs, 30000)
  --ready-selector <selector>  CSS selector to wait for visibility before capturing
  --wait-until <strategy>      Navigation wait strategy: load, domcontentloaded, networkidle (default: config browser.waitUntil, networkidle)
  --python <cmd>               Python executable command or path (default: python)
  --help, -h                   Show help for capture command
`);
  process.exit(0);
}

const VALIDATE_OPTIONS = {
  help: { type: "boolean", short: "h" },
  manifest: { type: "string" },
  python: { type: "string" },
} as const;

async function runValidate(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    manifest?: string;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: VALIDATE_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printValidateHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  if (!values.manifest || values.manifest.trim().length === 0) {
    printUsageError("Missing required flag: --manifest");
  }

  const res = await runPythonCli(["validate", "--manifest", values.manifest], {
    pythonCommand: values.python,
    unavailableCode: "validator_unavailable",
  });

  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }

  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

const INSPECT_OPTIONS = {
  help: { type: "boolean", short: "h" },
  project: { type: "string" },
  python: { type: "string" },
} as const;

async function runInspect(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    project?: string;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: INSPECT_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printInspectHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  if (!values.project || values.project.trim().length === 0) {
    printUsageError("Missing required flag: --project");
  }

  const res = await runPythonCli(["inspect", "--project", values.project], {
    pythonCommand: values.python,
    unavailableCode: "inspector_unavailable",
  });

  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }

  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

const COMPARE_OPTIONS = {
  help: { type: "boolean", short: "h" },
  id: { type: "string" },
  reference: { type: "string" },
  actual: { type: "string" },
  out: { type: "string" },
  overwrite: { type: "boolean" },
  regions: { type: "boolean" },
  grid: { type: "string" },
  weights: { type: "string" },
  tolerance: { type: "string" },
  ssim: { type: "boolean" },
  background: { type: "string" },
  "dimension-mode": { type: "string" },
  python: { type: "string" },
} as const;

async function runCompare(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    id?: string;
    reference?: string;
    actual?: string;
    out?: string;
    overwrite?: boolean;
    regions?: boolean;
    grid?: string;
    weights?: string;
    tolerance?: string;
    ssim?: boolean;
    background?: string;
    "dimension-mode"?: string;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: COMPARE_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printCompareHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  if (!values.id || values.id.trim().length === 0) {
    printUsageError("Missing required flag: --id");
  }
  if (!values.reference || values.reference.trim().length === 0) {
    printUsageError("Missing required flag: --reference");
  }
  if (!values.actual || values.actual.trim().length === 0) {
    printUsageError("Missing required flag: --actual");
  }
  if (!values.out || values.out.trim().length === 0) {
    printUsageError("Missing required flag: --out");
  }

  const cliArgs = [
    "compare",
    "--id",
    values.id,
    "--reference",
    values.reference,
    "--actual",
    values.actual,
    "--out",
    values.out,
  ];
  if (values.overwrite) {
    cliArgs.push("--overwrite");
  }
  if (values.regions) {
    cliArgs.push("--regions");
  }
  if (values.grid) {
    cliArgs.push("--grid", values.grid);
  }
  if (values.weights) {
    cliArgs.push("--weights", values.weights);
  }
  if (values.tolerance !== undefined) {
    cliArgs.push("--tolerance", values.tolerance);
  }
  if (values.ssim) {
    cliArgs.push("--ssim");
  }
  if (values.background) {
    cliArgs.push("--background", values.background);
  }
  if (values["dimension-mode"]) {
    cliArgs.push("--dimension-mode", values["dimension-mode"]);
  }

  const res = await runPythonCli(cliArgs, {
    pythonCommand: values.python,
    unavailableCode: "compare_unavailable",
  });

  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }

  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

const REPORT_OPTIONS = {
  help: { type: "boolean", short: "h" },
  summary: { type: "string" },
  out: { type: "string" },
  overwrite: { type: "boolean" },
  python: { type: "string" },
} as const;

async function runReport(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    summary?: string;
    out?: string;
    overwrite?: boolean;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: REPORT_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printReportHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  if (!values.summary || values.summary.trim().length === 0) {
    printUsageError("Missing required flag: --summary");
  }
  if (!values.out || values.out.trim().length === 0) {
    printUsageError("Missing required flag: --out");
  }

  const cliArgs = ["report", "--summary", values.summary, "--out", values.out];
  if (values.overwrite) {
    cliArgs.push("--overwrite");
  }

  const res = await runPythonCli(cliArgs, {
    pythonCommand: values.python,
    unavailableCode: "report_unavailable",
  });

  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }

  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

const ITERATE_OPTIONS = {
  "max-iterations": { type: "string" },
  help: { type: "boolean", short: "h" },
  manifest: { type: "string" },
  "actual-dir": { type: "string" },
  out: { type: "string" },
  overwrite: { type: "boolean" },
  regions: { type: "boolean" },
  tolerance: { type: "string" },
  ssim: { type: "boolean" },
  background: { type: "string" },
  "dimension-mode": { type: "string" },
  python: { type: "string" },
} as const;

async function runIterate(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    manifest?: string;
    "actual-dir"?: string;
    "max-iterations"?: string;
    out?: string;
    overwrite?: boolean;
    regions?: boolean;
    tolerance?: string;
    ssim?: boolean;
    background?: string;
    "dimension-mode"?: string;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: ITERATE_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printIterateHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  if (!values.manifest || values.manifest.trim().length === 0) {
    printUsageError("Missing required flag: --manifest");
  }
  if (!values["actual-dir"] || values["actual-dir"].trim().length === 0) {
    printUsageError("Missing required flag: --actual-dir");
  }
  if (!values.out || values.out.trim().length === 0) {
    printUsageError("Missing required flag: --out");
  }

  const maxIterations = positiveFlag(values["max-iterations"], config.maxIterations);
  const cliArgs = [
    "iterate",
    "--max-iterations", String(maxIterations),
    "--manifest",
    values.manifest,
    "--actual-dir",
    values["actual-dir"],
    "--out",
    values.out,
  ];
  if (values.overwrite) {
    cliArgs.push("--overwrite");
  }
  if (values.regions) {
    cliArgs.push("--regions");
  }
  if (values.tolerance !== undefined) {
    cliArgs.push("--tolerance", values.tolerance);
  }
  if (values.ssim) {
    cliArgs.push("--ssim");
  }
  if (values.background) {
    cliArgs.push("--background", values.background);
  }
  if (values["dimension-mode"]) {
    cliArgs.push("--dimension-mode", values["dimension-mode"]);
  }

  const res = await runPythonCli(cliArgs, {
    pythonCommand: values.python,
    unavailableCode: "iterate_unavailable",
  });

  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }

  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

const PROGRESS_OPTIONS = {
  help: { type: "boolean", short: "h" },
  state: { type: "string" },
  "stall-window": { type: "string" },
  python: { type: "string" },
} as const;

async function runProgress(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    state?: string;
    "stall-window"?: string;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: PROGRESS_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printProgressHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  if (!values.state || values.state.trim().length === 0) {
    printUsageError("Missing required flag: --state");
  }

  const cliArgs = ["progress", "--state", values.state];
  if (values["stall-window"]) {
    cliArgs.push("--stall-window", values["stall-window"]);
  }

  const res = await runPythonCli(cliArgs, {
    pythonCommand: values.python,
    unavailableCode: "progress_unavailable",
  });

  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }

  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

const DOCTOR_OPTIONS = {
  help: { type: "boolean", short: "h" },
  json: { type: "boolean" },
  python: { type: "string" },
} as const;

async function runDoctor(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    json?: boolean;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: DOCTOR_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printDoctorHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  const report = await checkEnvironment({
    pythonCmd: values.python,
  });

  if (values.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    process.stdout.write(formatHumanReport(report));
  }

  process.exit(report.allRequiredPassed ? 0 : 1);
}

const CAPTURE_OPTIONS = {
  "timeout-ms": { type: "string" },
  help: { type: "boolean", short: "h" },
  manifest: { type: "string" },
  out: { type: "string" },
  "base-url": { type: "string" },
  overwrite: { type: "boolean" },
  "ready-selector": { type: "string" },
  "wait-until": { type: "string" },
  "color-scheme": { type: "string" },
  locale: { type: "string" },
  zoom: { type: "string" },
  "stabilization-ms": { type: "string" },
  python: { type: "string" },
} as const;

async function runCapture(args: string[]): Promise<void> {
  let values: {
    help?: boolean;
    manifest?: string;
    out?: string;
    "base-url"?: string;
    overwrite?: boolean;
    "ready-selector"?: string;
    "wait-until"?: string;
    "timeout-ms"?: string;
    "color-scheme"?: string;
    locale?: string;
    zoom?: string;
    "stabilization-ms"?: string;
    python?: string;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args,
      options: CAPTURE_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printCaptureHelp();
  }

  if (positionals.length > 0) {
    printUsageError(`Unexpected positional argument(s): ${positionals.join(", ")}`);
  }

  if (!values.manifest || values.manifest.trim().length === 0) {
    printUsageError("Missing required flag: --manifest");
  }

  if (!values.out || values.out.trim().length === 0) {
    printUsageError("Missing required flag: --out");
  }

  if (values["wait-until"] && !VALID_WAIT_UNTIL.has(values["wait-until"])) {
    printUsageError(
      `Invalid --wait-until value: '${values["wait-until"]}'. Allowed values: load, domcontentloaded, networkidle.`
    );
  }

  const timeoutMs = positiveFlag(values["timeout-ms"], config.browser.timeoutMs);
  const colorScheme = values["color-scheme"] as "light" | "dark" | "auto" | "no-preference" | undefined;
  if (colorScheme && !["light", "dark", "auto", "no-preference"].includes(colorScheme)) {
    printUsageError(`Invalid --color-scheme '${colorScheme}'. Allowed: light, dark, auto, no-preference.`);
  }
  const zoomVal = values.zoom !== undefined ? Number(values.zoom) : undefined;
  if (zoomVal !== undefined && (!Number.isFinite(zoomVal) || zoomVal <= 0)) {
    printUsageError(`Invalid --zoom value '${values.zoom}'. Must be a positive number.`);
  }
  const stabilizationMs =
    values["stabilization-ms"] !== undefined ? Number(values["stabilization-ms"]) : undefined;
  if (
    stabilizationMs !== undefined &&
    (!Number.isInteger(stabilizationMs) || stabilizationMs < 0 || stabilizationMs > 5000)
  ) {
    printUsageError(`Invalid --stabilization-ms '${values["stabilization-ms"]}'. Expected 0..5000.`);
  }

  try {
    const result = await captureFromManifest({
      manifestPath: values.manifest,
      outputDir: values.out,
      baseUrl: values["base-url"],
      overwrite: values.overwrite,
      readySelector: values["ready-selector"],
      waitUntil: (values["wait-until"] as WaitUntilStrategy | undefined) ?? config.browser.waitUntil,
      timeoutMs,
      colorScheme,
      locale: values.locale,
      zoom: zoomVal,
      stabilizationMs,
      pythonCommand: values.python,
    });

    console.log(JSON.stringify(result, null, 2));

    if (result.status === "completed" && result.failed === 0) {
      process.exit(0);
    } else {
      process.exit(1);
    }
  } catch (err: any) {
    console.error(`[pixelproof] unexpected error: ${err?.message ?? String(err)}`);
    console.log(
      JSON.stringify(
        {
          status: "failed",
          error: makeError("internal_error", err?.message ?? String(err)),
        },
        null,
        2
      )
    );
    process.exit(1);
  }
}

function positiveFlag(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) printUsageError("Expected a positive integer, got: " + value);
  return n;
}

async function runInit(args: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({ args, options: {
      dir: { type: "string" },
      from: { type: "string", multiple: true },
      "base-url": { type: "string" },
      classifications: { type: "string" },
      "dry-run": { type: "boolean" },
      copy: { type: "boolean" },
      overwrite: { type: "boolean" },
      python: { type: "string" },
      help: { type: "boolean", short: "h" },
    }, strict: true, allowPositionals: true });
  } catch (err: any) {
    printUsageError(err.message);
  }
  if (parsed.values.help) {
    console.log(`Usage: pixelproof init [screenshot_paths...] [options]

Auto-discovers screenshots in the project root (or imports explicit paths),
deduplicates by SHA-256, moves/renames confirmed references into references/,
generates references.json + pixelproof.config.json, and slices tall pages.

Options:
  --from <path>             Import specific screenshot path(s) (repeatable)
  --dir <path>              Target project directory (default: .)
  --base-url <url>          Override detected localhost baseUrl
  --classifications <path>  JSON file with AI semantic {source, targetName, route, group, confidence, uncertain}
  --dry-run                 Preview discovery, hashes, skipped assets, and uncertain items without moving files
  --copy                    Copy project-root screenshots instead of moving them
  --overwrite               Overwrite existing references.json / config / targets
  --python <cmd>            Python executable command or path (default: python)
  --help, -h                Show help for init command`);
    process.exit(0);
  }

  let classifications: SmartClassificationInput[] | undefined;
  if (parsed.values.classifications) {
    try {
      const rawCls = JSON.parse(fs.readFileSync(path.resolve(parsed.values.classifications), "utf8"));
      if (Array.isArray(rawCls)) {
        classifications = rawCls;
      } else if (rawCls && typeof rawCls === "object") {
        classifications = Object.entries(rawCls).map(([source, val]: [string, any]) => ({
          source,
          ...(val && typeof val === "object" ? val : {}),
        }));
      } else {
        printUsageError("Invalid --classifications JSON: expected an array or object.");
      }
    } catch (err: any) {
      printUsageError(`Failed to read --classifications JSON: ${err?.message ?? String(err)}`);
    }
  }

  const sources = [
    ...(parsed.positionals ?? []),
    ...(Array.isArray(parsed.values.from) ? parsed.values.from : []),
  ];

  const { exitCode, result } = await smartInitProject({
    dir: parsed.values.dir,
    sources,
    classifications,
    copyRootImages: Boolean(parsed.values.copy),
    baseUrl: parsed.values["base-url"],
    overwrite: Boolean(parsed.values.overwrite),
    dryRun: Boolean(parsed.values["dry-run"]),
    pythonCommand: parsed.values.python,
  });

  console.log(JSON.stringify(result, null, 2));
  process.exit(exitCode);
}

function printBuildHelp(): void {
  console.log(`Inspect project architecture and manage persistent build configuration (.pixelproof/build-config.json).

Usage:
  pixelproof build [options]

Options:
  --dir <path>             Target project directory (default: .)
  --mode <mode>            Operating mode: adaptive (default), guided, or verification-only
  --complexity <level>     Hint for greenfield complexity: simple, moderate, or complex
  --interactive            Keep interactive questionnaire open even when partial decisions are passed
  --accept-recommended     Approve all context-aware recommended options non-interactively
  --approve                Approve current/merged decisions and generate implementation-plan.md
  --approve-changes        Approve framework, language, or styling changes in an existing project
  --config-json <path>     JSON file containing custom build decisions
  --edit <key=value>       Edit specific decision field (repeatable)
  --reset                  Discard previous .pixelproof/build-config.json and re-evaluate
  --non-interactive        Run non-interactively using supplied/recommended config
  --help, -h               Show help for build command
`);
  process.exit(0);
}

function runBuildCommand(args: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        dir: { type: "string" },
        mode: { type: "string" },
        complexity: { type: "string" },
        interactive: { type: "boolean" },
        "accept-recommended": { type: "boolean" },
        approve: { type: "boolean" },
        "approve-changes": { type: "boolean" },
        "config-json": { type: "string" },
        edit: { type: "string", multiple: true },
        reset: { type: "boolean" },
        "non-interactive": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    });
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (parsed.values.help) {
    printBuildHelp();
  }

  const mode = parsed.values.mode as "adaptive" | "guided" | "verification-only" | undefined;
  if (mode && !["adaptive", "guided", "verification-only"].includes(mode)) {
    printUsageError(`Invalid --mode '${mode}'. Expected adaptive, guided, or verification-only.`);
  }
  const complexity = parsed.values.complexity as "simple" | "moderate" | "complex" | undefined;
  if (complexity && !["simple", "moderate", "complex"].includes(complexity)) {
    printUsageError(`Invalid --complexity '${complexity}'. Expected simple, moderate, or complex.`);
  }

  let decisions: Record<string, any> | undefined;
  if (parsed.values["config-json"]) {
    try {
      decisions = JSON.parse(fs.readFileSync(path.resolve(parsed.values["config-json"]), "utf8"));
    } catch (err: any) {
      printUsageError(`Failed to read --config-json: ${err?.message ?? String(err)}`);
    }
  }

  let editMap: Record<string, any> | undefined;
  if (Array.isArray(parsed.values.edit) && parsed.values.edit.length > 0) {
    editMap = {};
    for (const pair of parsed.values.edit) {
      const eq = pair.indexOf("=");
      if (eq <= 0) printUsageError(`Invalid --edit format '${pair}', expected key=value.`);
      editMap[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
    }
  }

  const { exitCode, result } = prepareBuildSession({
    dir: parsed.values.dir,
    mode,
    complexity,
    interactive: parsed.values.interactive,
    acceptRecommended: Boolean(parsed.values["accept-recommended"]),
    approve: Boolean(parsed.values.approve),
    approveChanges: Boolean(parsed.values["approve-changes"]),
    decisions,
    edit: editMap,
    reset: Boolean(parsed.values.reset),
    nonInteractive: Boolean(parsed.values["non-interactive"]),
  });

  console.log(JSON.stringify(result, null, 2));
  process.exit(exitCode);
}

function printDiscoverHelp(): void {
  console.log(`Scan reference screenshots and automatically generate references.json.

Usage:
  pixelproof discover [options]

Options:
  --dir <path>             Target project directory (default: current directory)
  --references-dir <path>  Directory containing reference screenshots (default: <dir>/references)
  --base-url <url>         Override detected localhost baseUrl
  --out <path>             Output manifest path (default: <dir>/references.json)
  --overwrite              Overwrite existing references.json
  --dry-run                Output discovered manifest without writing files
  --python <cmd>           Python executable command or path (default: python)
  --help, -h               Show help for discover command
`);
  process.exit(0);
}

async function runDiscover(args: string[]): Promise<void> {
  let values: {
    dir?: string;
    "references-dir"?: string;
    "base-url"?: string;
    out?: string;
    overwrite?: boolean;
    "dry-run"?: boolean;
    python?: string;
    help?: boolean;
  };
  try {
    const parsed = parseArgs({
      args,
      options: {
        dir: { type: "string" },
        "references-dir": { type: "string" },
        "base-url": { type: "string" },
        out: { type: "string" },
        overwrite: { type: "boolean" },
        "dry-run": { type: "boolean" },
        python: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    });
    values = parsed.values;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printDiscoverHelp();
  }

  const { exitCode, result } = await discoverProject({
    dir: values.dir,
    referencesDir: values["references-dir"],
    baseUrl: values["base-url"],
    out: values.out,
    overwrite: values.overwrite,
    dryRun: values["dry-run"],
    pythonCommand: values.python,
  });

  console.log(JSON.stringify(result, null, 2));
  process.exit(exitCode);
}

function printCheckHelp(): void {
  console.log(`Run one full verification pass (capture + iterate --regions + progress) in a single call.

Usage:
  pixelproof check [options]

Options:
  --manifest <path>            Reference manifest path (default: references.json)
  --out <dir>                  Output directory for screenshots, diffs, and state (default: .pixelproof)
  --base-url <url>             Override target localhost URL
  --max-iterations <n>         Maximum iterations (default: config maxIterations, 5)
  --stall-window <n>           Consecutive non-improving iterations before stall (default: 2)
  --ready-selector <selector>  CSS selector to wait for before capture
  --wait-until <strategy>      Navigation strategy: load, domcontentloaded, networkidle
  --timeout-ms <n>             Capture timeout in milliseconds (default: config browser.timeoutMs, 30000)
  --no-regions                 Disable top 4x4 region defect coordinates
  --tolerance <n>              Max RGB channel tolerance per pixel (0-255, default: 0)
  --ssim                       Include Structural Similarity Index (SSIM) in metrics
  --color-scheme <mode>        Browser color scheme: auto (default), light, dark, no-preference
  --locale <bcp47>             Browser locale (default: en-US)
  --zoom <factor>              Browser CSS zoom factor (default: 1)
  --background <color>         Compositing background: auto (default), white, black, #RRGGBB
  --dimension-mode <mode>      Dimension comparison: auto (default), strict, overlap
  --python <cmd>               Python executable command or path (default: python)
  --help, -h                   Show help for check command
`);
  process.exit(0);
}

async function runCheckCommand(args: string[]): Promise<void> {
  let values: {
    manifest?: string;
    out?: string;
    "base-url"?: string;
    "max-iterations"?: string;
    "stall-window"?: string;
    "ready-selector"?: string;
    "wait-until"?: string;
    "timeout-ms"?: string;
    regions?: boolean;
    tolerance?: string;
    ssim?: boolean;
    "color-scheme"?: string;
    locale?: string;
    zoom?: string;
    background?: string;
    "dimension-mode"?: string;
    python?: string;
    help?: boolean;
  };
  try {
    const parsed = parseArgs({
      args,
      options: {
        manifest: { type: "string" },
        out: { type: "string" },
        "base-url": { type: "string" },
        "max-iterations": { type: "string" },
        "stall-window": { type: "string" },
        "ready-selector": { type: "string" },
        "wait-until": { type: "string" },
        "timeout-ms": { type: "string" },
        regions: { type: "boolean", default: true },
        tolerance: { type: "string" },
        ssim: { type: "boolean" },
        "color-scheme": { type: "string" },
        locale: { type: "string" },
        zoom: { type: "string" },
        background: { type: "string" },
        "dimension-mode": { type: "string" },
        python: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowNegative: true,
      allowPositionals: false,
    });
    values = parsed.values;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printCheckHelp();
  }

  if (values["wait-until"] && !VALID_WAIT_UNTIL.has(values["wait-until"])) {
    printUsageError(
      `Invalid --wait-until value: '${values["wait-until"]}'. Allowed values: load, domcontentloaded, networkidle.`
    );
  }

  let toleranceVal = 0;
  if (values.tolerance !== undefined) {
    toleranceVal = Number(values.tolerance);
    if (!Number.isInteger(toleranceVal) || toleranceVal < 0 || toleranceVal > 255) {
      printUsageError(`Expected --tolerance integer in 0..255, got: ${values.tolerance}`);
    }
  }

  const maxIterations = positiveFlag(values["max-iterations"], config.maxIterations);
  const stallWindow = positiveFlag(values["stall-window"], 2);
  const timeoutMs = positiveFlag(values["timeout-ms"], config.browser.timeoutMs);

  const { exitCode, result } = await runCheckWorkflow({
    manifestPath: values.manifest,
    outputDir: values.out,
    baseUrl: values["base-url"],
    maxIterations,
    stallWindow,
    readySelector: values["ready-selector"],
    waitUntil: (values["wait-until"] as WaitUntilStrategy | undefined) ?? config.browser.waitUntil,
    timeoutMs,
    regions: values.regions ?? true,
    tolerance: toleranceVal,
    ssim: Boolean(values.ssim),
    colorScheme: values["color-scheme"] as any,
    locale: values.locale,
    zoom: values.zoom !== undefined ? Number(values.zoom) : undefined,
    background: values.background,
    dimensionMode: values["dimension-mode"] as any,
    pythonCommand: values.python,
  });

  console.log(JSON.stringify(result, null, 2));
  process.exit(exitCode);
}

function printAnalyzeHelp(): void {
  console.log(`Extract dominant palette colors, theme polarity, and horizontal section bands from reference screenshots.

Usage:
  pixelproof analyze (--image <path> | --manifest <path>) [--markdown] [options]

Options:
  --image <path>     Analyze a single reference screenshot
  --manifest <path>  Analyze all references in a manifest JSON file
  --markdown         Include a design-spec.md Markdown summary
  --python <cmd>     Python executable command or path (default: python)
  --help, -h         Show help for analyze command
`);
  process.exit(0);
}

async function runAnalyzeCommand(args: string[]): Promise<void> {
  let values: {
    image?: string;
    manifest?: string;
    markdown?: boolean;
    python?: string;
    help?: boolean;
  };
  try {
    const parsed = parseArgs({
      args,
      options: {
        image: { type: "string" },
        manifest: { type: "string" },
        markdown: { type: "boolean" },
        python: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    });
    values = parsed.values;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printAnalyzeHelp();
  }

  if (!values.image && !values.manifest) {
    printUsageError("Missing required flag: provide either --image <path> or --manifest <path>.");
  }
  if (values.image && values.manifest) {
    printUsageError("Provide either --image or --manifest, not both.");
  }

  const cliArgs = ["analyze"];
  if (values.manifest) {
    cliArgs.push("--manifest", values.manifest);
  } else if (values.image) {
    cliArgs.push("--image", values.image);
  }
  if (values.markdown) {
    cliArgs.push("--markdown");
  }

  const res = await runPythonCli(cliArgs, {
    pythonCommand: values.python,
    unavailableCode: "analyze_unavailable",
  });

  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }

  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

function printSliceHelp(): void {
  console.log(`Slice tall reference screenshots into overlapping readable PNG strips for AI vision.

Usage:
  pixelproof slice (--image <path> | --manifest <path>) --out <dir> [options]

Options:
  --image <path>         Slice a single reference image
  --manifest <path>      Slice all tall images in a manifest JSON file
  --out <dir>            Output directory for cropped slice PNGs (default: .pixelproof/slices)
  --slice-height <px>    Height per strip in pixels (default: 1000)
  --overlap <px>         Overlap between consecutive strips (default: 120)
  --overwrite            Overwrite existing slice PNGs
  --python <cmd>         Python executable command or path (default: python)
  --help, -h             Show help for slice command
`);
  process.exit(0);
}

async function runSliceCommand(args: string[]): Promise<void> {
  let values: {
    image?: string;
    manifest?: string;
    out?: string;
    "slice-height"?: string;
    overlap?: string;
    overwrite?: boolean;
    python?: string;
    help?: boolean;
  };
  try {
    const parsed = parseArgs({
      args,
      options: {
        image: { type: "string" },
        manifest: { type: "string" },
        out: { type: "string", default: ".pixelproof/slices" },
        "slice-height": { type: "string" },
        overlap: { type: "string" },
        overwrite: { type: "boolean" },
        python: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    });
    values = parsed.values;
  } catch (err: any) {
    printUsageError(err?.message ?? String(err));
  }

  if (values.help) {
    printSliceHelp();
  }
  if (!values.image && !values.manifest) {
    printUsageError("Missing required flag: provide either --image <path> or --manifest <path>.");
  }
  if (values.image && values.manifest) {
    printUsageError("Provide either --image or --manifest, not both.");
  }

  const cliArgs = ["slice", "--out", values.out ?? ".pixelproof/slices"];
  if (values.manifest) cliArgs.push("--manifest", values.manifest);
  else if (values.image) cliArgs.push("--image", values.image);
  if (values["slice-height"] !== undefined) cliArgs.push("--slice-height", values["slice-height"]);
  if (values.overlap !== undefined) cliArgs.push("--overlap", values.overlap);
  if (values.overwrite) cliArgs.push("--overwrite");

  const res = await runPythonCli(cliArgs, {
    pythonCommand: values.python,
    unavailableCode: "slice_unavailable",
  });
  if (res.status === "failed") {
    console.log(JSON.stringify({ status: "failed", error: res.error }, null, 2));
    process.exit(1);
  }
  process.stdout.write(res.stdout);
  process.exit(res.exitCode);
}

function printInstallSkillHelp(): void {
  console.log(`Install PixelProof agent skill instructions and /pixelproof slash commands for AI coding agents.

Usage:
  pixelproof install-skill [options]

Options:
  --agent <agent>    Target agent: antigravity, claude, cursor, copilot, opencode, codex, all (default: all)
  --dir <path>       Target project directory (default: current directory)
  --global           Install globally for current user (~/.gemini/config/skills, ~/.agents/, ~/.claude/commands, ~/.cursor/commands)
  --no-global        Install strictly inside project directory (--dir) without modifying user home
  --mcp              Also register PixelProof MCP server in agent MCP config files
  --help, -h         Show help for install-skill command
`);
  process.exit(0);
}

function runInstallSkill(args: string[]): void {
  const { values } = parseArgs({
    args,
    options: {
      agent: { type: "string", default: "all" },
      dir: { type: "string" },
      global: { type: "boolean", default: true },
      mcp: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
    strict: false,
    allowNegative: true,
    allowPositionals: true,
  });

  if (values.help) {
    printInstallSkillHelp();
  }

  const results = installSkill({
    agent: values.agent as SupportedAgent,
    projectDir: typeof values.dir === "string" ? values.dir : undefined,
    global: typeof values.global === "boolean" ? values.global : true,
    mcp: Boolean(values.mcp),
  });

  console.log(JSON.stringify({ status: "completed", results }, null, 2));
  process.exit(0);
}

function printUninstallSkillHelp(): void {
  console.log(`Remove PixelProof agent skill instructions and /pixelproof slash commands from AI coding agents.

Usage:
  pixelproof uninstall-skill [options]

Options:
  --agent <agent>    Target agent: antigravity, claude, cursor, copilot, opencode, codex, all (default: all)
  --dir <path>       Target project directory (default: current directory)
  --no-global        Target project-local paths under --dir instead of user home (~/.gemini, ~/.agents, ~/.claude, ~/.cursor)
  --mcp              Also remove PixelProof MCP server entry from agent MCP config files
  --help, -h         Show help for uninstall-skill command
`);
  process.exit(0);
}

function runUninstallSkill(args: string[]): void {
  const { values } = parseArgs({
    args,
    options: {
      agent: { type: "string", default: "all" },
      dir: { type: "string" },
      global: { type: "boolean", default: true },
      mcp: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
    strict: false,
    allowNegative: true,
    allowPositionals: true,
  });

  if (values.help) {
    printUninstallSkillHelp();
  }

  const results = uninstallSkill({
    agent: values.agent as SupportedAgent,
    projectDir: typeof values.dir === "string" ? values.dir : undefined,
    global: typeof values.global === "boolean" ? values.global : true,
    mcp: Boolean(values.mcp),
  });

  console.log(JSON.stringify({ status: "completed", results }, null, 2));
  process.exit(0);
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  let configPath: string | undefined;
  for (let i = 0; i < rawArgs.length; i++) {
    if (rawArgs[i] === "--config") {
      if (!rawArgs[i + 1] || rawArgs[i + 1].startsWith("--")) printUsageError("--config requires a path");
      configPath = rawArgs[i + 1];
      rawArgs.splice(i, 2);
      i--;
    } else if (rawArgs[i].startsWith("--config=")) {
      configPath = rawArgs[i].slice(9);
      rawArgs.splice(i--, 1);
    }
  }
  try {
    config = loadConfig(configPath);
  } catch (err: any) {
    console.log(JSON.stringify({ status: "failed", error: makeError("config_invalid", err.message) }, null, 2));
    process.exit(1);
  }

  if (rawArgs.length === 0) {
    printUsageError(
      "Missing required command. Supported commands: init, validate, inspect, capture, compare, report, iterate, progress, doctor. Use --help for usage."
    );
  }

  const firstArg = rawArgs[0];

  if (firstArg === "--help" || firstArg === "-h") {
    printRootHelp();
  }

  if (firstArg === "--version" || firstArg === "-v" || firstArg === "version") {
    const version = getPackageVersion();
    if (rawArgs.includes("--json")) {
      console.log(JSON.stringify({ name: "pixelproof-ui", version }, null, 2));
    } else {
      console.log(`pixelproof-ui v${version}`);
    }
    process.exit(0);
  }

  if (firstArg === "init") {
    await runInit(rawArgs.slice(1));
    return;
  }

  if (firstArg === "discover") {
    await runDiscover(rawArgs.slice(1));
    return;
  }

  if (firstArg === "check") {
    await runCheckCommand(rawArgs.slice(1));
    return;
  }

  if (firstArg === "analyze") {
    await runAnalyzeCommand(rawArgs.slice(1));
    return;
  }

  if (firstArg === "slice") {
    await runSliceCommand(rawArgs.slice(1));
    return;
  }

  if (firstArg === "build") {
    runBuildCommand(rawArgs.slice(1));
    return;
  }

  if (firstArg === "mcp") {
    const mcpArgs = rawArgs.slice(1);
    if (mcpArgs.includes("--help") || mcpArgs.includes("-h")) {
      console.log(`Start the PixelProof stdio Model Context Protocol (MCP) server.\n\nUsage:\n  pixelproof mcp\n\nRegister automatically with:\n  pixelproof install-skill --mcp`);
      process.exit(0);
    }
    await runMcpServer(getPackageVersion());
    return;
  }

  if (firstArg === "validate") {
    await runValidate(rawArgs.slice(1));
    return;
  }

  if (firstArg === "inspect") {
    await runInspect(rawArgs.slice(1));
    return;
  }

  if (firstArg === "capture") {
    await runCapture(rawArgs.slice(1));
    return;
  }

  if (firstArg === "compare") {
    await runCompare(rawArgs.slice(1));
    return;
  }

  if (firstArg === "report") {
    await runReport(rawArgs.slice(1));
    return;
  }

  if (firstArg === "iterate") {
    await runIterate(rawArgs.slice(1));
    return;
  }

  if (firstArg === "progress") {
    await runProgress(rawArgs.slice(1));
    return;
  }

  if (firstArg === "doctor") {
    await runDoctor(rawArgs.slice(1));
    return;
  }

  if (firstArg === "install-skill" || firstArg === "setup") {
    runInstallSkill(rawArgs.slice(1));
    return;
  }

  if (firstArg === "uninstall-skill") {
    runUninstallSkill(rawArgs.slice(1));
    return;
  }

  printUsageError(
    `Unknown command: '${firstArg}'. Supported commands: init, validate, inspect, capture, compare, report, iterate, progress, doctor.`
  );
}

main();
