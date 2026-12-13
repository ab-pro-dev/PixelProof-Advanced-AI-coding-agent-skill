/**
 * Reusable prompt templates and slash-command workflows for AI coding agents.
 * Shares one canonical, lightweight adaptive policy across all supported adapters.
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
description: Optional visual verification toolkit for AI coding agents (/pixelproof, /pixelproof init, /pixelproof build, /pixelproof verify). Preserves native visual reasoning with deterministic Playwright capture and diffing.
---`;

export const CANONICAL_WORKFLOW_POLICY =
  `- Inspect original screenshots directly (plus \`.pixelproof/slices/\` for tall pages); treat \`analyze\`/\`design-spec.md\` as supporting evidence only.\n` +
  `- Operating modes: **adaptive** (default — skip redundant gates, respect user tech choices), **guided** (interactive \`pixelproof build\`), **verification-only** (capture/compare/report only).\n` +
  `- Core commands: \`pixelproof init\`, \`pixelproof slice\`, \`pixelproof build\`, \`pixelproof check\`, \`pixelproof compare\`, \`pixelproof report\`, \`pixelproof doctor\`.`;

export const WORKFLOW_SECTION_SNIPPET =
  `\n\n## PixelProof Visual Verification Workflow\n` +
  `Use PixelProof adaptively without restricting native visual reasoning:\n` +
  `${CANONICAL_WORKFLOW_POLICY}\n`;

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
      "Run PixelProof visual verification adaptively (/pixelproof, init, build, verify, doctor, report)",
    body: `# Workflow: pixelproof

Load \`SKILL.md\` for full guidance. Context: \`$ARGUMENTS\`

## Policy
${CANONICAL_WORKFLOW_POLICY}

## Routing
- \`init ...\`: Run \`pixelproof init --dry-run [paths...]\` (or \`pixelproof_init\`), inspect screenshots/slices, classify any ambiguous routes, then run \`pixelproof init\`. Present \`initSummary\` + \`followUps\` (never auto-execute or start coding during \`init\`).
- \`build ...\`: Run \`pixelproof build\` (or \`pixelproof_build\`). In \`adaptive\` mode, respect user/existing choices and skip redundant prompts; in \`guided\` mode, present \`pendingQuestions\`/\`numberedPromptText\` and persist \`.pixelproof/build-config.json\` before coding.
- \`verify ...\` / \`check ...\`: Run \`pixelproof check --manifest references.json --out .pixelproof\` against the localhost dev server, inspect \`diff.png\`/\`overlay.png\` visually, and refine layout/CSS root causes without chasing pixel metrics at the expense of code quality.
- \`doctor\`: Run \`pixelproof doctor\`.
- \`report\`: Run \`pixelproof report --summary .pixelproof/state/run_summary.json --out .pixelproof --overwrite\`.
- Otherwise (default **adaptive** mode): Inspect original screenshots (and \`.pixelproof/slices/\` if tall), build cleanly with native reasoning, and verify with \`pixelproof check\` when a local server is available.`,
  },
  {
    id: "pixelproof-init",
    claudeSubName: "init",
    description:
      "Discover/import reference screenshots into references/ without starting frontend implementation",
    body: `# Workflow: pixelproof init

Initialize references for \`$ARGUMENTS\` (or \`.\` if omitted):

1. Run \`pixelproof init --dry-run [paths...]\` (or MCP \`pixelproof_init\`) to discover root or explicit screenshots, skip app assets, and check SHA-256 duplicates.
2. Visually inspect candidate screenshots (slice tall pages if needed) and report any uncertain routes/classifications instead of guessing.
3. Run \`pixelproof init\` (with \`--classifications\` if needed) to move/rename confirmed references into \`references/\`, generate \`references.json\`, and slice tall pages.
4. Present \`initSummary\` and \`followUps\` without auto-executing or starting frontend implementation.`,
  },
  {
    id: "pixelproof-build",
    claudeSubName: "build",
    description:
      "Adaptive or guided build configuration (.pixelproof/build-config.json) respecting user intent",
    body: `# Workflow: pixelproof build

Configure build context for \`$ARGUMENTS\` without forcing unnecessary gates:

1. Run \`pixelproof build\` (or MCP \`pixelproof_build\`) to inspect existing stack, \`references.json\`, and \`.pixelproof/build-config.json\`.
2. Preserve existing project technologies unless the user explicitly approves changes (\`--approve-changes\`). If user choices are already complete or \`--mode verification-only\` is selected, proceed without redundant prompts.
3. In \`guided\` mode or when core choices remain unresolved, present \`pendingQuestions\` (native UI or \`numberedPromptText\`) and persist \`.pixelproof/build-config.json\` + \`.pixelproof/implementation-plan.md\` once approved.`,
  },
  {
    id: "pixelproof-verify",
    claudeSubName: "verify",
    description:
      "Capture localhost screenshots, compare against references, and refine visual issues",
    body: `# Workflow: pixelproof verify

Verify running localhost implementation (\`$ARGUMENTS\`):

1. Ensure \`references.json\` exists and the local dev server is reachable.
2. Run \`pixelproof check --manifest references.json --out .pixelproof\`.
3. Inspect \`diff.png\` / \`overlay.png\` and \`topRegions\` alongside original references; fix structural/visual root causes without sacrificing responsiveness or accessibility.`,
  },
];

export function renderWorkflowCommand(template: SlashCommandTemplate): string {
  return `---\nname: ${template.id}\ndescription: ${template.description}\n---\n\n${template.body}\n`;
}

export function renderClaudeCommand(template: SlashCommandTemplate): string {
  return `---\ndescription: ${template.description}\n---\n\n${template.body}\n`;
}
