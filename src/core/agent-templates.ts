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
  2. Parse any screenshot file paths included after \`init\` (or check \`references/\` if already present). Run \`pixelproof init [paths...]\` — this creates \`references/\`, copies imported screenshots in cleanly, generates \`pixelproof.config.json\` + \`references.json\`, detects \`fullPage\` tall pages, and slices tall images into \`.pixelproof/slices/\` automatically.
  3. If screenshots are present in \`references/\`, run \`pixelproof inspect --project .\`, \`pixelproof analyze --manifest references.json --markdown\`, and \`pixelproof validate --manifest references.json\`. If \`references/\` is still empty after starter init, tell the user they can now drop screenshot(s) into \`references/\` and run \`/pixelproof\`.
  4. If \`.pixelproof/slices/\` contains cropped strips, inspect those slices so every word and detail is razor-sharp.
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
2. Check \`$ARGUMENTS\`: if screenshot paths are provided (or attached by the user), pass them straight to \`pixelproof init <path1> [path2...]\`. Otherwise run \`pixelproof init\` in the project root. This automatically creates \`references/\`, copies any imported screenshots in, writes \`references.json\` + \`pixelproof.config.json\`, tags tall pages as \`fullPage\`, and generates readable \`.pixelproof/slices/\`.
3. If \`references/\` already contains screenshot images, run \`pixelproof inspect --project .\`, \`pixelproof analyze --manifest references.json --markdown\`, and \`pixelproof validate --manifest references.json\`, and inspect any \`.pixelproof/slices/\` strips. If \`references/\` is still empty, tell the user to drop their screenshot(s) into \`references/\` and reply with \`/pixelproof\` (no manual flags needed).`,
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
