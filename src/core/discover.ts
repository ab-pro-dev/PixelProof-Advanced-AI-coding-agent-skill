/**
 * PixelProof reference auto-discovery coordinator.
 *
 * Infers default localhost URLs via fast non-blocking TCP probes or package.json hints,
 * then delegates deterministic image scanning & manifest generation to Python.
 */

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { makeError } from "./hints.js";
import { runPythonCli } from "./manifest.js";

const COMMON_DEV_PORTS = [5173, 3000, 4321, 8080, 4173, 8000, 4200];
const STANDARD_DEV_PORT_SET = new Set(COMMON_DEV_PORTS);

export interface DiscoverOptions {
  dir?: string;
  referencesDir?: string;
  out?: string;
  baseUrl?: string;
  overwrite?: boolean;
  dryRun?: boolean;
  pythonCommand?: string;
}

function isPortListening(port: number, host = "127.0.0.1", timeoutMs = 150): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (open: boolean) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(open);
      }
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

function inferFrameworkPort(projectDir: string): number | null {
  const pkgPath = path.join(projectDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return null;
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    if ("vite" in deps) return 5173;
    if ("astro" in deps) return 4321;
    if ("@angular/core" in deps) return 4200;
    if ("next" in deps || "react-scripts" in deps || "nuxt" in deps) return 3000;
  } catch {
    // ignore invalid package.json
  }
  return null;
}

export async function findActiveLocalhostUrl(): Promise<string | null> {
  const probes = await Promise.all(
    COMMON_DEV_PORTS.map(async (port) => ({ port, open: await isPortListening(port) }))
  );
  const active = probes.find((p) => p.open);
  return active ? `http://127.0.0.1:${active.port}` : null;
}

export async function resolveEffectiveBaseUrl(
  manifestPath: string,
  explicitBaseUrl?: string
): Promise<{
  baseUrl?: string;
  source: "flag" | "manifest" | "active_port" | "missing";
}> {
  if (typeof explicitBaseUrl === "string" && explicitBaseUrl.trim().length > 0) {
    return { baseUrl: explicitBaseUrl.trim(), source: "flag" };
  }

  let configured: string | undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (typeof raw?.project?.baseUrl === "string" && raw.project.baseUrl.trim().length > 0) {
      configured = raw.project.baseUrl.trim();
    }
  } catch {
    return { baseUrl: undefined, source: "missing" };
  }

  if (!configured) {
    const active = await findActiveLocalhostUrl();
    return active
      ? { baseUrl: active, source: "active_port" }
      : { baseUrl: undefined, source: "missing" };
  }

  try {
    const parsed = new URL(configured);
    const isLocalHost =
      parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1";
    const portNum = parsed.port ? Number.parseInt(parsed.port, 10) : NaN;
    if (isLocalHost && STANDARD_DEV_PORT_SET.has(portNum)) {
      const host = parsed.hostname === "::1" ? "127.0.0.1" : parsed.hostname;
      if (await isPortListening(portNum, host)) {
        return { baseUrl: configured, source: "manifest" };
      }
      const active = await findActiveLocalhostUrl();
      if (active) {
        return { baseUrl: active, source: "active_port" };
      }
    }
  } catch {
    // Keep non-URL values untouched for downstream validation errors
  }

  return { baseUrl: configured, source: "manifest" };
}

export async function inferProjectBaseUrl(
  projectDir: string
): Promise<{ baseUrl: string; source: "active_port" | "framework_hint" | "default" }> {
  const activeUrl = await findActiveLocalhostUrl();
  if (activeUrl) {
    return { baseUrl: activeUrl, source: "active_port" };
  }

  const hintPort = inferFrameworkPort(projectDir);
  if (hintPort !== null) {
    return { baseUrl: `http://127.0.0.1:${hintPort}`, source: "framework_hint" };
  }

  return { baseUrl: "http://127.0.0.1:3000", source: "default" };
}

export async function discoverProject(options: DiscoverOptions = {}): Promise<{
  exitCode: number;
  result: any;
}> {
  const projectDir = path.resolve(options.dir ?? ".");
  const referencesDir = path.resolve(options.referencesDir ?? path.join(projectDir, "references"));
  const outPath = path.resolve(options.out ?? path.join(projectDir, "references.json"));

  let baseUrl = options.baseUrl;
  let baseUrlSource: string = "flag";
  if (!baseUrl) {
    const inferred = await inferProjectBaseUrl(projectDir);
    baseUrl = inferred.baseUrl;
    baseUrlSource = inferred.source;
  }

  const cliArgs = [
    "discover",
    "--references-dir",
    referencesDir,
    "--out",
    outPath,
    "--base-url",
    baseUrl,
  ];
  if (options.overwrite) cliArgs.push("--overwrite");
  if (options.dryRun) cliArgs.push("--dry-run");

  const execRes = await runPythonCli(cliArgs, {
    pythonCommand: options.pythonCommand,
    unavailableCode: "discover_unavailable",
  });

  if (execRes.parsedJson) {
    if (execRes.parsedJson.status === "discovered") {
      execRes.parsedJson.baseUrlSource = baseUrlSource;
      const refs = execRes.parsedJson.manifest?.references;
      const hasTall = Array.isArray(refs) && refs.some((r: any) => r.captureType === "fullPage");
      if (!options.dryRun && hasTall) {
        const slicesDir = path.join(projectDir, ".pixelproof", "slices");
        const sliceRes = await runPythonCli(
          ["slice", "--manifest", outPath, "--out", slicesDir, "--overwrite"],
          { pythonCommand: options.pythonCommand, unavailableCode: "slice_unavailable" }
        );
        if (sliceRes.parsedJson?.status === "sliced" && sliceRes.parsedJson.totalSlices > 0) {
          execRes.parsedJson.slices = sliceRes.parsedJson;
        }
      }
    }
    return {
      exitCode: execRes.exitCode,
      result: execRes.parsedJson,
    };
  }

  return {
    exitCode: 1,
    result: {
      status: "failed",
      error: execRes.error ?? makeError("discover_unavailable", "Failed to run Python discover command."),
    },
  };
}
