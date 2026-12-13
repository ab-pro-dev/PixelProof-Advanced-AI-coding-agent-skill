# PixelProof Adaptive Execution Workflow

This document is an optional detailed reference for PixelProof CLI commands, MCP tools, operating modes, and specialized verification steps. It supplements the concise core rules in [SKILL.md](../SKILL.md).

---

## Operating Modes

PixelProof supports three operating modes (`--mode` on `pixelproof build`, or `mode` in MCP `pixelproof_build`):

1. **`adaptive` (default):** Automatically determines which PixelProof operations are necessary. Skips redundant diagnostic, configuration, and approval gates when project context or user decisions are already clear. Respects existing project frameworks and dependencies.
2. **`guided`:** Runs structured build configuration questions (`.pixelproof/build-config.json` and `.pixelproof/implementation-plan.md`) and confirms stack/architecture choices step by step.
3. **`verification-only`:** Skips design specification and scaffolding/build configuration gates. Uses PixelProof strictly to capture, compare, and inspect the running local application against reference screenshots.

---

## Core Evidence & Workflow Principles

- **Original evidence first:** Inspect the original reference screenshots (and `.pixelproof/slices/` strips for tall pages) directly before coding. Treat `design-spec.md`, `references.json`, and pixel metrics as supporting evidence—not substitutes for visual understanding.
- **No metric worship:** MAE, SSIM, and differing-pixel counts are diagnostic signals. Never sacrifice responsiveness, accessibility, functionality, or clean code to chase lower pixel-diff numbers.

---

## Available Capabilities & Commands

### 1. Reference Discovery & Registration
- `pixelproof discover [--dir DIR]` — Scans project root or `references/` for screenshots, classifies viewports/sections, slices tall pages into `.pixelproof/slices/`, and generates `references.json`.
- `pixelproof init [--dir DIR] [--overwrite]` — Smart Init: discovers and organizes root screenshots, creates starter files if none exist, and outputs standardized follow-ups.
- `pixelproof validate --manifest PATH [--python CMD]` — Validates manifest schema, routes, viewports, and image readability.

### 2. Project Inspection & Build Configuration
- `pixelproof inspect --project DIR [--python CMD]` — Read-only inspection of lockfiles, `package.json`, dev/build scripts, styling libraries, assets, and Git state.
- `pixelproof build [--dir DIR] [--mode adaptive|guided|verification-only] [--complexity simple|moderate|complex] [--accept-recommended] [--approve] [--approve-changes] [--config-json PATH] [--edit key=value] [--reset] [--non-interactive]` — Inspects architecture and persists `.pixelproof/build-config.json` + `.pixelproof/implementation-plan.md`.

### 3. Browser Capture
- `pixelproof capture --manifest PATH --out DIR [--base-url URL] [--overwrite] [--ready-selector SELECTOR] [--wait-until load|domcontentloaded|networkidle] [--color-scheme auto|light|dark|no-preference] [--locale en-US] [--zoom 1] [--stabilization-ms 0] [--python CMD]` — Connects to the owner-started local dev/preview server, captures deterministic PNGs, and persists structured capture metadata in `<out>/metadata/<id>.meta.json`.

### 4. Visual Comparison & Regional Diagnostics
- `pixelproof compare --id ID --reference PATH --actual PATH --out DIR [--overwrite] [--regions] [--grid RxC] [--weights PATH] [--tolerance N] [--ssim] [--background auto|white|black|#RRGGBB] [--dimension-mode auto|strict|overlap] [--python CMD]` — Computes MAE, differing pixels, optional SSIM, regional diff scores (`--regions`), dimension-aware overlap metrics, compositing metadata, and generates `-overlay.png`, `-diff.png`, and `-side-by-side.png`.
- `pixelproof analyze --reference PATH --out DIR` — Extracts supporting color palette and layout hints (`design-spec.md` helper).

### 5. Iterative Verification & Reporting
- `pixelproof check --manifest PATH --out DIR [--base-url URL] [--color-scheme auto|light|dark|no-preference] [--background auto|white|black|#RRGGBB] [--dimension-mode auto|strict|overlap]` — Unified capture + compare + iterate + progress workflow writing `run_summary.json` and `.pixelproof/state/iterations.json`.
- `pixelproof iterate --manifest PATH --actual-dir DIR --out DIR [--max-iterations N]` — Records one refinement iteration and computes deltas relative to the previous iteration.
- `pixelproof progress --state PATH [--stall-window N]` — Evaluates regressions, stall conditions (`stall_window`, default 2), and stop reasons (`blocked`, `no_differences`, `limit_reached`, `stalled`, `null`).
- `pixelproof report --summary PATH --out DIR [--overwrite]` — Generates `<out>/reports/report.json` and `<out>/reports/report.md` with honest pass/fail/skipped/unavailable status.

### 6. Agent Skill & Environment Management
- `pixelproof doctor [--json]` — Verifies Node, Python, Chromium/Playwright, and built `dist/` availability.
- `pixelproof install-skill [--agent claude|cursor|copilot|codex|antigravity|all] [--mcp]` — Installs the lightweight PixelProof skill, slash commands, and optional MCP server config.
- `pixelproof uninstall-skill [--agent ...]` — Cleanly removes installed skill files and MCP entries.
