/**
 * PixelProof unified single-call verification coordinator (`pixelproof check`).
 *
 * Chains browser screenshot capture + iterative region comparison + progress check
 * + run_summary.json generation into a single deterministic agent tool call.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { captureFromManifest } from "../browser/capture-manifest.js";
import type { ColorSchemeOption, WaitUntilStrategy } from "../browser/capture.js";
import { discoverProject, resolveEffectiveBaseUrl } from "./discover.js";
import { evaluateProjectFollowUps } from "./followups.js";
import { makeError } from "./hints.js";
import { listReferenceImages } from "./init.js";
import { runPythonCli } from "./manifest.js";

export interface CheckOptions {
  manifestPath?: string;
  outputDir?: string;
  baseUrl?: string;
  maxIterations?: number;
  stallWindow?: number;
  readySelector?: string;
  waitUntil?: WaitUntilStrategy;
  timeoutMs?: number;
  regions?: boolean;
  tolerance?: number;
  ssim?: boolean;
  colorScheme?: ColorSchemeOption;
  locale?: string;
  zoom?: number;
  background?: string;
  dimensionMode?: "auto" | "strict" | "overlap";
  pythonCommand?: string;
}

function buildRunSummary(
  manifestPath: string,
  captureRes: any,
  iterateRes: any,
  progressRes: any
) {
  let projectName = "PixelProof Project";
  try {
    const manifestJson = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (manifestJson?.project?.name) {
      projectName = manifestJson.project.name;
    }
  } catch {
    // keep fallback project name
  }

  const refEntries = (iterateRes.references ?? []).map((r: any) => {
    if (r.status === "compared") {
      return {
        referenceId: r.id,
        status: "compared",
        metrics: { mae: r.mae, ...(r.ssim !== undefined ? { ssim: r.ssim } : {}) },
        differingPixels: r.differingPixels,
        ...(r.compositing ? { compositing: r.compositing } : {}),
        ...(r.dimensionComparison ? { dimensionComparison: r.dimensionComparison } : {}),
        ...(r.multidimensional ? { multidimensional: r.multidimensional } : {}),
        artifacts: r.artifacts ?? {
          overlay: `comparison/${r.id}-overlay.png`,
          diff: `comparison/${r.id}-diff.png`,
          sideBySide: `comparison/${r.id}-side-by-side.png`,
        },
      };
    }
    return {
      referenceId: r.id,
      status: "failed",
      error: makeError(r.errorCode ?? "unknown_error", `Comparison failed for ${r.id}`),
    };
  });

  const failedRefs = refEntries.filter((r: any) => r.status !== "compared").length;

  return {
    project: { name: projectName },
    checks: [
      { name: "validate", state: "passed", detail: "Manifest validated" },
      {
        name: "capture",
        state: captureRes.failed === 0 ? "passed" : "failed",
        detail: `${captureRes.captured}/${captureRes.total} routes captured`,
      },
      {
        name: "compare",
        state: failedRefs === 0 ? "passed" : "failed",
        detail: `${refEntries.length - failedRefs}/${refEntries.length} references compared`,
      },
    ],
    references: refEntries,
    iterations: {
      current: iterateRes.iteration,
      remaining: iterateRes.iterationsRemaining,
      stopReason: progressRes.stopReason ?? null,
    },
  };
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function readPngDimensionsQuick(absPath: string): { width: number; height: number } | null {
  try {
    const fd = fs.openSync(absPath, "r");
    try {
      const buf = Buffer.alloc(24);
      const bytesRead = fs.readSync(fd, buf, 0, 24, 0);
      if (bytesRead < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
        return null;
      }
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

async function syncStarterManifestIfNeeded(
  manifestPath: string,
  pythonCommand?: string
): Promise<boolean> {
  if (path.basename(manifestPath) !== "references.json") {
    return false;
  }
  const projectDir = path.dirname(manifestPath);
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const refs = manifest?.references;
    if (!Array.isArray(refs) || refs.length !== 1) return false;
    const starter = refs[0];
    const isStarterPlaceholder =
      starter?.id === "home-desktop" &&
      starter?.image === "references/home-desktop.png" &&
      starter?.captureType === "viewport" &&
      starter?.viewport?.width === 1280 &&
      starter?.viewport?.height === 720;
    if (!isStarterPlaceholder) return false;

    const images = listReferenceImages(projectDir);
    if (images.length === 0) return false;

    if (images.length === 1 && images[0] === "references/home-desktop.png") {
      const dims = readPngDimensionsQuick(path.join(projectDir, "references", "home-desktop.png"));
      if (dims && dims.width === 1280 && dims.height === 720) {
        return false;
      }
    }

    const synced = await discoverProject({
      dir: projectDir,
      overwrite: true,
      pythonCommand,
    });
    return synced.exitCode === 0;
  } catch {
    return false;
  }
}

export async function runCheckWorkflow(options: CheckOptions = {}): Promise<{
  exitCode: number;
  result: any;
}> {
  const manifestPath = path.resolve(options.manifestPath ?? "references.json");
  const outputDir = path.resolve(options.outputDir ?? ".pixelproof");
  const maxIterations = options.maxIterations ?? 5;
  const stallWindow = options.stallWindow ?? 2;
  const useRegions = options.regions ?? true;
  const tolerance = options.tolerance ?? 0;
  const ssim = options.ssim ?? false;

  if (!fs.existsSync(manifestPath)) {
    return {
      exitCode: 1,
      result: {
        status: "failed",
        error: makeError("manifest_missing", `Manifest file not found: ${manifestPath}`),
      },
    };
  }

  // 0. Auto-sync starter references.json if owner dropped real screenshot(s) into references/ after init
  const autoDiscovered = await syncStarterManifestIfNeeded(manifestPath, options.pythonCommand);

  // 0.5. Auto-detect live localhost dev server port when default port isn't open
  const resolvedBase = await resolveEffectiveBaseUrl(manifestPath, options.baseUrl);
  if (resolvedBase.source === "ambiguous") {
    return {
      exitCode: 1,
      result: {
        status: "failed",
        error: makeError(
          "navigation_failed",
          `Multiple candidate localhost dev servers detected (${(resolvedBase.candidates ?? []).join(", ")}); pass --base-url explicitly to select the target application.`
        ),
        candidates: resolvedBase.candidates,
        rejectedPorts: resolvedBase.rejectedPorts,
      },
    };
  }
  if (resolvedBase.source === "rejected") {
    return {
      exitCode: 1,
      result: {
        status: "failed",
        error: makeError(
          "navigation_failed",
          "Auto-detected localhost port(s) belong to an unrelated application; pass --base-url explicitly or start this project's dev server."
        ),
        rejectedPorts: resolvedBase.rejectedPorts,
      },
    };
  }

  // 1. Capture live screenshots from localhost (overwrite final/ per loop)
  const captureRes = await captureFromManifest({
    manifestPath,
    baseUrl: resolvedBase.baseUrl,
    outputDir,
    overwrite: true,
    readySelector: options.readySelector,
    waitUntil: options.waitUntil,
    timeoutMs: options.timeoutMs,
    colorScheme: options.colorScheme,
    locale: options.locale,
    zoom: options.zoom,
    pythonCommand: options.pythonCommand,
  });

  if (captureRes.status === "failed") {
    return {
      exitCode: 1,
      result: captureRes,
    };
  }

  // If zero routes could be captured at all (e.g. server down or timeout), halt without consuming an iteration slot
  if (captureRes.captured === 0) {
    const firstErr = captureRes.results.find((r) => r.error)?.error;
    return {
      exitCode: 1,
      result: {
        status: "failed",
        error:
          firstErr ??
          makeError(
            "navigation_failed",
            `All ${captureRes.total} route capture(s) failed; ensure your localhost dev server is running.`
          ),
        capture: captureRes,
      },
    };
  }

  // 2. Compare & record iteration (with top region bounds when enabled)
  const iterateArgs = [
    "iterate",
    "--max-iterations",
    String(maxIterations),
    "--manifest",
    manifestPath,
    "--actual-dir",
    path.join(outputDir, "final"),
    "--out",
    outputDir,
    "--overwrite",
  ];
  if (useRegions) {
    iterateArgs.push("--regions");
  }
  if (tolerance > 0) {
    iterateArgs.push("--tolerance", String(tolerance));
  }
  if (ssim) {
    iterateArgs.push("--ssim");
  }
  if (options.background) {
    iterateArgs.push("--background", options.background);
  }
  if (options.dimensionMode) {
    iterateArgs.push("--dimension-mode", options.dimensionMode);
  }

  const iterExec = await runPythonCli(iterateArgs, {
    pythonCommand: options.pythonCommand,
    unavailableCode: "iterate_unavailable",
  });

  if (!iterExec.parsedJson) {
    return {
      exitCode: 1,
      result: {
        status: "failed",
        error: iterExec.error ?? makeError("iterate_unavailable", "Failed to run comparison iteration."),
        capture: captureRes,
      },
    };
  }

  const iterateRes = iterExec.parsedJson;
  if (iterateRes.status !== "recorded") {
    return {
      exitCode: 1,
      result: {
        ...iterateRes,
        capture: captureRes,
      },
    };
  }

  // 3. Re-evaluate progress if a non-default stall-window was supplied
  let progressData = iterateRes.progress;
  const statePath = path.join(outputDir, "state", "iterations.json");
  if (stallWindow !== 2 && fs.existsSync(statePath)) {
    const progExec = await runPythonCli(
      ["progress", "--state", statePath, "--stall-window", String(stallWindow)],
      {
        pythonCommand: options.pythonCommand,
        unavailableCode: "progress_unavailable",
      }
    );
    if (progExec.parsedJson && progExec.parsedJson.status === "evaluated") {
      progressData = {
        ...progressData,
        ...progExec.parsedJson,
      };
    }
  }

  // 4. Write run_summary.json cleanly for immediate `pixelproof report`
  const summaryPath = path.join(outputDir, "state", "run_summary.json");
  try {
    fs.mkdirSync(path.dirname(summaryPath), { recursive: true });
    const summaryDoc = buildRunSummary(manifestPath, captureRes, iterateRes, progressData);
    fs.writeFileSync(summaryPath, JSON.stringify(summaryDoc, null, 2) + "\n", "utf8");
  } catch {
    // Non-fatal if summary write hits an unexpected permission issue
  }

  const overallOk = captureRes.failed === 0 && (iterateRes.failedReferences ?? 0) === 0;
  const followUpReport = evaluateProjectFollowUps(path.dirname(manifestPath));
  return {
    exitCode: overallOk ? 0 : 1,
    result: {
      status: overallOk ? "checked" : "partial",
      baseUrl: resolvedBase.baseUrl,
      baseUrlSource: resolvedBase.source,
      ...(autoDiscovered ? { autoDiscovered: true } : {}),
      iteration: iterateRes.iteration,
      iterationsRemaining: iterateRes.iterationsRemaining,
      overLimit: iterateRes.overLimit ?? false,
      capture: {
        total: captureRes.total,
        captured: captureRes.captured,
        failed: captureRes.failed,
      },
      deltas: iterateRes.deltas,
      ...(iterateRes.bestComparison ? { bestComparison: iterateRes.bestComparison } : {}),
      ...(iterateRes.recommendations ? { recommendations: iterateRes.recommendations } : {}),
      ...(iterateRes.responsiveConsistency
        ? { responsiveConsistency: iterateRes.responsiveConsistency }
        : {}),
      progress: progressData,
      references: iterateRes.references,
      summaryPath,
      statePath,
      followUps: followUpReport.followUps,
    },
  };
}
