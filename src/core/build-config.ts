/**
 * PixelProof Phase 4: Interactive and Persistent Build Configuration (`/pixelproof build`).
 *
 * Inspects project architecture, dependencies, references, design-spec, and existing
 * `.pixelproof/build-config.json` before any scaffolding or code generation occurs.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { makeError } from "./hints.js";

export type OperatingMode = "adaptive" | "guided" | "verification-only";

export interface AccuracyTargets {
  maxDifferingPixelsPct: number;
  maxIterations: number;
  tolerance: number;
  useSsim: boolean;
}

export interface BuildDecisions {
  framework: string;
  buildTool: string;
  language: "typescript" | "javascript";
  styling: string;
  componentStrategy: string;
  routingStrategy: string;
  responsiveDesign: string;
  animationLibrary: string;
  implementationScope: string;
  mockData: string;
  interactions: string;
  accessibility: string;
  verificationStrategy: string;
  accuracyTargets: AccuracyTargets;
}

export interface BuildConfigDocument {
  version: 1;
  approved: boolean;
  approvedAt?: string;
  operatingMode?: OperatingMode;
  mode: "existing_project" | "greenfield";
  detected: {
    framework: string | null;
    buildTool: string | null;
    language: "typescript" | "javascript" | null;
    styling: string | null;
    componentLibraries: string[];
    packageManager: string | null;
    routes: string[];
    referenceCount: number;
    hasDesignSpec: boolean;
  };
  decisions: BuildDecisions;
  changeApprovals: {
    frameworkChangeApproved: boolean;
    dependencyInstallApproved: boolean;
    architectureChangeApproved: boolean;
  };
  completedSteps: string[];
  planPath?: string;
}

export interface BuildQuestion {
  key: keyof BuildDecisions;
  question: string;
  options: Array<{ value: string; label: string; recommended?: boolean }>;
  recommendedValue: string;
  reason: string;
}

export interface BuildSessionOptions {
  dir?: string;
  mode?: OperatingMode;
  complexity?: "simple" | "moderate" | "complex";
  interactive?: boolean;
  acceptRecommended?: boolean;
  approve?: boolean;
  approveChanges?: boolean;
  decisions?: Partial<BuildDecisions>;
  edit?: Record<string, any>;
  reset?: boolean;
  nonInteractive?: boolean;
}

const LOCKFILES: Array<[string, string]> = [
  ["package-lock.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lockb", "bun"],
  ["bun.lock", "bun"],
];

export function inspectBuildContext(directory = "."): {
  projectDir: string;
  mode: "existing_project" | "greenfield";
  detected: BuildConfigDocument["detected"];
  references: any[];
  hasMobileRefs: boolean;
  hasTallRefs: boolean;
  hasSections: boolean;
  existingBuildConfig: BuildConfigDocument | null;
} {
  const projectDir = path.resolve(directory);
  const pkgPath = path.join(projectDir, "package.json");
  let pkg: any = null;
  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    } catch {
      pkg = null;
    }
  }

  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };

  // Package manager
  let packageManager: string | null = null;
  for (const [lockfile, mgr] of LOCKFILES) {
    if (fs.existsSync(path.join(projectDir, lockfile))) {
      packageManager = mgr;
      break;
    }
  }

  // Framework & buildTool
  let framework: string | null = null;
  let buildTool: string | null = null;
  if ("next" in deps) {
    framework = "next";
    buildTool = "next";
  } else if ("nuxt" in deps) {
    framework = "nuxt";
    buildTool = "vite";
  } else if ("astro" in deps) {
    framework = "astro";
    buildTool = "astro";
  } else if ("@angular/core" in deps) {
    framework = "angular";
    buildTool = "angular-cli";
  } else if ("svelte" in deps) {
    framework = "svelte";
    buildTool = "vite" in deps ? "vite" : null;
  } else if ("vue" in deps) {
    framework = "vue";
    buildTool = "vite" in deps ? "vite" : null;
  } else if ("react" in deps) {
    framework = "vite" in deps ? "vite-react" : "react";
    buildTool = "vite" in deps ? "vite" : "react-scripts" in deps ? "cra" : null;
  } else if (fs.existsSync(path.join(projectDir, "index.html"))) {
    framework = "html-css";
    buildTool = "vite" in deps ? "vite" : "none";
  }

  // Language
  let language: "typescript" | "javascript" | null = null;
  if ("typescript" in deps || fs.existsSync(path.join(projectDir, "tsconfig.json"))) {
    language = "typescript";
  } else if (pkg || fs.existsSync(path.join(projectDir, "index.html"))) {
    language = "javascript";
  }

  // Styling
  let styling: string | null = null;
  if ("tailwindcss" in deps || fs.existsSync(path.join(projectDir, "tailwind.config.js")) || fs.existsSync(path.join(projectDir, "tailwind.config.ts"))) {
    styling = "tailwind";
  } else if ("styled-components" in deps || "@emotion/react" in deps) {
    styling = "styled-components";
  } else if ("sass" in deps) {
    styling = "scss";
  } else if (pkg || fs.existsSync(path.join(projectDir, "index.html"))) {
    styling = "vanilla-css";
  }

  // Component libraries
  const componentLibraries: string[] = [];
  for (const lib of ["@radix-ui/react-dialog", "@mui/material", "lucide-react", "antd", "@chakra-ui/react"]) {
    if (lib in deps) componentLibraries.push(lib);
  }
  if (fs.existsSync(path.join(projectDir, "components.json"))) {
    componentLibraries.push("shadcn-ui");
  }

  // References
  let references: any[] = [];
  const manifestPath = path.join(projectDir, "references.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (Array.isArray(m?.references)) references = m.references;
    } catch {
      references = [];
    }
  }
  const routes = Array.from(new Set(references.map((r) => String(r?.route ?? "")).filter(Boolean))).sort();
  const hasMobileRefs = references.some((r) => (r?.viewport?.width ?? 1280) <= 500 || r?.deviceScaleFactor === 2);
  const hasTallRefs = references.some((r) => r?.captureType === "fullPage");
  const hasSections = references.some((r) => r?.captureType === "section" || r?.sectionId);

  const hasDesignSpec = fs.existsSync(path.join(projectDir, "design-spec.md"));

  // Existing build-config.json
  let existingBuildConfig: BuildConfigDocument | null = null;
  const buildConfigPath = path.join(projectDir, ".pixelproof", "build-config.json");
  if (fs.existsSync(buildConfigPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(buildConfigPath, "utf8"));
      if (parsed && parsed.version === 1 && parsed.decisions) {
        existingBuildConfig = parsed;
      }
    } catch {
      existingBuildConfig = null;
    }
  }

  const mode: "existing_project" | "greenfield" =
    framework !== null || pkg !== null ? "existing_project" : "greenfield";

  return {
    projectDir,
    mode,
    detected: {
      framework,
      buildTool,
      language,
      styling,
      componentLibraries,
      packageManager,
      routes,
      referenceCount: references.length,
      hasDesignSpec,
    },
    references,
    hasMobileRefs,
    hasTallRefs,
    hasSections,
    existingBuildConfig,
  };
}

export function recommendBuildDecisions(
  ctx: ReturnType<typeof inspectBuildContext>,
  options: { complexity?: "simple" | "moderate" | "complex"; decisions?: Partial<BuildDecisions> } = {}
): BuildDecisions {
  const { detected, mode, hasMobileRefs, hasTallRefs, hasSections } = ctx;
  const routeCount = detected.routes.length;
  const explicitFramework = options.decisions?.framework;
  const requestedInteractions = options.decisions?.interactions;
  const hasRichInteractivity =
    requestedInteractions === "interactive-forms-and-state" ||
    requestedInteractions === "rich-client-app" ||
    options.complexity === "moderate" ||
    options.complexity === "complex";

  let framework = detected.framework;
  let buildTool = detected.buildTool;
  let language: "typescript" | "javascript" = detected.language ?? "typescript";
  let styling = detected.styling ?? "tailwind";
  let componentStrategy = detected.componentLibraries.includes("shadcn-ui")
    ? "shadcn-ui"
    : "custom-components";
  let routingStrategy = "single-page";

  if (mode === "greenfield") {
    if (explicitFramework) {
      framework = explicitFramework;
      buildTool =
        explicitFramework === "next"
          ? "next"
          : explicitFramework === "astro"
            ? "astro"
            : explicitFramework === "html-css"
              ? "none"
              : "vite";
      language = explicitFramework === "html-css" ? "javascript" : "typescript";
      styling = explicitFramework === "html-css" ? "vanilla-css" : "tailwind";
      componentStrategy =
        explicitFramework === "next"
          ? "shadcn-ui"
          : explicitFramework === "html-css"
            ? "semantic-html"
            : "custom-components";
      routingStrategy =
        explicitFramework === "next"
          ? "app-router"
          : explicitFramework === "astro"
            ? "file-based"
            : routeCount > 1
              ? "react-router"
              : "single-page";
    } else if (
      options.complexity === "complex" ||
      (routeCount >= 5 && options.complexity !== "simple")
    ) {
      framework = "next";
      buildTool = "next";
      language = "typescript";
      styling = "tailwind";
      componentStrategy = "shadcn-ui";
      routingStrategy = "app-router";
    } else if (
      routeCount <= 1 &&
      !hasMobileRefs &&
      !hasTallRefs &&
      !hasSections &&
      !hasRichInteractivity
    ) {
      framework = "html-css";
      buildTool = "none";
      language = "javascript";
      styling = "vanilla-css";
      componentStrategy = "semantic-html";
      routingStrategy = "single-page";
    } else {
      framework = "vite-react";
      buildTool = "vite";
      language = "typescript";
      styling = "tailwind";
      componentStrategy = "custom-components";
      routingStrategy = routeCount > 1 ? "react-router" : "single-page";
    }
  } else {
    framework = framework ?? "vite-react";
    buildTool = buildTool ?? (framework === "next" ? "next" : "vite");
    if (framework === "next") routingStrategy = "app-router";
    else if (framework === "astro") routingStrategy = "file-based";
    else if (routeCount > 1) routingStrategy = "react-router";
  }

  return {
    framework,
    buildTool,
    language,
    styling,
    componentStrategy,
    routingStrategy,
    responsiveDesign: hasMobileRefs ? "desktop-and-mobile" : "desktop-first",
    animationLibrary: hasTallRefs ? "css-transitions" : "none",
    implementationScope: routeCount > 1 ? "full-site" : "selected-pages",
    mockData: routeCount >= 3 || hasSections ? "typed-fixtures" : "none",
    interactions: routeCount > 1 ? "basic-navigation" : "visual-only",
    accessibility: "semantic-html-keyboard",
    verificationStrategy: hasSections ? "section-by-section" : "pixelproof-check",
    accuracyTargets: {
      maxDifferingPixelsPct: 1.0,
      maxIterations: 5,
      tolerance: 4,
      useSsim: true,
    },
  };
}

export function buildConfigQuestions(
  ctx: ReturnType<typeof inspectBuildContext>,
  recommended: BuildDecisions,
  completedSteps: string[] = []
): BuildQuestion[] {
  const done = new Set(completedSteps);
  const preserveTech = ctx.mode === "existing_project";

  const catalog: BuildQuestion[] = [
    ...(preserveTech
      ? []
      : [
          {
            key: "framework" as const,
            question: "Which frontend framework and build setup should PixelProof use?",
            recommendedValue: recommended.framework,
            reason:
              recommended.framework === "html-css"
                ? "Single static viewport reference detected — plain HTML/CSS needs zero build overhead."
                : recommended.framework === "next"
                  ? `${ctx.detected.routes.length} routes detected — Next.js App Router fits multi-page apps cleanly.`
                  : "Balanced Vite + React setup for responsive/multi-section references.",
            options: [
              { value: recommended.framework, label: `${recommended.framework} (Recommended)`, recommended: true },
              { value: "vite-react", label: "vite-react (Vite + React)" },
              { value: "next", label: "next (Next.js App Router)" },
              { value: "html-css", label: "html-css (Static HTML + CSS)" },
            ].filter((opt, idx, arr) => arr.findIndex((x) => x.value === opt.value) === idx),
          },
          {
            key: "language" as const,
            question: "Use TypeScript or JavaScript?",
            recommendedValue: recommended.language,
            reason: recommended.language === "typescript" ? "Type safety for multi-component builds." : "Lightweight static output.",
            options: [
              { value: recommended.language, label: `${recommended.language} (Recommended)`, recommended: true },
              { value: recommended.language === "typescript" ? "javascript" : "typescript", label: recommended.language === "typescript" ? "javascript" : "typescript" },
            ],
          },
          {
            key: "styling" as const,
            question: "Which styling system should be used?",
            recommendedValue: recommended.styling,
            reason: recommended.styling === "tailwind" ? "Rapid utility-first pixel tuning." : "Zero-dependency standard CSS.",
            options: [
              { value: recommended.styling, label: `${recommended.styling} (Recommended)`, recommended: true },
              { value: "tailwind", label: "tailwind" },
              { value: "vanilla-css", label: "vanilla-css" },
              { value: "css-modules", label: "css-modules" },
            ].filter((opt, idx, arr) => arr.findIndex((x) => x.value === opt.value) === idx),
          },
        ]),
    {
      key: "responsiveDesign",
      question: "What responsive design target should be implemented?",
      recommendedValue: recommended.responsiveDesign,
      reason: ctx.hasMobileRefs ? "Mobile references detected in references.json." : "Desktop references detected.",
      options: [
        { value: recommended.responsiveDesign, label: `${recommended.responsiveDesign} (Recommended)`, recommended: true },
        { value: "desktop-and-mobile", label: "desktop-and-mobile" },
        { value: "desktop-first", label: "desktop-first" },
        { value: "fixed-viewport", label: "fixed-viewport" },
      ].filter((opt, idx, arr) => arr.findIndex((x) => x.value === opt.value) === idx),
    },
    {
      key: "interactions",
      question: "What level of functional UI interactions and mock data should be included?",
      recommendedValue: recommended.interactions,
      reason: "Balances visual accuracy with realistic interactive states.",
      options: [
        { value: recommended.interactions, label: `${recommended.interactions} (Recommended)`, recommended: true },
        { value: "visual-only", label: "visual-only" },
        { value: "basic-navigation", label: "basic-navigation" },
        { value: "interactive-forms-and-state", label: "interactive-forms-and-state" },
      ].filter((opt, idx, arr) => arr.findIndex((x) => x.value === opt.value) === idx),
    },
    {
      key: "verificationStrategy",
      question: "Which visual verification strategy should run after implementation?",
      recommendedValue: recommended.verificationStrategy,
      reason: ctx.hasSections ? "Section references detected." : "Unified capture + region comparison loop.",
      options: [
        { value: recommended.verificationStrategy, label: `${recommended.verificationStrategy} (Recommended)`, recommended: true },
        { value: "pixelproof-check", label: "pixelproof-check" },
        { value: "section-by-section", label: "section-by-section" },
        { value: "capture-and-compare", label: "capture-and-compare" },
      ].filter((opt, idx, arr) => arr.findIndex((x) => x.value === opt.value) === idx),
    },
  ];

  return catalog.filter((q) => !done.has(q.key));
}

export function generateImplementationPlan(
  config: BuildConfigDocument,
  ctx: ReturnType<typeof inspectBuildContext>
): string {
  const { decisions, detected } = config;
  const routeLines =
    detected.routes.length > 0
      ? detected.routes.map((r) => `- \`${r}\``).join("\n")
      : "- `/` (from reference screenshots)";

  return `# PixelProof Implementation Plan

- **Mode:** \`${config.mode}\`
- **Approved:** \`${config.approved}\` (${config.approvedAt ?? "pending"})
- **Framework / Build Tool:** \`${decisions.framework}\` / \`${decisions.buildTool}\`
- **Language:** \`${decisions.language}\`
- **Styling / Components:** \`${decisions.styling}\` / \`${decisions.componentStrategy}\`
- **Routing / Responsive:** \`${decisions.routingStrategy}\` / \`${decisions.responsiveDesign}\`
- **Animations / Mock Data / Interactions:** \`${decisions.animationLibrary}\` / \`${decisions.mockData}\` / \`${decisions.interactions}\`
- **Accessibility:** \`${decisions.accessibility}\`
- **Verification Strategy:** \`${decisions.verificationStrategy}\` (max ${decisions.accuracyTargets.maxIterations} iterations, tolerance ${decisions.accuracyTargets.tolerance}, SSIM=${decisions.accuracyTargets.useSsim})

## Target Routes (${ctx.references.length} reference(s))
${routeLines}

## Execution Steps
1. Inspect the original reference screenshots and any \`.pixelproof/slices/\` strips directly as primary visual evidence; use \`design-spec.md\` (if present) as supporting evidence.
2. Implement shared layout shell, typography, and theme tokens using \`${decisions.styling}\`.
3. Implement each registered route and section without altering existing project conventions.
4. Connect to the owner-started local dev server and verify via \`pixelproof check --manifest references.json --out .pixelproof\`.
`;
}

export function prepareBuildSession(options: BuildSessionOptions = {}): {
  exitCode: number;
  result: Record<string, any>;
} {
  const ctx = inspectBuildContext(options.dir ?? ".");
  const buildConfigPath = path.join(ctx.projectDir, ".pixelproof", "build-config.json");
  const planPath = path.join(ctx.projectDir, ".pixelproof", "implementation-plan.md");

  const baseConfig: BuildConfigDocument | null = options.reset ? null : ctx.existingBuildConfig;
  const operatingMode: OperatingMode =
    options.mode ?? baseConfig?.operatingMode ?? "adaptive";
  const recommended = recommendBuildDecisions(ctx, {
    complexity: options.complexity,
    decisions: options.decisions,
  });

  const mergedDecisions: BuildDecisions = {
    ...(baseConfig?.decisions ?? recommended),
    ...(options.decisions ?? {}),
    ...(options.edit ?? {}),
    accuracyTargets: {
      ...(baseConfig?.decisions?.accuracyTargets ?? recommended.accuracyTargets),
      ...(options.decisions?.accuracyTargets ?? {}),
      ...(options.edit?.accuracyTargets ?? {}),
    },
  };

  const completedSteps = new Set<string>(baseConfig?.completedSteps ?? []);
  for (const k of Object.keys(options.decisions ?? {})) completedSteps.add(k);
  for (const k of Object.keys(options.edit ?? {})) completedSteps.add(k);

  // Enforce explicit approval before changing an existing project's detected technology stack
  if (ctx.mode === "existing_project" && !options.approveChanges) {
    const frameworkChanged =
      ctx.detected.framework && mergedDecisions.framework !== ctx.detected.framework;
    const languageChanged =
      ctx.detected.language && mergedDecisions.language !== ctx.detected.language;
    const stylingChanged =
      ctx.detected.styling && mergedDecisions.styling !== ctx.detected.styling;
    if (frameworkChanged || languageChanged || stylingChanged) {
      return {
        exitCode: 1,
        result: {
          status: "failed",
          canGenerateCode: false,
          error: makeError(
            "approval_required",
            "Requested build decisions change detected framework, language, or styling in an existing project; pass --approve-changes to confirm."
          ),
          detected: ctx.detected,
          requestedDecisions: mergedDecisions,
        },
      };
    }
  }

  const hasExplicitStackChoice = Boolean(
    options.decisions?.framework || options.decisions?.language || options.decisions?.styling
  );
  const shouldApprove = Boolean(
    operatingMode === "verification-only" ||
      options.acceptRecommended ||
      options.approve ||
      options.nonInteractive ||
      (operatingMode === "adaptive" && (hasExplicitStackChoice || options.interactive === false)) ||
      (baseConfig?.approved && Object.keys(options.edit ?? {}).length > 0)
  );

  // If already approved and no edits/reset/mode-change requested, resume directly without repeating questions
  if (
    baseConfig?.approved &&
    !options.reset &&
    !options.edit &&
    !options.decisions &&
    !options.acceptRecommended &&
    (!options.mode || options.mode === baseConfig.operatingMode)
  ) {
    return {
      exitCode: 0,
      result: {
        status: "approved",
        resumed: true,
        approved: true,
        canGenerateCode: true,
        operatingMode,
        verificationOnly: operatingMode === "verification-only",
        buildConfigPath,
        planPath,
        config: baseConfig,
      },
    };
  }

  const pendingQuestions =
    operatingMode === "verification-only"
      ? []
      : buildConfigQuestions(ctx, mergedDecisions, Array.from(completedSteps));
  const numberedPromptText = pendingQuestions
    .map(
      (q, i) =>
        `${i + 1}. **${q.question}**\n` +
        q.options.map((opt, oi) => `   ${String.fromCharCode(97 + oi)}) ${opt.label}`).join("\n")
    )
    .join("\n\n");

  if (!shouldApprove) {
    return {
      exitCode: 0,
      result: {
        status: "needs_approval",
        approved: false,
        canGenerateCode: false,
        operatingMode,
        mode: ctx.mode,
        detected: ctx.detected,
        recommendedDecisions: mergedDecisions,
        pendingQuestions,
        numberedPromptText,
        existingConfig: baseConfig,
      },
    };
  }

  const allKeys = Object.keys(mergedDecisions);
  const configDoc: BuildConfigDocument = {
    version: 1,
    approved: true,
    approvedAt: new Date().toISOString(),
    operatingMode,
    mode: ctx.mode,
    detected: ctx.detected,
    decisions: mergedDecisions,
    changeApprovals: {
      frameworkChangeApproved: Boolean(options.approveChanges),
      dependencyInstallApproved: Boolean(options.approveChanges || ctx.mode === "greenfield"),
      architectureChangeApproved: Boolean(options.approveChanges),
    },
    completedSteps: allKeys,
    planPath: ".pixelproof/implementation-plan.md",
  };

  const planMarkdown = generateImplementationPlan(configDoc, ctx);
  fs.mkdirSync(path.dirname(buildConfigPath), { recursive: true });
  fs.writeFileSync(buildConfigPath, JSON.stringify(configDoc, null, 2) + "\n", "utf8");
  fs.writeFileSync(planPath, planMarkdown, "utf8");

  return {
    exitCode: 0,
    result: {
      status: "approved",
      resumed: Boolean(baseConfig),
      approved: true,
      canGenerateCode: true,
      operatingMode,
      verificationOnly: operatingMode === "verification-only",
      buildConfigPath,
      planPath,
      config: configDoc,
      planMarkdown,
    },
  };
}
