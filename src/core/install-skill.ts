/**
 * PixelProof skill & slash-command installer for AI coding agents
 * (Antigravity, Claude Code, Cursor, GitHub Copilot, OpenCode, Codex).
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SLASH_COMMAND_TEMPLATES,
  WORKFLOW_SECTION_SNIPPET,
  ensureSkillFrontmatter,
  renderClaudeCommand,
  renderWorkflowCommand,
} from "./agent-templates.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type SupportedAgent =
  | "antigravity"
  | "claude"
  | "cursor"
  | "copilot"
  | "opencode"
  | "codex"
  | "all";

export interface InstallSkillOptions {
  agent?: SupportedAgent;
  global?: boolean;
  projectDir?: string;
  mcp?: boolean;
}

export type InstallStatus = "installed" | "updated" | "already_installed" | "failed";

export type UninstallStatus = "uninstalled" | "not_installed" | "failed";

export interface InstallResult {
  agent: string;
  targetPath: string;
  additionalPaths?: string[];
  status: InstallStatus;
  message: string;
}

export interface UninstallResult {
  agent: string;
  targetPath: string;
  additionalPaths?: string[];
  status: UninstallStatus;
  message: string;
}

export function getSkillContent(): string {
  const pkgRoot = path.resolve(__dirname, "../../..");
  const candidate = path.join(pkgRoot, "SKILL.md");
  if (fs.existsSync(candidate)) {
    return fs.readFileSync(candidate, "utf8");
  }
  const cwdCandidate = path.resolve(process.cwd(), "SKILL.md");
  if (fs.existsSync(cwdCandidate)) {
    return fs.readFileSync(cwdCandidate, "utf8");
  }
  throw new Error("Could not locate SKILL.md in package or current directory.");
}

function syncManagedFile(targetFile: string, content: string): "installed" | "updated" | "already_installed" {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  if (fs.existsSync(targetFile)) {
    const existing = fs.readFileSync(targetFile, "utf8");
    if (existing === content) {
      return "already_installed";
    }
    fs.writeFileSync(targetFile, content, "utf8");
    return "updated";
  }
  fs.writeFileSync(targetFile, content, "utf8");
  return "installed";
}

function combineStatuses(statuses: Array<"installed" | "updated" | "already_installed">): InstallStatus {
  if (statuses.every((s) => s === "already_installed")) {
    return "already_installed";
  }
  if (statuses.every((s) => s === "installed")) {
    return "installed";
  }
  return "updated";
}

function removeManagedFileAndPrune(targetFile: string, stopBoundary: string): boolean {
  if (!fs.existsSync(targetFile)) {
    return false;
  }
  fs.unlinkSync(targetFile);
  const boundary = path.resolve(stopBoundary);
  let dir = path.dirname(path.resolve(targetFile));
  while (dir !== boundary && dir.startsWith(boundary + path.sep)) {
    if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
      dir = path.dirname(dir);
    } else {
      break;
    }
  }
  return true;
}

function syncUniversalAgentsArtifacts(
  skillContent: string,
  isGlobal: boolean,
  projectDir: string
): { paths: string[]; statuses: Array<"installed" | "updated" | "already_installed"> } {
  const agentsRoot = isGlobal
    ? path.join(os.homedir(), ".agents")
    : path.join(projectDir, ".agents");

  const filesToSync: Array<[string, string]> = [
    [path.join(agentsRoot, "skills", "pixelproof", "SKILL.md"), ensureSkillFrontmatter(skillContent)],
    ...SLASH_COMMAND_TEMPLATES.map((tpl): [string, string] => [
      path.join(agentsRoot, "workflows", `${tpl.id}.md`),
      renderWorkflowCommand(tpl),
    ]),
  ];

  const statuses: Array<"installed" | "updated" | "already_installed"> = [];
  const paths: string[] = [];
  for (const [filePath, content] of filesToSync) {
    statuses.push(syncManagedFile(filePath, content));
    paths.push(filePath);
  }
  return { paths, statuses };
}

function removeUniversalAgentsArtifacts(isGlobal: boolean, projectDir: string): string[] {
  const agentsRoot = isGlobal
    ? path.join(os.homedir(), ".agents")
    : path.join(projectDir, ".agents");
  const stopBoundary = isGlobal ? os.homedir() : projectDir;

  const candidates = [
    path.join(agentsRoot, "skills", "pixelproof", "SKILL.md"),
    ...SLASH_COMMAND_TEMPLATES.map((tpl) => path.join(agentsRoot, "workflows", `${tpl.id}.md`)),
  ];

  const removed: string[] = [];
  for (const filePath of candidates) {
    if (removeManagedFileAndPrune(filePath, stopBoundary)) {
      removed.push(filePath);
    }
  }
  return removed;
}

function syncMarkdownSection(
  targetFile: string,
  defaultHeader: string
): "installed" | "updated" | "already_installed" {
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  if (fs.existsSync(targetFile)) {
    const existing = fs.readFileSync(targetFile, "utf8");
    if (existing.includes(WORKFLOW_SECTION_SNIPPET.trim())) {
      return "already_installed";
    }
    if (existing.includes("PixelProof Visual Verification")) {
      const replaced = existing.replace(
        /\n*## PixelProof Visual Verification Workflow[\s\S]*?(?=\n## |\s*$)/g,
        WORKFLOW_SECTION_SNIPPET
      );
      fs.writeFileSync(targetFile, replaced, "utf8");
      return "updated";
    }
    fs.appendFileSync(targetFile, WORKFLOW_SECTION_SNIPPET, "utf8");
    return "updated";
  }
  fs.writeFileSync(targetFile, `${defaultHeader}${WORKFLOW_SECTION_SNIPPET}`, "utf8");
  return "installed";
}

function removeMarkdownSectionSkill(
  agent: string,
  targetFile: string,
  defaultHeader: string,
  pruneDirStop?: string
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
      if (pruneDirStop) {
        removeManagedFileAndPrune(targetFile, pruneDirStop);
      } else {
        fs.unlinkSync(targetFile);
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

export function installForAntigravity(
  skillContent: string,
  isGlobal = true,
  projectDir = process.cwd()
): InstallResult {
  const geminiTargetDir = isGlobal
    ? path.join(os.homedir(), ".gemini", "config", "skills", "pixelproof")
    : path.join(projectDir, ".gemini", "skills", "pixelproof");
  const targetFile = path.join(geminiTargetDir, "SKILL.md");

  try {
    const primaryStatus = syncManagedFile(targetFile, ensureSkillFrontmatter(skillContent));
    const agentsSync = syncUniversalAgentsArtifacts(skillContent, isGlobal, projectDir);
    const status = combineStatuses([primaryStatus, ...agentsSync.statuses]);

    return {
      agent: "antigravity",
      targetPath: targetFile,
      additionalPaths: agentsSync.paths,
      status,
      message:
        status === "already_installed"
          ? `PixelProof skill and /pixelproof workflows are already up to date at: ${targetFile}`
          : `Installed Antigravity skill and /pixelproof workflows at: ${targetFile}`,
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

export function installForClaude(
  projectDir = process.cwd(),
  isGlobal = false
): InstallResult {
  const targetFile = path.join(projectDir, "CLAUDE.md");
  const commandsRoot = isGlobal
    ? path.join(os.homedir(), ".claude", "commands")
    : path.join(projectDir, ".claude", "commands");

  try {
    const claudeMdStatus = syncMarkdownSection(targetFile, "# CLAUDE.md");
    const cmdStatuses: Array<"installed" | "updated" | "already_installed"> = [claudeMdStatus];
    const cmdPaths: string[] = [];

    for (const tpl of SLASH_COMMAND_TEMPLATES) {
      const cmdPath = tpl.claudeSubName
        ? path.join(commandsRoot, "pixelproof", `${tpl.claudeSubName}.md`)
        : path.join(commandsRoot, `${tpl.id}.md`);
      cmdStatuses.push(syncManagedFile(cmdPath, renderClaudeCommand(tpl)));
      cmdPaths.push(cmdPath);
    }

    const status = combineStatuses(cmdStatuses);
    return {
      agent: "claude",
      targetPath: targetFile,
      additionalPaths: cmdPaths,
      status,
      message:
        status === "already_installed"
          ? `PixelProof instructions and /pixelproof Claude commands are already up to date in ${targetFile}.`
          : `Configured ${targetFile} and Claude slash commands (/pixelproof, /pixelproof:init, /pixelproof:verify).`,
    };
  } catch (err: any) {
    return {
      agent: "claude",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to install for Claude: ${err.message}`,
    };
  }
}

export function installForCursor(
  skillContent: string,
  projectDir = process.cwd(),
  isGlobal = false
): InstallResult {
  const targetFile = path.join(projectDir, ".cursor", "rules", "pixelproof.mdc");
  const commandsRoot = isGlobal
    ? path.join(os.homedir(), ".cursor", "commands")
    : path.join(projectDir, ".cursor", "commands");

  const mdcContent = `---
description: PixelProof deterministic visual verification and screenshot reconstruction workflow. Activate when rebuilding websites or components from screenshot references.
globs: *
alwaysApply: false
---

${skillContent}
`;

  try {
    const ruleStatus = syncManagedFile(targetFile, mdcContent);
    const cmdStatuses: Array<"installed" | "updated" | "already_installed"> = [ruleStatus];
    const cmdPaths: string[] = [];

    for (const tpl of SLASH_COMMAND_TEMPLATES) {
      const cmdPath = path.join(commandsRoot, `${tpl.id}.md`);
      cmdStatuses.push(syncManagedFile(cmdPath, renderWorkflowCommand(tpl)));
      cmdPaths.push(cmdPath);
    }

    const status = combineStatuses(cmdStatuses);
    return {
      agent: "cursor",
      targetPath: targetFile,
      additionalPaths: cmdPaths,
      status,
      message:
        status === "already_installed"
          ? `PixelProof Cursor rule and slash commands are already up to date at: ${targetFile}`
          : `Installed Cursor rule and /pixelproof commands at: ${targetFile}`,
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
  const targetFile = path.join(projectDir, ".github", "copilot-instructions.md");
  try {
    const status = syncMarkdownSection(targetFile, "# Copilot Instructions");
    return {
      agent: "copilot",
      targetPath: targetFile,
      status,
      message:
        status === "already_installed"
          ? `PixelProof instructions already found and up to date in ${targetFile}.`
          : `Configured ${targetFile} with PixelProof instructions.`,
    };
  } catch (err: any) {
    return {
      agent: "copilot",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to install for Copilot: ${err.message}`,
    };
  }
}

export function installForAgentsMarkdown(
  fileName: string,
  agentName: string,
  projectDir = process.cwd(),
  skillContent?: string,
  isGlobal = false
): InstallResult {
  const targetFile = path.join(projectDir, fileName);
  try {
    const mdStatus = syncMarkdownSection(targetFile, `# ${fileName}`);
    const statuses: Array<"installed" | "updated" | "already_installed"> = [mdStatus];
    let additionalPaths: string[] | undefined;

    if (skillContent) {
      const agentsSync = syncUniversalAgentsArtifacts(skillContent, isGlobal, projectDir);
      statuses.push(...agentsSync.statuses);
      additionalPaths = agentsSync.paths;
    }

    const status = combineStatuses(statuses);
    return {
      agent: agentName,
      targetPath: targetFile,
      additionalPaths,
      status,
      message:
        status === "already_installed"
          ? `PixelProof instructions already found and up to date in ${targetFile}.`
          : `Configured ${targetFile} with PixelProof instructions for ${agentName}.`,
    };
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
    results.push(installForClaude(projectDir, isGlobal));
  }
  if (agent === "cursor" || agent === "all") {
    results.push(installForCursor(skillContent, projectDir, isGlobal));
  }
  if (agent === "copilot") {
    results.push(installForCopilot(projectDir));
  }
  if (agent === "opencode") {
    results.push(installForAgentsMarkdown("AGENTS.md", "opencode", projectDir, skillContent, isGlobal));
  }
  if (agent === "codex") {
    results.push(installForAgentsMarkdown("AGENTS.md", "codex", projectDir, skillContent, isGlobal));
  }
  if (options.mcp) {
    results.push(...installMcpConfigs(agent, isGlobal, projectDir));
  }

  return results;
}

const PIXELPROOF_MCP_ENTRY = {
  command: "pixelproof",
  args: ["mcp"],
};

function syncMcpConfigFile(targetFile: string): InstallResult {
  try {
    let doc: Record<string, any> = {};
    if (fs.existsSync(targetFile)) {
      const raw = fs.readFileSync(targetFile, "utf8");
      doc = raw.trim().length > 0 ? JSON.parse(raw) : {};
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
        return {
          agent: "mcp",
          targetPath: targetFile,
          status: "failed",
          message: `Existing MCP config is not a JSON object: ${targetFile}`,
        };
      }
    }

    if (!doc.mcpServers || typeof doc.mcpServers !== "object" || Array.isArray(doc.mcpServers)) {
      doc.mcpServers = {};
    }

    const existingEntry = doc.mcpServers.pixelproof;
    if (JSON.stringify(existingEntry) === JSON.stringify(PIXELPROOF_MCP_ENTRY)) {
      return {
        agent: "mcp",
        targetPath: targetFile,
        status: "already_installed",
        message: `PixelProof MCP server already configured in ${targetFile}`,
      };
    }

    const hadEntry = existingEntry !== undefined || fs.existsSync(targetFile);
    doc.mcpServers.pixelproof = PIXELPROOF_MCP_ENTRY;
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, `${JSON.stringify(doc, null, 2)}\n`, "utf8");

    return {
      agent: "mcp",
      targetPath: targetFile,
      status: hadEntry ? "updated" : "installed",
      message: `Configured PixelProof MCP server in ${targetFile}`,
    };
  } catch (err: any) {
    return {
      agent: "mcp",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to configure MCP in ${targetFile}: ${err.message}`,
    };
  }
}

function removeMcpConfigFile(targetFile: string, deleteIfEmpty: boolean): UninstallResult {
  try {
    if (!fs.existsSync(targetFile)) {
      return {
        agent: "mcp",
        targetPath: targetFile,
        status: "not_installed",
        message: `MCP config file not found: ${targetFile}`,
      };
    }
    const raw = fs.readFileSync(targetFile, "utf8");
    const doc = raw.trim().length > 0 ? JSON.parse(raw) : {};
    if (!doc?.mcpServers || typeof doc.mcpServers !== "object" || !("pixelproof" in doc.mcpServers)) {
      return {
        agent: "mcp",
        targetPath: targetFile,
        status: "not_installed",
        message: `PixelProof MCP server not configured in ${targetFile}`,
      };
    }

    delete doc.mcpServers.pixelproof;
    const remainingServers = Object.keys(doc.mcpServers).length;
    const remainingTopKeys = Object.keys(doc).filter((k) => k !== "mcpServers").length;

    if (deleteIfEmpty && remainingServers === 0 && remainingTopKeys === 0) {
      fs.unlinkSync(targetFile);
    } else {
      fs.writeFileSync(targetFile, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    }

    return {
      agent: "mcp",
      targetPath: targetFile,
      status: "uninstalled",
      message: `Removed PixelProof MCP server from ${targetFile}`,
    };
  } catch (err: any) {
    return {
      agent: "mcp",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to remove MCP from ${targetFile}: ${err.message}`,
    };
  }
}

function mcpTargetFiles(agent: SupportedAgent, isGlobal: boolean, projectDir: string): Array<{ file: string; deleteIfEmpty: boolean }> {
  if (!isGlobal) {
    return [{ file: path.join(projectDir, ".mcp.json"), deleteIfEmpty: true }];
  }
  const targets: Array<{ file: string; deleteIfEmpty: boolean }> = [];
  if (agent === "antigravity" || agent === "all") {
    targets.push({ file: path.join(os.homedir(), ".gemini", "config", "mcp_config.json"), deleteIfEmpty: false });
  }
  if (agent === "cursor" || agent === "all") {
    targets.push({ file: path.join(os.homedir(), ".cursor", "mcp.json"), deleteIfEmpty: false });
  }
  if (agent === "claude" || agent === "all") {
    targets.push({ file: path.join(projectDir, ".mcp.json"), deleteIfEmpty: true });
  }
  return targets;
}

export function installMcpConfigs(
  agent: SupportedAgent = "all",
  isGlobal = true,
  projectDir = process.cwd()
): InstallResult[] {
  return mcpTargetFiles(agent, isGlobal, projectDir).map(({ file }) => syncMcpConfigFile(file));
}

export function uninstallMcpConfigs(
  agent: SupportedAgent = "all",
  isGlobal = true,
  projectDir = process.cwd()
): UninstallResult[] {
  return mcpTargetFiles(agent, isGlobal, projectDir).map(({ file, deleteIfEmpty }) =>
    removeMcpConfigFile(file, deleteIfEmpty)
  );
}

export function uninstallForAntigravity(
  isGlobal = true,
  projectDir = process.cwd()
): UninstallResult {
  const targetDir = isGlobal
    ? path.join(os.homedir(), ".gemini", "config", "skills", "pixelproof")
    : path.join(projectDir, ".gemini", "skills", "pixelproof");
  const targetFile = path.join(targetDir, "SKILL.md");
  const stopBoundary = isGlobal
    ? path.join(os.homedir(), ".gemini", "config", "skills")
    : projectDir;

  try {
    const primaryRemoved = removeManagedFileAndPrune(targetFile, stopBoundary);
    const additionalRemoved = removeUniversalAgentsArtifacts(isGlobal, projectDir);

    if (!primaryRemoved && additionalRemoved.length === 0) {
      return {
        agent: "antigravity",
        targetPath: targetFile,
        status: "not_installed",
        message: `PixelProof skill is not installed at: ${targetFile}`,
      };
    }

    return {
      agent: "antigravity",
      targetPath: targetFile,
      additionalPaths: additionalRemoved,
      status: "uninstalled",
      message: `Removed Antigravity skill and /pixelproof workflows.`,
    };
  } catch (err: any) {
    return {
      agent: "antigravity",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to uninstall for antigravity: ${err.message}`,
    };
  }
}

export function uninstallForClaude(
  projectDir = process.cwd(),
  isGlobal = false
): UninstallResult {
  const targetFile = path.join(projectDir, "CLAUDE.md");
  const commandsRoot = isGlobal
    ? path.join(os.homedir(), ".claude", "commands")
    : path.join(projectDir, ".claude", "commands");
  const stopBoundary = isGlobal ? os.homedir() : projectDir;

  try {
    const mdRes = removeMarkdownSectionSkill("claude", targetFile, "# CLAUDE.md");
    const removedCmds: string[] = [];

    for (const tpl of SLASH_COMMAND_TEMPLATES) {
      const cmdPath = tpl.claudeSubName
        ? path.join(commandsRoot, "pixelproof", `${tpl.claudeSubName}.md`)
        : path.join(commandsRoot, `${tpl.id}.md`);
      if (removeManagedFileAndPrune(cmdPath, stopBoundary)) {
        removedCmds.push(cmdPath);
      }
    }

    if (mdRes.status === "failed") {
      return mdRes;
    }
    if (mdRes.status === "not_installed" && removedCmds.length === 0) {
      return mdRes;
    }

    return {
      agent: "claude",
      targetPath: targetFile,
      additionalPaths: removedCmds,
      status: "uninstalled",
      message: `Removed PixelProof instructions and Claude slash commands.`,
    };
  } catch (err: any) {
    return {
      agent: "claude",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to uninstall for claude: ${err.message}`,
    };
  }
}

export function uninstallForCursor(
  projectDir = process.cwd(),
  isGlobal = false
): UninstallResult {
  const targetFile = path.join(projectDir, ".cursor", "rules", "pixelproof.mdc");
  const commandsRoot = isGlobal
    ? path.join(os.homedir(), ".cursor", "commands")
    : path.join(projectDir, ".cursor", "commands");
  const cmdBoundary = isGlobal ? os.homedir() : projectDir;

  try {
    const ruleRemoved = removeManagedFileAndPrune(targetFile, projectDir);
    const removedCmds: string[] = [];

    for (const tpl of SLASH_COMMAND_TEMPLATES) {
      const cmdPath = path.join(commandsRoot, `${tpl.id}.md`);
      if (removeManagedFileAndPrune(cmdPath, cmdBoundary)) {
        removedCmds.push(cmdPath);
      }
    }

    if (!ruleRemoved && removedCmds.length === 0) {
      return {
        agent: "cursor",
        targetPath: targetFile,
        status: "not_installed",
        message: `PixelProof skill is not installed at: ${targetFile}`,
      };
    }

    return {
      agent: "cursor",
      targetPath: targetFile,
      additionalPaths: removedCmds,
      status: "uninstalled",
      message: `Removed PixelProof Cursor rule and slash commands.`,
    };
  } catch (err: any) {
    return {
      agent: "cursor",
      targetPath: targetFile,
      status: "failed",
      message: `Failed to uninstall for cursor: ${err.message}`,
    };
  }
}

export function uninstallForCopilot(projectDir = process.cwd()): UninstallResult {
  return removeMarkdownSectionSkill(
    "copilot",
    path.join(projectDir, ".github", "copilot-instructions.md"),
    "# Copilot Instructions",
    projectDir
  );
}

export function uninstallForAgentsMarkdown(
  fileName: string,
  agentName: string,
  projectDir = process.cwd(),
  isGlobal = false
): UninstallResult {
  const mdRes = removeMarkdownSectionSkill(
    agentName,
    path.join(projectDir, fileName),
    `# ${fileName}`
  );
  const removedUniversal = removeUniversalAgentsArtifacts(isGlobal, projectDir);

  if (mdRes.status === "failed") {
    return mdRes;
  }
  if (mdRes.status === "not_installed" && removedUniversal.length === 0) {
    return mdRes;
  }

  return {
    agent: agentName,
    targetPath: mdRes.targetPath,
    additionalPaths: removedUniversal,
    status: "uninstalled",
    message: `Removed PixelProof instructions for ${agentName}.`,
  };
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
    results.push(uninstallForClaude(projectDir, isGlobal));
  }
  if (agent === "cursor" || agent === "all") {
    results.push(uninstallForCursor(projectDir, isGlobal));
  }
  if (agent === "copilot" || agent === "all") {
    results.push(uninstallForCopilot(projectDir));
  }
  if (agent === "opencode" || agent === "codex" || agent === "all") {
    const label = agent === "all" ? "opencode/codex" : agent;
    results.push(uninstallForAgentsMarkdown("AGENTS.md", label, projectDir, isGlobal));
  }
  if (options.mcp) {
    results.push(...uninstallMcpConfigs(agent, isGlobal, projectDir));
  }

  return results;
}
