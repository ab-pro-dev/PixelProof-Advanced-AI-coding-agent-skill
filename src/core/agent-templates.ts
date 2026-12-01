/**
 * Reusable prompt templates and slash-command workflows for AI coding agents.
 */

export interface SlashCommandTemplate {
  /** Base filename without extension (e.g., "pixelproof", "pixelproof-init") */
  id: string;
  /** Subcommand name under namespaces like .claude/commands/pixelproof/<subName>.md */
  claudeSubName?: string;
  description: string;
  body: string;
}

export const PIXELPROOF_FRONTMATTER = `---
name: pixelproof
description: Use when rebuilding, cloning, or visually verifying a multi-page website or frontend UI component from screenshot references. Provides deterministic visual verification, Playwright browser capture, region-based diff metrics, and iterative refinement tracking.
---`;

export const WORKFLOW_SECTION_SNIPPET = `\n\n## PixelProof Visual Verification Workflow\n` +
  `When reconstructing UI from screenshot references, use the PixelProof CLI (\`pixelproof-ui\`) or slash commands (\`/pixelproof init\`, \`/pixelproof verify\`):\n` +
  `- Auto-register: If \`references.json\` is missing, auto-discover all screenshot images in \`references/\`, detect dimensions, and generate \`references.json\`.\n` +
  `- Validate: \`pixelproof validate --manifest <path>\`\n` +
  `- Inspect: \`pixelproof inspect --project <dir>\`\n` +
  `- Capture: \`pixelproof capture --manifest <path> --out <dir>\`\n` +
  `- Compare: \`pixelproof compare --id <id> --reference <path> --actual <path> --out <dir> --regions\`\n` +
  `- Iterate: \`pixelproof iterate --manifest <path> --actual-dir <dir> --out <dir>\`\n` +
  `- Progress: \`pixelproof progress --state <statePath>\`\n` +
  `- Report: \`pixelproof report --summary <summaryPath> --out <dir>\`\n`;

export function ensureSkillFrontmatter(skillContent: string): string {
  if (skillContent.trim().startsWith("---")) {
    return skillContent;
  }
  return `${PIXELPROOF_FRONTMATTER}\n\n${skillContent}`;
}

export const SLASH_COMMAND_TEMPLATES: SlashCommandTemplate[] = [
  {
    id: "pixelproof",
    description:
      "Run PixelProof visual verification workflows (/pixelproof, /pixelproof init, verify, doctor, report)",
    body: `# Workflow: pixelproof

Load and follow the \`pixelproof\` skill instructions (\`SKILL.md\`).

Requested subcommand or context: \`$ARGUMENTS\`

## Subcommand Routing
- If \`$ARGUMENTS\` starts with \`init\`:
  1. Run \`pixelproof doctor\` to verify Node, Python, Pillow, NumPy, and Chromium readiness.
  2. Run \`pixelproof init --dry-run [paths...]\` (or MCP \`pixelproof_init\` with \`dryRun: true\`) first to discover any screenshots placed in the project root or \`references/\`, detect SHA-256 duplicates, filter out likely app assets (\`favicon\`, \`logo\`, small icons), and inspect dimensions/tall \`fullPage\` candidates without moving files yet.
  3. Visually inspect the discovered candidate screenshots (and run \`pixelproof analyze\` / temporary \`pixelproof slice\` on tall pages if needed) to classify page types, routes, multi-page groupings, and clean target filenames. If any screenshot's page type or route is ambiguous, mark it \`uncertain: true\` and report it clearly to the user instead of silently guessing.
  4. Apply confirmed classifications via \`pixelproof init --classifications <json>\` (or MCP \`pixelproof_init\`) to transactionally move & rename screenshots into \`references/\`, generate \`references.json\` + \`pixelproof.config.json\`, and slice tall pages into \`.pixelproof/slices/\`.
  5. Do **not** begin frontend implementation during \`init\` — present the standardized post-init summary (\`initSummary\`: status, discovered/imported counts, pages & sections, routes, project state, and any uncertain/skipped/duplicate issues) followed by the context-aware \`followUps\` options (use a native selectable prompt if your agent UI supports it, otherwise display \`followUps.numberedText\`). Never auto-execute any follow-up without explicit user choice.
- If \`$ARGUMENTS\` starts with \`build\`:
  1. Run \`pixelproof build\` (or MCP \`pixelproof_build\`) first to inspect existing project architecture, dependencies, \`references.json\`, \`design-spec.md\`, and any existing \`.pixelproof/build-config.json\`.
  2. **Never scaffold, install dependencies, or generate frontend code while \`canGenerateCode === false\` (\`status === "needs_approval"\`).**
  3. Present \`pendingQuestions\` using native interactive UI if supported (or \`numberedPromptText\` otherwise), allowing the user to accept all recommended options or customize selections. For existing projects, preserve detected technologies unless the user explicitly approves changes (\`--approve-changes\`).
  4. Once approved, persist \`.pixelproof/build-config.json\` and \`.pixelproof/implementation-plan.md\` via \`pixelproof build --accept-recommended\` / \`--approve\`, then implement strictly according to the approved plan.
- If \`$ARGUMENTS\` starts with \`verify\` or \`check\`:
  1. Confirm the local dev server is running (connect-only, localhost only; \`pixelproof check\` auto-detects live ports like \`5173\`/\`3000\`/\`4321\`/\`8080\` when needed).
  2. Run \`pixelproof check --manifest references.json --out .pixelproof\` (auto-syncs placeholder manifests if screenshots were added to \`references/\`, captures, compares regions, tracks progress, and writes \`run_summary.json\`).
  3. Inspect \`topRegions\` pixel coordinates and \`overlay.png\` / \`diff.png\` before fixing CSS/layout root causes.
- If \`$ARGUMENTS\` starts with \`doctor\`:
  Run \`pixelproof doctor\` and report any failed checks with actionable fixes.
- If \`$ARGUMENTS\` starts with \`report\`:
  Run \`pixelproof report --summary .pixelproof/state/run_summary.json --out .pixelproof --overwrite\` and present measured results honestly.
- Otherwise (1-message build, no arguments, or after user dropped screenshots in \`references/\`):
  1. **Zero-friction setup:** If the user attached/pasted screenshot(s) or image path(s) and \`references/\` has not been populated yet, import/initialize them first via \`pixelproof init <paths...>\` (saving any inline chat screenshot cleanly under \`references/\` first if needed). If \`references/\` already contains new images that do not match a starter/stale \`references.json\`, run \`pixelproof discover --overwrite\` first so dimensions, \`fullPage\` flags, and \`.pixelproof/slices/\` are up to date.
  2. Run \`pixelproof analyze --manifest references.json --markdown\`, inspect any \`.pixelproof/slices/\` strips, implement the UI cleanly, and verify in a loop with \`pixelproof check --manifest references.json --out .pixelproof\` through final report.`,
  },
  {
    id: "pixelproof-init",
    claudeSubName: "init",
    description:
      "Initialize PixelProof in the current project from screenshot references",
    body: `# Workflow: pixelproof init

Initialize PixelProof in the target project directory (\`$ARGUMENTS\` or \`.\` if omitted):

1. Run \`pixelproof doctor\` to verify Node >= 20, Python >= 3.12, Pillow, NumPy, and Playwright Chromium.
2. Run \`pixelproof init --dry-run\` (with any explicit paths from \`$ARGUMENTS\` if provided) or MCP \`pixelproof_init\` (\`dryRun: true\`) to discover screenshots in the project root or \`references/\`, check SHA-256 duplicates, and skip likely app assets without moving files yet.
3. Visually inspect the candidate screenshots (and run \`pixelproof analyze\` / \`pixelproof slice\` on tall pages when helpful) to determine semantic page types, routes, multi-page groupings, and clean filenames. Report any uncertain page classifications explicitly instead of silently guessing.
4. Execute \`pixelproof init --classifications <json>\` (or MCP \`pixelproof_init\` with \`classifications\`) to safely move & rename confirmed screenshots into \`references/\`, write \`references.json\` + \`pixelproof.config.json\`, and generate \`.pixelproof/slices/\`.
5. Run \`pixelproof validate --manifest references.json\` and present a consistent post-init summary containing:
   - Initialization status & discovered/imported reference counts
   - Detected pages, sections, and registered routes
   - Current project state (\`initSummary.projectState\`)
   - Any reference issues, skipped assets, duplicates, or uncertain classifications
   - Context-aware recommended next actions from \`followUps\` (render via native selectable UI if supported, or display \`followUps.numberedText\` as numbered choices with commands/prompts). **Never auto-execute follow-up actions or begin frontend code implementation during \`init\`.**`,
  },
  {
    id: "pixelproof-build",
    claudeSubName: "build",
    description:
      "Configure build stack, persist .pixelproof/build-config.json, and generate implementation plan before coding",
    body: `# Workflow: pixelproof build

Run interactive or non-interactive build configuration before writing any frontend code (\`$ARGUMENTS\`):

1. Run \`pixelproof build\` (or MCP \`pixelproof_build\`) in the project root to inspect existing frameworks, styling, language, dependencies, \`references.json\`, \`design-spec.md\`, and any existing \`.pixelproof/build-config.json\`.
2. If \`canGenerateCode\` is \`false\` (\`status: "needs_approval"\`), **do not scaffold, install dependencies, or generate frontend code**. Ask \`pendingQuestions\` via native interactive UI when available (or show \`numberedPromptText\`), and support accepting all recommended options or custom edits.
3. For existing projects, preserve detected technologies and ask for explicit approval (\`--approve-changes\`) before changing frameworks, dependencies, or architecture.
4. Once approved (\`pixelproof build --accept-recommended\` or \`--approve\`), follow \`.pixelproof/implementation-plan.md\` to build the frontend and verify with \`pixelproof check\`.`,
  },
  {
    id: "pixelproof-verify",
    claudeSubName: "verify",
    description:
      "Capture localhost screenshots, compare against references, and refine top visual diffs",
    body: `# Workflow: pixelproof verify

Run one visual verification and refinement check using PixelProof (\`$ARGUMENTS\`):

1. Ensure \`references.json\` is valid (\`pixelproof validate --manifest references.json\`) and the owner-started localhost server is reachable.
2. Run single-call verification: \`pixelproof check --manifest references.json --out .pixelproof\`.
3. If differing pixels remain and no stop reason prevents refinement, inspect \`topRegions\` bounds and \`diff.png\` / \`overlay.png\`, fix the shared component or layout root cause, and re-run \`pixelproof check\`.`,
  },
];

export function renderWorkflowCommand(template: SlashCommandTemplate): string {
  return `---\nname: ${template.id}\ndescription: ${template.description}\n---\n\n${template.body}\n`;
}

export function renderClaudeCommand(template: SlashCommandTemplate): string {
  return `---\ndescription: ${template.description}\n---\n\n${template.body}\n`;
}
