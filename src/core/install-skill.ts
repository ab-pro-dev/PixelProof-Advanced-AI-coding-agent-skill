/**
 * PixelProof skill installer for AI coding agents (Antigravity, Claude Code, Cursor, Copilot).
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type SupportedAgent = "antigravity" | "claude" | "cursor" | "copilot" | "opencode" | "codex" | "all";

export interface InstallSkillOptions {
  agent?: SupportedAgent;
  global?: boolean;
  projectDir?: string;
}

export type InstallStatus = "installed" | "updated" | "already_installed" | "failed";

export type UninstallStatus = "uninstalled" | "not_installed" | "failed";

export interface InstallResult {
  agent: string;
  targetPath: string;
  status: InstallStatus;
  message: string;
}

export interface UninstallResult {
  agent: string;
  targetPath: string;
  status: UninstallStatus;
  message: string;
}

export function getSkillContent(): string {
  // Try package root first
  const pkgRoot = path.resolve(__dirname, "../../..");
  const candidate = path.join(pkgRoot, "SKILL.md");
  if (fs.existsSync(candidate)) {
    return fs.readFileSync(candidate, "utf8");
  }
  // Try cwd
  const cwdCandidate = path.resolve(process.cwd(), "SKILL.md");
  if (fs.existsSync(cwdCandidate)) {
    return fs.readFileSync(cwdCandidate, "utf8");
  }
  throw new Error("Could not locate SKILL.md in package or current directory.");
}

export function installForAntigravity(skillContent: string, isGlobal = true, projectDir = process.cwd()): InstallResult {
  const targetDir = isGlobal
    ? path.join(os.homedir(), ".gemini", "config", "skills", "pixelproof")
    : path.join(projectDir, ".gemini", "skills", "pixelproof");
  const targetFile = path.join(targetDir, "SKILL.md");

  let content = skillContent;
  if (!content.trim().startsWith("---")) {
    const frontmatter = `---\nname: pixelproof\ndescription: Use when rebuilding, cloning, or visually verifying a multi-page website or frontend UI component from screenshot references. Provides deterministic visual verification, Playwright browser capture, region-based diff metrics, and iterative refinement tracking.\n---\n\n`;
    content = frontmatter + content;
  }

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    if (fs.existsSync(targetFile)) {
      const existing = fs.readFileSync(targetFile, "utf8");
      if (existing === content) {
        return {
          agent: "antigravity",
          targetPath: targetFile,
          status: "already_installed",
          message: `PixelProof skill is already installed and up to date at: ${targetFile}`,
        };
      }
      fs.writeFileSync(targetFile, content, "utf8");
      return {
        agent: "antigravity",
        targetPath: targetFile,
        status: "updated",
        message: `Updated Antigravity skill at: ${targetFile}`,
      };
    }
    fs.writeFileSync(targetFile, content, "utf8");
    return {
      agent: "antigravity",
      targetPath: targetFile,
      status: "installed",
      message: `Skill installed for Antigravity at: ${targetFile}`,
    };
  } catch (err: any) {
    return {
      agent: "antigravity",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to install for Antigravity: ${err.message}`,
    };
  }
}

export function installForClaude(projectDir = process.cwd()): InstallResult {
  const targetFile = path.join(projectDir, "CLAUDE.md");
  const snippet = `\n\n## PixelProof Visual Verification Workflow\n` +
    `When reconstructing UI from screenshot references, use the PixelProof CLI (\`pixelproof-ui\`):\n` +
    `- Auto-register: If \`references.json\` is missing, auto-discover all screenshot images in \`references/\`, detect dimensions, and generate \`references.json\`.\n` +
    `- Validate: \`pixelproof validate --manifest <path>\`\n` +
    `- Inspect: \`pixelproof inspect --project <dir>\`\n` +
    `- Capture: \`pixelproof capture --manifest <path> --out <dir>\`\n` +
    `- Compare: \`pixelproof compare --id <id> --reference <path> --actual <path> --out <dir> --regions\`\n` +
    `- Iterate: \`pixelproof iterate --manifest <path> --actual-dir <dir> --out <dir>\`\n` +
    `- Progress: \`pixelproof progress --state <statePath>\`\n` +
    `- Report: \`pixelproof report --summary <summaryPath> --out <dir>\`\n`;

  try {
    if (fs.existsSync(targetFile)) {
      const existing = fs.readFileSync(targetFile, "utf8");
      if (existing.includes("PixelProof Visual Verification")) {
        return {
          agent: "claude",
          targetPath: targetFile,
          status: "already_installed",
          message: `PixelProof instructions already found and up to date in ${targetFile}.`,
        };
      }
      fs.appendFileSync(targetFile, snippet, "utf8");
      return {
        agent: "claude",
        targetPath: targetFile,
        status: "updated",
        message: `Updated ${targetFile} with PixelProof instructions.`,
      };
    } else {
      fs.writeFileSync(targetFile, `# CLAUDE.md\n${snippet}`, "utf8");
      return {
        agent: "claude",
        targetPath: targetFile,
        status: "installed",
        message: `Created ${targetFile} with PixelProof instructions.`,
      };
    }
  } catch (err: any) {
    return {
      agent: "claude",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to install for Claude: ${err.message}`,
    };
  }
}

export function installForCursor(skillContent: string, projectDir = process.cwd()): InstallResult {
  const targetDir = path.join(projectDir, ".cursor", "rules");
  const targetFile = path.join(targetDir, "pixelproof.mdc");

  const mdcContent = `---
description: PixelProof deterministic visual verification and screenshot reconstruction workflow
globs: *
alwaysApply: false
---

${skillContent}
`;

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    if (fs.existsSync(targetFile)) {
      const existing = fs.readFileSync(targetFile, "utf8");
      if (existing === mdcContent) {
        return {
          agent: "cursor",
          targetPath: targetFile,
          status: "already_installed",
          message: `PixelProof Cursor rule is already installed and up to date at: ${targetFile}`,
        };
      }
      fs.writeFileSync(targetFile, mdcContent, "utf8");
      return {
        agent: "cursor",
        targetPath: targetFile,
        status: "updated",
        message: `Updated Cursor rule at: ${targetFile}`,
      };
    }
    fs.writeFileSync(targetFile, mdcContent, "utf8");
    return {
      agent: "cursor",
      targetPath: targetFile,
      status: "installed",
      message: `Installed Cursor rule at: ${targetFile}`,
    };
  } catch (err: any) {
    return {
      agent: "cursor",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to install for Cursor: ${err.message}`,
    };
  }
}

export function installForCopilot(projectDir = process.cwd()): InstallResult {
  const targetDir = path.join(projectDir, ".github");
  const targetFile = path.join(targetDir, "copilot-instructions.md");
  const snippet = `\n\n## PixelProof Visual Verification Workflow\n` +
    `When reconstructing UI from screenshot references, use the PixelProof CLI (\`pixelproof-ui\`):\n` +
    `- Auto-register: If \`references.json\` is missing, auto-discover all screenshot images in \`references/\`, detect dimensions, and generate \`references.json\`.\n` +
    `- Validate: \`pixelproof validate --manifest <path>\`\n` +
    `- Inspect: \`pixelproof inspect --project <dir>\`\n` +
    `- Capture: \`pixelproof capture --manifest <path> --out <dir>\`\n` +
    `- Compare: \`pixelproof compare --id <id> --reference <path> --actual <path> --out <dir> --regions\`\n` +
    `- Iterate: \`pixelproof iterate --manifest <path> --actual-dir <dir> --out <dir>\`\n` +
    `- Progress: \`pixelproof progress --state <statePath>\`\n` +
    `- Report: \`pixelproof report --summary <summaryPath> --out <dir>\`\n`;

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    if (fs.existsSync(targetFile)) {
      const existing = fs.readFileSync(targetFile, "utf8");
      if (existing.includes("PixelProof Visual Verification")) {
        return {
          agent: "copilot",
          targetPath: targetFile,
          status: "already_installed",
          message: `PixelProof instructions already found and up to date in ${targetFile}.`,
        };
      }
      fs.appendFileSync(targetFile, snippet, "utf8");
      return {
        agent: "copilot",
        targetPath: targetFile,
        status: "updated",
        message: `Updated ${targetFile} with PixelProof instructions.`,
      };
    } else {
      fs.writeFileSync(targetFile, `# Copilot Instructions\n${snippet}`, "utf8");
      return {
        agent: "copilot",
        targetPath: targetFile,
        status: "installed",
        message: `Created ${targetFile} with PixelProof instructions.`,
      };
    }
  } catch (err: any) {
    return {
      agent: "copilot",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to install for Copilot: ${err.message}`,
    };
  }
}

export function installForAgentsMarkdown(fileName: string, agentName: string, projectDir = process.cwd()): InstallResult {
  const targetFile = path.join(projectDir, fileName);
  const snippet = `\n\n## PixelProof Visual Verification Workflow\n` +
    `When reconstructing UI from screenshot references, use the PixelProof CLI (\`pixelproof-ui\`):\n` +
    `- Auto-register: If \`references.json\` is missing, auto-discover all screenshot images in \`references/\`, detect dimensions, and generate \`references.json\`.\n` +
    `- Validate: \`pixelproof validate --manifest <path>\`\n` +
    `- Inspect: \`pixelproof inspect --project <dir>\`\n` +
    `- Capture: \`pixelproof capture --manifest <path> --out <dir>\`\n` +
    `- Compare: \`pixelproof compare --id <id> --reference <path> --actual <path> --out <dir> --regions\`\n` +
    `- Iterate: \`pixelproof iterate --manifest <path> --actual-dir <dir> --out <dir>\`\n` +
    `- Progress: \`pixelproof progress --state <statePath>\`\n` +
    `- Report: \`pixelproof report --summary <summaryPath> --out <dir>\`\n`;

  try {
    if (fs.existsSync(targetFile)) {
      const existing = fs.readFileSync(targetFile, "utf8");
      if (existing.includes("PixelProof Visual Verification")) {
        return {
          agent: agentName,
          targetPath: targetFile,
          status: "already_installed",
          message: `PixelProof instructions already found and up to date in ${targetFile}.`,
        };
      }
      fs.appendFileSync(targetFile, snippet, "utf8");
      return {
        agent: agentName,
        targetPath: targetFile,
        status: "updated",
        message: `Updated ${targetFile} with PixelProof instructions for ${agentName}.`,
      };
    } else {
      fs.writeFileSync(targetFile, `# ${fileName}\n${snippet}`, "utf8");
      return {
        agent: agentName,
        targetPath: targetFile,
        status: "installed",
        message: `Created ${targetFile} with PixelProof instructions for ${agentName}.`,
      };
    }
  } catch (err: any) {
    return {
      agent: agentName,
      targetPath: targetFile,
      status: "failed",
      message: `Failed to install for ${agentName}: ${err.message}`,
    };
  }
}

export function installSkill(options: InstallSkillOptions = {}): InstallResult[] {
  const agent = options.agent ?? "all";
  const projectDir = options.projectDir ?? process.cwd();
  const isGlobal = options.global ?? true;
  const skillContent = getSkillContent();

  const results: InstallResult[] = [];

  if (agent === "antigravity" || agent === "all") {
    results.push(installForAntigravity(skillContent, isGlobal, projectDir));
  }
  if (agent === "claude" || agent === "all") {
    results.push(installForClaude(projectDir));
  }
  if (agent === "cursor" || agent === "all") {
    results.push(installForCursor(skillContent, projectDir));
  }
  if (agent === "copilot") {
    results.push(installForCopilot(projectDir));
  }
  if (agent === "opencode") {
    results.push(installForAgentsMarkdown("AGENTS.md", "opencode", projectDir));
  }
  if (agent === "codex") {
    results.push(installForAgentsMarkdown("AGENTS.md", "codex", projectDir));
  }

  return results;
}

function removeFileAndEmptyParents(
  agent: string,
  targetFile: string,
  pruneDepth: number
): UninstallResult {
  try {
    if (!fs.existsSync(targetFile)) {
      return {
        agent,
        targetPath: targetFile,
        status: "not_installed",
        message: `PixelProof skill is not installed at: ${targetFile}`,
      };
    }
    fs.unlinkSync(targetFile);
    let dir = path.dirname(targetFile);
    for (let i = 0; i < pruneDepth; i++) {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir);
        dir = path.dirname(dir);
      } else {
        break;
      }
    }
    return {
      agent,
      targetPath: targetFile,
      status: "uninstalled",
      message: `Removed PixelProof skill from: ${targetFile}`,
    };
  } catch (err: any) {
    return {
      agent,
      targetPath: targetFile,
      status: "failed",
      message: `Failed to uninstall for ${agent}: ${err.message}`,
    };
  }
}

function removeMarkdownSectionSkill(
  agent: string,
  targetFile: string,
  defaultHeader: string,
  pruneEmptyDir = false
): UninstallResult {
  try {
    if (!fs.existsSync(targetFile)) {
      return {
        agent,
        targetPath: targetFile,
        status: "not_installed",
        message: `No PixelProof instructions found at: ${targetFile}`,
      };
    }
    const existing = fs.readFileSync(targetFile, "utf8");
    if (!existing.includes("PixelProof Visual Verification")) {
      return {
        agent,
        targetPath: targetFile,
        status: "not_installed",
        message: `No PixelProof instructions found in: ${targetFile}`,
      };
    }

    const stripped = existing
      .replace(/\n*## PixelProof Visual Verification Workflow[\s\S]*?(?=\n## |\s*$)/g, "")
      .trim();

    if (stripped.length === 0 || stripped === defaultHeader.trim()) {
      fs.unlinkSync(targetFile);
      if (pruneEmptyDir) {
        const parent = path.dirname(targetFile);
        if (fs.existsSync(parent) && fs.readdirSync(parent).length === 0) {
          fs.rmdirSync(parent);
        }
      }
      return {
        agent,
        targetPath: targetFile,
        status: "uninstalled",
        message: `Removed PixelProof instructions and deleted empty file: ${targetFile}`,
      };
    }

    fs.writeFileSync(targetFile, `${stripped}\n`, "utf8");
    return {
      agent,
      targetPath: targetFile,
      status: "uninstalled",
      message: `Removed PixelProof instructions section from: ${targetFile}`,
    };
  } catch (err: any) {
    return {
      agent,
      targetPath: targetFile,
      status: "failed",
      message: `Failed to uninstall for ${agent}: ${err.message}`,
    };
  }
}

export function uninstallForAntigravity(
  isGlobal = true,
  projectDir = process.cwd()
): UninstallResult {
  const targetDir = isGlobal
    ? path.join(os.homedir(), ".gemini", "config", "skills", "pixelproof")
    : path.join(projectDir, ".gemini", "skills", "pixelproof");
  const targetFile = path.join(targetDir, "SKILL.md");
  return removeFileAndEmptyParents("antigravity", targetFile, isGlobal ? 1 : 3);
}

export function uninstallForClaude(projectDir = process.cwd()): UninstallResult {
  return removeMarkdownSectionSkill(
    "claude",
    path.join(projectDir, "CLAUDE.md"),
    "# CLAUDE.md"
  );
}

export function uninstallForCursor(projectDir = process.cwd()): UninstallResult {
  const targetFile = path.join(projectDir, ".cursor", "rules", "pixelproof.mdc");
  return removeFileAndEmptyParents("cursor", targetFile, 2);
}

export function uninstallForCopilot(projectDir = process.cwd()): UninstallResult {
  return removeMarkdownSectionSkill(
    "copilot",
    path.join(projectDir, ".github", "copilot-instructions.md"),
    "# Copilot Instructions",
    true
  );
}

export function uninstallForAgentsMarkdown(
  fileName: string,
  agentName: string,
  projectDir = process.cwd()
): UninstallResult {
  return removeMarkdownSectionSkill(
    agentName,
    path.join(projectDir, fileName),
    `# ${fileName}`
  );
}

export function uninstallSkill(options: InstallSkillOptions = {}): UninstallResult[] {
  const agent = options.agent ?? "all";
  const projectDir = options.projectDir ?? process.cwd();
  const isGlobal = options.global ?? true;

  const results: UninstallResult[] = [];

  if (agent === "antigravity" || agent === "all") {
    results.push(uninstallForAntigravity(isGlobal, projectDir));
  }
  if (agent === "claude" || agent === "all") {
    results.push(uninstallForClaude(projectDir));
  }
  if (agent === "cursor" || agent === "all") {
    results.push(uninstallForCursor(projectDir));
  }
  if (agent === "copilot" || agent === "all") {
    results.push(uninstallForCopilot(projectDir));
  }
  if (agent === "opencode" || agent === "codex" || agent === "all") {
    const label = agent === "all" ? "opencode/codex" : agent;
    results.push(uninstallForAgentsMarkdown("AGENTS.md", label, projectDir));
  }

  return results;
}
