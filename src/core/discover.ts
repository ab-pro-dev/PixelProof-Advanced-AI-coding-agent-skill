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

const COMMON_DEV_PORTS = [5173, 3000, 4321, 8080, 4173, 8000];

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

export async function inferProjectBaseUrl(
  projectDir: string
): Promise<{ baseUrl: string; source: "active_port" | "framework_hint" | "default" }> {
  const probes = await Promise.all(
    COMMON_DEV_PORTS.map(async (port) => ({ port, open: await isPortListening(port) }))
  );
  const active = probes.find((p) => p.open);
  if (active) {
    return { baseUrl: `http://127.0.0.1:${active.port}`, source: "active_port" };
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
