# PixelProof UI

> **Status: v0.4.0-ready (Core Redesign)** — Agent-first deterministic visual verification toolkit and AI coding-agent skill for multi-page UI reconstruction.

[![npm version](https://img.shields.io/npm/v/pixelproof-ui.svg)](https://www.npmjs.com/package/pixelproof-ui)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**PixelProof** bridges the gap between screenshot designs and working frontend code. It equips AI coding agents (Google Antigravity, Claude Code, Cursor, OpenCode, Codex) with a deterministic, closed-loop visual feedback system to reconstruct pixel-accurate, multi-page websites and automatically verify their work.

---

## The Big Idea

When AI agents build user interfaces from screenshot images, they usually "guess" visual accuracy without ever looking at the running page. This results in subtle padding bugs, broken flexbox alignments, incorrect color shades, and displaced components.

**PixelProof changes that:**
1. **Captures Real Output**: Uses Playwright to render and photograph actual browser pages on localhost with exact viewport and scale parameters.
2. **Deterministic Mathematical Comparison**: Computes exact pixel deltas and Mean Absolute Error (MAE) without heuristic guesswork or hallucination.
3. **Region-Based Heatmaps & Priority Scoring**: Divides pages into grid regions and ranks visual defects by visual weight ($P = A \times S \times V$), telling the agent exactly *which* section (header, hero, card grid) needs fixing first.
4. **Iterative Refinement Loop**: Tracks improvements across iterations, catches visual regressions, and halts when differences are resolved or progress stalls.
5. **Separation of Evidence**: Maintains an uncompromised distinction between cold numerical measurements and subjective agent observations.

```text
┌─────────────────────┐       ┌──────────────────────┐       ┌─────────────────────┐
│  Screenshot Images  │ ───>  │  Playwright Browser  │ ───>  │ PixelProof Compare  │
│  (references.json)  │       │  (Localhost Capture) │       │ (MAE & Diff Matrix) │
└─────────────────────┘       └──────────────────────┘       └──────────┬──────────┘
                                                                        │
┌─────────────────────┐       ┌──────────────────────┐                  │
│ Reconstructed Code  │ <───  │ Agent Refinement     │ <────────────────┘
│ (Pixel-Accurate)    │       │ (Region-by-Region)   │   (Ranked Diff Artifacts)
└─────────────────────┘       └──────────────────────┘
```

---

## Installation

PixelProof is published on npm as [`pixelproof-ui`](https://www.npmjs.com/package/pixelproof-ui).

### 1. Install Globally (Recommended)

```bash
npm install -g pixelproof-ui
```

### 2. Verify Installation & Version

Check that `pixelproof` is installed on your `PATH` and view the installed version:

```bash
pixelproof --version
# or check npm global packages / binary path:
npm list -g pixelproof-ui
which pixelproof          # macOS / Linux (use 'where pixelproof' on Windows)
```

PixelProof uses Node.js (>= 20) for orchestration and Python (>= 3.12) with Playwright for deterministic image comparison. Run the built-in diagnostic doctor to verify all dependencies:

```bash
pixelproof doctor
```

*(You can also run it instantly without global installation via `npx pixelproof-ui doctor`)*.

---

## Install & Uninstall Agent Skill across AI Assistants

PixelProof includes a one-command skill & slash-command installer that configures workflow rules, skills, and `/pixelproof` commands across all major AI coding platforms:

```bash
# Install skills & slash commands for all supported agents (add --mcp to also register MCP server)
pixelproof install-skill --mcp

# Install strictly inside a project directory (without touching user home)
pixelproof install-skill --no-global --dir /path/to/your-project

# Or target a specific assistant
pixelproof install-skill --agent antigravity   # ~/.gemini/config/skills/ + ~/.agents/skills/ & workflows (/pixelproof)
pixelproof install-skill --agent claude        # CLAUDE.md + /pixelproof, /pixelproof:init, /pixelproof:verify commands
pixelproof install-skill --agent cursor        # .cursor/rules/pixelproof.mdc + /pixelproof slash commands
pixelproof install-skill --agent copilot       # .github/copilot-instructions.md
pixelproof install-skill --agent opencode      # AGENTS.md + .agents/skills/ & workflows
pixelproof install-skill --agent codex         # AGENTS.md + .agents/skills/ & workflows
```

Once installed, type `/pixelproof init`, `/pixelproof verify`, or `/pixelproof` directly in Antigravity, Claude Code, or Cursor:
- **Smart Init from project root:** Place one or more screenshots straight into an empty project folder and run `/pixelproof init` (or `pixelproof init`). PixelProof auto-discovers screenshots (`--dry-run` previews hashes/dimensions without moving files), skips app icons/logos, deduplicates by SHA-256, applies optional AI semantic classifications (`--classifications <json>`), safely moves/renames confirmed images into `references/` with rollback on failure, writes `references.json` + `pixelproof.config.json`, and slices tall pages into `.pixelproof/slices/`.
- **Direct import:** `/pixelproof init /path/to/screenshot.png` copies external screenshots cleanly, builds `references.json`, and slices tall pages automatically.
- **2-step drop:** `/pixelproof init` creates `references/`, then drop screenshots into `references/` and run `/pixelproof` (`pixelproof check` auto-syncs starter placeholders and auto-detects live localhost dev ports like `5173`, `3000`, `4321`, `8080`, `4173`, `8000`, `4200`).
- **1-message start:** Attach/paste a screenshot in chat with `/pixelproof build this UI` and the agent handles `init`, analysis, slicing, build, and verification for you.
- **Persistent build configuration (`/pixelproof build`):** Inspects existing frameworks/dependencies/references/design-spec, asks only relevant configuration questions (or `--accept-recommended`), persists `.pixelproof/build-config.json` + `.pixelproof/implementation-plan.md`, and gates code generation until approved.

The installer is **idempotent**: re-running it verifies your configuration and reports `already_installed` without creating duplicate entries. To cleanly strip PixelProof skill files and slash commands later, run `pixelproof uninstall-skill`.

---

## Uninstall / Remove PixelProof Completely

Follow these steps to completely remove PixelProof from your system and projects:

### 1. Remove AI Agent Skill Files

Run the built-in uninstaller inside any project where you installed the skill (this removes dedicated skill files and strips only the PixelProof section from shared files like `CLAUDE.md` without deleting your own instructions):

```bash
pixelproof uninstall-skill
# Or target a specific agent / project directory:
pixelproof uninstall-skill --agent antigravity
pixelproof uninstall-skill --dir /path/to/your-project --no-global
```

Manual cleanup paths (if you prefer deleting files yourself):
- **Google Antigravity / Universal `.agents/`:** `~/.gemini/config/skills/pixelproof/`, `~/.agents/skills/pixelproof/`, and `~/.agents/workflows/pixelproof*.md` (or `.gemini/` + `.agents/` inside `<project>` if installed with `--no-global`)
- **Claude Code:** Remove the `## PixelProof Visual Verification Workflow` section from `<project>/CLAUDE.md` and delete `pixelproof*` under `~/.claude/commands/` (or `<project>/.claude/commands/`)
- **Cursor:** `<project>/.cursor/rules/pixelproof.mdc` and `pixelproof*.md` under `~/.cursor/commands/` (or `<project>/.cursor/commands/`)
- **GitHub Copilot:** Remove the PixelProof section from `<project>/.github/copilot-instructions.md`
- **OpenCode / Codex:** Remove the PixelProof section from `<project>/AGENTS.md` and `.agents/` files above

### 2. Uninstall the Global CLI Package

```bash
npm uninstall -g pixelproof-ui
```

### 3. Remove Optional Caches & Cloned Source (If Applicable)

- **Playwright Chromium browser cache** *(only if no other tool on your machine uses Playwright)*:
  ```bash
  npx playwright uninstall
  ```
- **Cloned repository & Python `.venv`** *(only if you installed manually from source)*:
  ```bash
  rm -rf /path/to/PixelProof
  ```

### 4. Confirm Complete Removal

Verify that the CLI binary and global npm package are gone:

```bash
pixelproof --version        # Should output: command not found
npm list -g pixelproof-ui   # Should output: (empty)
```

---

## The Mandatory 8-Step Reconstruction Workflow

When an AI agent is tasked with reconstructing a website from screenshots, it follows PixelProof's mandatory workflow:

1. **Discover & Register References (`pixelproof init` / `discover`)**: Auto-scan `references/` images, read pixel dimensions, infer routes & localhost URL, and write `references.json` automatically.
2. **Inspect Project (`pixelproof inspect`)**: Detect framework (React, Next.js, Vue, plain HTML), build scripts, styling system, and Git status in read-only mode.
3. **Analyze Design (`pixelproof analyze`)**: Extract exact background color, theme polarity, dominant hex palette, and layout section bands into `design-spec.md`.
4. **Implement Code**: Scaffold components and routes matching existing project conventions.
5. **Capture Browser (`pixelproof capture`)**: Launch headless Chromium via Playwright for `viewport`, `fullPage`, or `selector` screenshots.
6. **Compare & Rank (`pixelproof compare`)**: Produce overlays, diff masks, SSIM/MAE scores (with optional `--tolerance`), and 4x4 region priority rankings.
7. **Single-Call Iterate & Refine (`pixelproof check` / `iterate` & `progress`)**: Run capture + region diff + progress evaluation in one step (`pixelproof check`) or via MCP with inline diff PNGs.
8. **Verify & Report (`pixelproof report`)**: Generate audit-ready Markdown and JSON evidence reports summarizing measured visual deltas.

---

## CLI Reference

All commands support `--help` for full argument details.

| Command | Purpose |
| :--- | :--- |
| `pixelproof --version` | Print installed `pixelproof-ui` version (`-v`, optional `--json`) |
| `pixelproof init` | Create `references/`, import optional screenshot paths, or auto-discover existing images |
| `pixelproof discover` | Scan `references/` screenshots, detect dimensions & localhost port, write `references.json` |
| `pixelproof analyze` | Extract exact dominant hex palette, theme polarity, and layout section bands |
| `pixelproof slice` | Crop tall `fullPage` screenshots into overlapping readable strips for AI vision |
| `pixelproof check` | Run capture + region comparison + progress evaluation in one single call |
| `pixelproof mcp` | Run stdio MCP server returning inline diff PNGs & structured visual metrics (`install-skill --mcp`) |
| `pixelproof doctor` | Inspect Node, Python, Pillow, NumPy, and Playwright Chromium readiness |
| `pixelproof install-skill` | Configure AI agent rules (Antigravity, Claude Code, Cursor, Copilot, OpenCode, Codex) |
| `pixelproof uninstall-skill` | Cleanly remove PixelProof skill files and workflow snippets from AI agents |
| `pixelproof validate` | Validate `references.json` schema, viewports, and image readability |
| `pixelproof inspect` | Read-only inspection of target frontend stack, package manager, and routes |
| `pixelproof capture` | Deterministic Playwright multi-route screenshot capture |
| `pixelproof compare` | Compute MAE, differing pixel count, diff masks, and 4x4 region rankings |
| `pixelproof iterate` | Record iteration deltas (`improved`, `worse`, `same`) against previous runs |
| `pixelproof progress` | Evaluate stall detection, visual regressions, and iteration stop conditions |
| `pixelproof report` | Build final audit reports (`report.md` and `report.json`) |

---

## Included Examples & Test Fixtures

PixelProof includes ready-to-test applications in the `examples/` directory:

- **`examples/sample-project/`**: Standard test fixture used by the visual comparison and CLI verification test suites.
- **`examples/real-app/`**: Minimal Vite + React application with multi-route references.
- **`examples/nextjs-app/`**: Minimal Next.js application with pinned dependencies and plain CSS.
- **`examples/vue-app/`**: Minimal Vite + Vue 3 application with route simulation.
- **`examples/plain-html/`**: Static HTML/CSS fixture (zero JS, system fonts) for baseline capture tests.

---

## Development & Testing

Run unit tests and end-to-end verification pipelines:

```bash
# Run Python visual comparison tests
.venv/bin/python -m pytest -q

# Run Node.js CLI & Playwright capture tests
npm test

# Run Phase 1 demo (CLI image comparison pipeline)
python scripts/demo_phase1.py

# Run Phase 2 demo (Full browser capture and compare)
node scripts/demo_phase2.mjs
```

---

## Documentation

Comprehensive guides are available in [`docs/`](docs/):

- [docs/workflow.md](docs/workflow.md): The full 8-step visual reconstruction protocol.
- [docs/visual-analysis.md](docs/visual-analysis.md): Mathematical formulas for MAE, region grids, and priority scoring ($P$).
- [docs/architecture.md](docs/architecture.md): Core separation of concerns and Python/TypeScript architecture.
- [docs/security.md](docs/security.md): Strict localhost-only network policy and path confinement rules.
- [docs/framework-detection.md](docs/framework-detection.md): Framework and build script heuristic rules.
- [docs/install.md](docs/install.md): In-depth manual installation guide.
- [docs/benchmarks.md](docs/benchmarks.md): Performance benchmarks and determinism measurements.
- [docs/troubleshooting.md](docs/troubleshooting.md): Common error codes and resolution steps.

---

## License

MIT © [ab-pro-dev](https://github.com/ab-pro-dev)
