/**
 * PixelProof reference auto-discovery coordinator.
 *
 * Infers default localhost URLs via fast non-blocking TCP probes or package.json hints,
 * then delegates deterministic image scanning & manifest generation to Python.
 */

import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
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
  classifications?: Record<string, any>;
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

const GENERIC_HTML_TITLES = new Set([
  "vite app",
  "vite + react",
  "vite + react + ts",
  "react app",
  "create next app",
  "document",
  "welcome",
]);

interface ProjectIdentityHints {
  framework: string | null;
  expectedTitle?: string;
  expectedMarker?: string;
}

function readProjectIdentityHints(projectDir: string, manifestProject?: any): ProjectIdentityHints {
  let framework: string | null = null;
  const pkgPath = path.join(projectDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      if ("vite" in deps) framework = "vite";
      else if ("next" in deps) framework = "next";
      else if ("astro" in deps) framework = "astro";
      else if ("@angular/core" in deps) framework = "angular";
      else if ("nuxt" in deps) framework = "nuxt";
    } catch {
      // ignore invalid package.json
    }
  }

  let expectedTitle: string | undefined =
    typeof manifestProject?.expectedTitle === "string" && manifestProject.expectedTitle.trim()
      ? manifestProject.expectedTitle.trim()
      : undefined;
  if (!expectedTitle) {
    for (const relHtml of ["index.html", path.join("public", "index.html")]) {
      const p = path.join(projectDir, relHtml);
      if (!fs.existsSync(p)) continue;
      try {
        const html = fs.readFileSync(p, "utf8").slice(0, 8192);
        const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        const title = m?.[1]?.trim();
        if (title && !GENERIC_HTML_TITLES.has(title.toLowerCase())) {
          expectedTitle = title;
          break;
        }
      } catch {
        // ignore unreadable html
      }
    }
  }

  const expectedMarker =
    typeof manifestProject?.expectedMarker === "string" && manifestProject.expectedMarker.trim()
      ? manifestProject.expectedMarker.trim()
      : undefined;

  return { framework, expectedTitle, expectedMarker };
}

function fetchLocalHttpProbe(
  targetUrl: string,
  timeoutMs = 1000
): Promise<{ ok: boolean; statusCode: number; body: string }> {
  return new Promise((resolve) => {
    const req = http.get(targetUrl, { timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (chunk: Buffer) => {
        if (total < 32768) {
          chunks.push(chunk);
          total += chunk.length;
        }
      });
      res.on("end", () => {
        resolve({
          ok: (res.statusCode ?? 500) < 500,
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, statusCode: 0, body: "" });
    });
    req.on("error", () => {
      resolve({ ok: false, statusCode: 0, body: "" });
    });
  });
}

export async function validateDevServerCandidate(
  candidateUrl: string,
  hints: ProjectIdentityHints
): Promise<{ valid: boolean; reason?: string }> {
  const probe = await fetchLocalHttpProbe(candidateUrl);
  if (!probe.ok) {
    return { valid: false, reason: `HTTP status ${probe.statusCode || "unreachable"}` };
  }

  if (hints.expectedMarker && !probe.body.includes(hints.expectedMarker)) {
    return {
      valid: false,
      reason: `Response missing expected project marker '${hints.expectedMarker}'`,
    };
  }

  if (hints.expectedTitle) {
    const m = probe.body.match(/<title[^>]*>([^<]+)<\/title>/i);
    const actualTitle = m?.[1]?.trim();
    if (actualTitle && actualTitle.toLowerCase() !== hints.expectedTitle.toLowerCase()) {
      return {
        valid: false,
        reason: `HTML <title> '${actualTitle}' does not match project title '${hints.expectedTitle}'`,
      };
    }
  }

  if (hints.framework && hints.framework !== "vite" && probe.body.includes("/@vite/client")) {
    return {
      valid: false,
      reason: `Detected Vite dev server while project expects '${hints.framework}'`,
    };
  }
  if (hints.framework === "vite" && probe.body.includes("/_next/")) {
    return {
      valid: false,
      reason: "Detected Next.js dev server while project expects 'vite'",
    };
  }

  return { valid: true };
}

export async function findActiveLocalhostUrl(
  hints?: ProjectIdentityHints
): Promise<{
  url: string | null;
  ambiguous?: boolean;
  candidates?: string[];
  rejectedPorts: Array<{ baseUrl: string; reason: string }>;
}> {
  const probes = await Promise.all(
    COMMON_DEV_PORTS.map(async (port) => ({ port, open: await isPortListening(port) }))
  );
  const openPorts = probes.filter((p) => p.open);
  const rejectedPorts: Array<{ baseUrl: string; reason: string }> = [];
  const validCandidates: string[] = [];

  for (const p of openPorts) {
    const candidate = `http://127.0.0.1:${p.port}`;
    if (!hints || (!hints.expectedTitle && !hints.expectedMarker && !hints.framework)) {
      const httpProbe = await fetchLocalHttpProbe(candidate);
      if (httpProbe.ok) {
        validCandidates.push(candidate);
      } else {
        rejectedPorts.push({
          baseUrl: candidate,
          reason: `Port ${p.port} did not respond with healthy HTTP status (${httpProbe.statusCode || "unreachable"})`,
        });
      }
      continue;
    }
    const check = await validateDevServerCandidate(candidate, hints);
    if (check.valid) {
      validCandidates.push(candidate);
    } else {
      rejectedPorts.push({ baseUrl: candidate, reason: check.reason ?? "Unrelated application" });
    }
  }

  if (validCandidates.length === 1) {
    return { url: validCandidates[0], candidates: validCandidates, rejectedPorts };
  }
  if (validCandidates.length > 1) {
    return { url: null, ambiguous: true, candidates: validCandidates, rejectedPorts };
  }
  return { url: null, candidates: [], rejectedPorts };
}

export async function resolveEffectiveBaseUrl(
  manifestPath: string,
  explicitBaseUrl?: string
): Promise<{
  baseUrl?: string;
  source: "flag" | "manifest" | "active_port" | "ambiguous" | "rejected" | "missing";
  candidates?: string[];
  rejectedPorts?: Array<{ baseUrl: string; reason: string }>;
}> {
  if (typeof explicitBaseUrl === "string" && explicitBaseUrl.trim().length > 0) {
    return { baseUrl: explicitBaseUrl.trim(), source: "flag" };
  }

  let configured: string | undefined;
  let manifestProject: any;
  const projectDir = path.dirname(path.resolve(manifestPath));
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifestProject = raw?.project;
    if (typeof raw?.project?.baseUrl === "string" && raw.project.baseUrl.trim().length > 0) {
      configured = raw.project.baseUrl.trim();
    }
  } catch {
    return { baseUrl: undefined, source: "missing" };
  }

  const hints = readProjectIdentityHints(projectDir, manifestProject);

  if (!configured) {
    const active = await findActiveLocalhostUrl(hints);
    if (active.url) {
      return { baseUrl: active.url, source: "active_port", rejectedPorts: active.rejectedPorts };
    }
    if (active.ambiguous) {
      return {
        baseUrl: undefined,
        source: "ambiguous",
        candidates: active.candidates,
        rejectedPorts: active.rejectedPorts,
      };
    }
    return active.rejectedPorts.length > 0
      ? { baseUrl: undefined, source: "rejected", rejectedPorts: active.rejectedPorts }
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
      const active = await findActiveLocalhostUrl(hints);
      if (active.url) {
        return { baseUrl: active.url, source: "active_port", rejectedPorts: active.rejectedPorts };
      }
      if (active.ambiguous) {
        return {
          baseUrl: undefined,
          source: "ambiguous",
          candidates: active.candidates,
          rejectedPorts: active.rejectedPorts,
        };
      }
      if (active.rejectedPorts.length > 0) {
        return { baseUrl: undefined, source: "rejected", rejectedPorts: active.rejectedPorts };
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
  const hints = readProjectIdentityHints(projectDir);
  const active = await findActiveLocalhostUrl(hints);
  if (active.url) {
    return { baseUrl: active.url, source: "active_port" };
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

  let tempClsPath: string | null = null;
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
  if (options.classifications && Object.keys(options.classifications).length > 0) {
    tempClsPath = path.join(
      os.tmpdir(),
      `pixelproof-cls-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`
    );
    fs.writeFileSync(tempClsPath, JSON.stringify(options.classifications), "utf8");
    cliArgs.push("--classifications", tempClsPath);
  }

  let execRes: Awaited<ReturnType<typeof runPythonCli>>;
  try {
    execRes = await runPythonCli(cliArgs, {
      pythonCommand: options.pythonCommand,
      unavailableCode: "discover_unavailable",
    });
  } finally {
    if (tempClsPath && fs.existsSync(tempClsPath)) {
      try {
        fs.unlinkSync(tempClsPath);
      } catch {
        // ignore cleanup failure
      }
    }
  }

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
