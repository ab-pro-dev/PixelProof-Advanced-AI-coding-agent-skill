/**
 * Shared PixelProof follow-up action catalog and state-aware recommendation engine.
 *
 * Ensures consistent post-init summaries and context-aware next actions across
 * all supported AI coding agents (Antigravity, Claude Code, Cursor, Copilot,
 * OpenCode, Codex) without depending on any proprietary UI.
 *
 * Rules:
 * - Never auto-execute follow-up actions (`autoExecute: false`).
 * - Never recommend verification before an implementation exists.
 * - Never recommend rebuilding when only minor visual refinement is needed.
 */

import * as fs from "node:fs";
import * as path from "node:path";

export type FollowUpActionId =
  | "analyze_design"
  | "build_website"
  | "review_references"
  | "fix_references"
  | "review_design_spec"
  | "inspect_project"
  | "verify_implementation"
  | "refine_implementation"
  | "show_progress"
  | "generate_report"
  | "show_help";

export type ProjectLifecycleState =
  | "empty"
  | "references_ready"
  | "implemented_unverified"
  | "needs_refinement"
  | "verified_clean";

export interface FollowUpCatalogEntry {
  id: FollowUpActionId;
  label: string;
  kind: "cli" | "skill";
  command?: string;
  prompt: string;
  description: string;
}

export interface FollowUpRecommendation extends FollowUpCatalogEntry {
  recommended: boolean;
}

export const FOLLOW_UP_CATALOG: Record<FollowUpActionId, FollowUpCatalogEntry> = {
  analyze_design: {
    id: "analyze_design",
    label: "Analyze design",
    kind: "cli",
    command: "pixelproof analyze --manifest references.json --markdown",
    prompt: "Analyze the reference screenshots and extract design tokens and layout bands.",
    description: "Extract palette hex swatches, theme polarity, layout bands, and starter design-spec.md.",
  },
  build_website: {
    id: "build_website",
    label: "Build website",
    kind: "skill",
    prompt: "Build the frontend implementation matching references/ and design-spec.md.",
    description: "Implement the frontend UI faithfully from the registered references.",
  },
  review_references: {
    id: "review_references",
    label: "Review references",
    kind: "skill",
    prompt: "Inspect references/, references.json, and any .pixelproof/slices/ strips.",
    description: "Review registered screenshots, routes, sections, and cropped readable strips.",
  },
  fix_references: {
    id: "fix_references",
    label: "Fix references",
    kind: "cli",
    command: "pixelproof discover --overwrite",
    prompt: "Clarify uncertain classifications or update references.json via pixelproof discover --overwrite.",
    description: "Resolve uncertain routes, section alignment, or missing/invalid reference entries.",
  },
  review_design_spec: {
    id: "review_design_spec",
    label: "Review design specification",
    kind: "skill",
    prompt: "Review design-spec.md against references/ before editing code.",
    description: "Inspect the written visual design specification for layout, colors, and typography.",
  },
  inspect_project: {
    id: "inspect_project",
    label: "Inspect project",
    kind: "cli",
    command: "pixelproof inspect --project .",
    prompt: "Inspect the project directory to detect framework, package manager, and scripts.",
    description: "Read-only inspection of framework, dependencies, styling setup, and git status.",
  },
  verify_implementation: {
    id: "verify_implementation",
    label: "Verify implementation",
    kind: "cli",
    command: "pixelproof check --manifest references.json --out .pixelproof",
    prompt: "Run /pixelproof verify to capture localhost screenshots and compare against references.",
    description: "Capture live localhost screenshots and compute pixel/region diffs.",
  },
  refine_implementation: {
    id: "refine_implementation",
    label: "Refine implementation",
    kind: "skill",
    prompt: "Inspect topRegions and .pixelproof/comparison/*-diff.png to fix visual root causes.",
    description: "Fix prioritized CSS/layout differences identified by the latest comparison.",
  },
  show_progress: {
    id: "show_progress",
    label: "Show progress",
    kind: "cli",
    command: "pixelproof progress --state .pixelproof/state/iterations.json",
    prompt: "Show iteration history, deltas, regressions, and stop reasons.",
    description: "Inspect convergence across verification iterations.",
  },
  generate_report: {
    id: "generate_report",
    label: "Generate report",
    kind: "cli",
    command: "pixelproof report --summary .pixelproof/state/run_summary.json --out .pixelproof --overwrite",
    prompt: "Generate final report.json and report.md from the latest verification run.",
    description: "Produce audit-ready Markdown and JSON visual verification reports.",
  },
  show_help: {
    id: "show_help",
    label: "Show help",
    kind: "cli",
    command: "pixelproof --help",
    prompt: "Show available PixelProof commands and workflows.",
    description: "Display CLI commands, slash workflows, and usage options.",
  },
};

export interface EvaluateFollowUpsContext {
  initializationStatus?: string;
  importedCount?: number;
  discoveredCount?: number;
  uncertainClassifications?: any[];
  skippedAssets?: any[];
  duplicatesSkipped?: any[];
  manifest?: any;
}

const IMPL_SOURCE_DIRS = ["src", "app", "pages", "components", "public", "dist"];
const IMPL_ENTRY_FILES = ["index.html", "package.json", "vite.config.ts", "vite.config.js", "next.config.js", "next.config.mjs"];

function detectHasImplementation(projectDir: string): boolean {
  for (const rel of IMPL_ENTRY_FILES) {
    const p = path.join(projectDir, rel);
    if (!fs.existsSync(p)) continue;
    if (rel === "package.json") {
      try {
        const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
        const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        const hasFramework = Object.keys(deps).some((k) =>
          ["react", "next", "vite", "vue", "nuxt", "astro", "svelte", "@angular/core"].includes(k)
        );
        if (hasFramework || pkg.scripts?.dev || pkg.scripts?.build) {
          // Still confirm at least an entry file or source dir exists if it's only a bare package.json
          if (fs.existsSync(path.join(projectDir, "index.html"))) return true;
        }
      } catch {
        // ignore invalid package.json
      }
    } else {
      return true;
    }
  }
  for (const dirName of IMPL_SOURCE_DIRS) {
    const d = path.join(projectDir, dirName);
    if (fs.existsSync(d) && fs.statSync(d).isDirectory()) {
      try {
        if (fs.readdirSync(d).length > 0) return true;
      } catch {
        // ignore
      }
    }
  }
  return false;
}

function readLatestIterationState(projectDir: string): {
  hasIterations: boolean;
  hasSummary: boolean;
  totalDiffPixels: number | null;
  stopReason: string | null;
} {
  const iterPath = path.join(projectDir, ".pixelproof", "state", "iterations.json");
  const summaryPath = path.join(projectDir, ".pixelproof", "state", "run_summary.json");
  const hasSummary = fs.existsSync(summaryPath);

  if (!fs.existsSync(iterPath)) {
    return { hasIterations: false, hasSummary, totalDiffPixels: null, stopReason: null };
  }

  try {
    const state = JSON.parse(fs.readFileSync(iterPath, "utf8"));
    const history = Array.isArray(state?.iterations) ? state.iterations : [];
    if (history.length === 0) {
      return { hasIterations: false, hasSummary, totalDiffPixels: null, stopReason: null };
    }
    const latest = history[history.length - 1];
    const rawRefs = latest?.references;
    const refs = Array.isArray(rawRefs)
      ? rawRefs
      : rawRefs && typeof rawRefs === "object"
        ? Object.values(rawRefs)
        : [];
    const totalDiffPixels = refs.reduce(
      (sum: number, r: any) => sum + (typeof r?.differingPixels === "number" ? r.differingPixels : 0),
      0
    );
    const stopReason = typeof state?.stopReason === "string" ? state.stopReason : null;
    return { hasIterations: true, hasSummary, totalDiffPixels, stopReason };
  } catch {
    return { hasIterations: false, hasSummary, totalDiffPixels: null, stopReason: null };
  }
}

export function evaluateProjectFollowUps(
  directory = ".",
  ctx: EvaluateFollowUpsContext = {}
): {
  summary: {
    initializationStatus: string;
    discoveredCount: number;
    importedCount: number;
    pages: string[];
    sections: Array<{
      id: string;
      pageId?: string;
      sectionId?: string;
      sectionOrder?: number;
      route: string;
      captureType: string;
    }>;
    routes: string[];
    projectState: ProjectLifecycleState;
    issues: {
      uncertainClassifications: any[];
      skippedAssets: any[];
      duplicatesSkipped: any[];
    };
  };
  followUps: {
    autoExecute: false;
    actions: FollowUpRecommendation[];
    numberedText: string;
  };
} {
  const projectDir = path.resolve(directory);
  const manifestPath = path.join(projectDir, "references.json");

  let manifestDoc = ctx.manifest;
  if (!manifestDoc && fs.existsSync(manifestPath)) {
    try {
      manifestDoc = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch {
      manifestDoc = null;
    }
  }

  const refs: any[] = Array.isArray(manifestDoc?.references) ? manifestDoc.references : [];
  const routes = Array.from(new Set(refs.map((r) => String(r?.route ?? "")).filter(Boolean))).sort();
  const pages = Array.from(
    new Set(
      refs
        .map((r) => String(r?.pageId ?? r?.route ?? ""))
        .filter(Boolean)
    )
  ).sort();
  const sections = refs.map((r) => ({
    id: String(r?.id ?? ""),
    ...(r?.pageId ? { pageId: String(r.pageId) } : {}),
    ...(r?.sectionId ? { sectionId: String(r.sectionId) } : {}),
    ...(typeof r?.sectionOrder === "number" ? { sectionOrder: r.sectionOrder } : {}),
    route: String(r?.route ?? "/"),
    captureType: String(r?.captureType ?? "viewport"),
  }));

  const uncertain = ctx.uncertainClassifications ?? [];
  const skippedAssets = ctx.skippedAssets ?? [];
  const duplicatesSkipped = ctx.duplicatesSkipped ?? [];
  const discoveredCount = ctx.discoveredCount ?? refs.length;
  const importedCount = ctx.importedCount ?? 0;

  const hasDesignSpec = fs.existsSync(path.join(projectDir, "design-spec.md"));
  const hasImplementation = detectHasImplementation(projectDir);
  const iterInfo = readLatestIterationState(projectDir);
  let operatingMode: string | null = null;
  const buildConfigPath = path.join(projectDir, ".pixelproof", "build-config.json");
  if (fs.existsSync(buildConfigPath)) {
    try {
      const bc = JSON.parse(fs.readFileSync(buildConfigPath, "utf8"));
      if (typeof bc?.operatingMode === "string") operatingMode = bc.operatingMode;
    } catch {
      // ignore invalid build-config.json
    }
  }

  let projectState: ProjectLifecycleState;
  if (refs.length === 0) {
    projectState = "empty";
  } else if (!hasImplementation) {
    projectState = "references_ready";
  } else if (!iterInfo.hasIterations) {
    projectState = "implemented_unverified";
  } else if (iterInfo.totalDiffPixels !== null && iterInfo.totalDiffPixels > 0 && iterInfo.stopReason !== "no_differences") {
    projectState = "needs_refinement";
  } else {
    projectState = "verified_clean";
  }

  const orderedIds: FollowUpActionId[] = [];
  const pushUnique = (id: FollowUpActionId) => {
    if (!orderedIds.includes(id)) orderedIds.push(id);
  };

  if (uncertain.length > 0 || projectState === "empty") {
    pushUnique("fix_references");
    pushUnique("review_references");
  }

  if (projectState === "references_ready") {
    if (operatingMode !== "verification-only") {
      if (!hasDesignSpec) pushUnique("analyze_design");
      else pushUnique("review_design_spec");
      pushUnique("review_references");
      pushUnique("build_website");
      pushUnique("inspect_project");
    } else {
      pushUnique("verify_implementation");
      pushUnique("review_references");
    }
  } else if (projectState === "implemented_unverified") {
    pushUnique("verify_implementation");
    if (operatingMode !== "verification-only") {
      if (!hasDesignSpec) pushUnique("analyze_design");
      else pushUnique("review_design_spec");
    }
    pushUnique("inspect_project");
    pushUnique("review_references");
  } else if (projectState === "needs_refinement") {
    pushUnique("refine_implementation");
    pushUnique("verify_implementation");
    pushUnique("show_progress");
    if (iterInfo.hasSummary) pushUnique("generate_report");
  } else if (projectState === "verified_clean") {
    if (iterInfo.hasSummary) pushUnique("generate_report");
    pushUnique("show_progress");
    pushUnique("verify_implementation");
  }

  pushUnique("show_help");

  const actions: FollowUpRecommendation[] = orderedIds.map((id, idx) => ({
    ...FOLLOW_UP_CATALOG[id],
    recommended: idx < 3,
  }));

  const numberedText = actions
    .map((a, idx) => {
      const target = a.command ? `\`${a.command}\`` : a.prompt;
      return `${idx + 1}. **${a.label}** — ${target}`;
    })
    .join("\n");

  return {
    summary: {
      initializationStatus: ctx.initializationStatus ?? (refs.length > 0 ? "ready" : "empty"),
      discoveredCount,
      importedCount,
      pages,
      sections,
      routes,
      projectState,
      issues: {
        uncertainClassifications: uncertain,
        skippedAssets,
        duplicatesSkipped,
      },
    },
    followUps: {
      autoExecute: false,
      actions,
      numberedText,
    },
  };
}
