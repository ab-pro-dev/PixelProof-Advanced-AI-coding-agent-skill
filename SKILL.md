---
name: pixelproof
description: Optional visual verification toolkit for AI coding agents. Use for tall screenshot slicing, Playwright localhost capture, pixel/region diffing, and honest reporting without restricting native implementation freedom.
---

# PixelProof Agent Skill

PixelProof provides deterministic tools (`slice`, `capture`, `compare`, `check`, `report`, `doctor`) to supplement your native visual reasoning and frontend engineering.

## 1. Core Principles
- **Original Evidence First:** Inspect original screenshots (and `.pixelproof/slices/` strips for tall pages) directly with native vision. Treat `pixelproof analyze`, `references.json`, and `design-spec.md` as supporting evidence—never build exclusively from JSON or Markdown summaries.
- **Native Engineering Freedom:** Choose clean, responsive, accessible implementations. Never sacrifice responsiveness, semantics, or code quality to chase pixel diff numbers.
- **No Metric Worship:** `MAE`, `SSIM`, and `differingPixels` are diagnostic hints only; a low diff score never proves visual fidelity, and a `1px` font/scroll shift is not a critical failure.

## 2. Operating Modes
1. **Adaptive (Default):** Determine which PixelProof tools are actually needed. Skip redundant diagnostics, questionnaires, and `design-spec.md` gates. Respect user-supplied technologies, implement natively, and run `pixelproof check` afterward if a local dev server is running.
2. **Guided:** Use `pixelproof build` for interactive stack configuration, `.pixelproof/build-config.json` persistence, and `.pixelproof/implementation-plan.md` when structured planning is requested.
3. **Verification-Only:** Skip setup and configuration completely (`pixelproof build --mode verification-only`); use `pixelproof capture`, `pixelproof compare`, `pixelproof check`, and `pixelproof report` on an existing implementation.

## 3. Essential Commands
- `pixelproof init [paths...] [--dry-run]` — Auto-discover project-root screenshots or import paths into `references/`, slice tall pages, and write `references.json` (never start coding during `init`).
- `pixelproof slice --image <path> --out .pixelproof/slices` — Crop tall full-page screenshots into overlapping `1000px` strips for sharp 1:1 reading.
- `pixelproof build [--mode adaptive|guided|verification-only] [--accept-recommended]` — Optional persistent build config & plan; preserves existing stacks unless `--approve-changes` is passed.
- `pixelproof check --manifest references.json --out .pixelproof` — Capture localhost renders, evaluate multidimensional visual defects (`diff.png`, `overlay.png`), protect `.pixelproof/best/` snapshots, and emit recommendations.
- `pixelproof report --summary .pixelproof/state/run_summary.json --out .pixelproof --overwrite` — Generate honest `report.json` and `report.md` (`COMPLETE` or `INCOMPLETE`).
- `pixelproof doctor` — Verify Node.js, Python, Pillow, NumPy, and Chromium readiness.

For full CLI flags, MCP tools (`pixelproof mcp`), and detailed verification rules, read [docs/workflow.md](docs/workflow.md) or run `pixelproof --help`.

## 4. Guardrails
- **Localhost Only:** Connect only to local dev servers (`localhost`, `127.0.0.1`, `::1`); never start or manage user dev processes unless asked.
- **Path Containment & Integrity:** Keep all files inside the project directory; never modify reference screenshots or tests to improve diff scores.
- **Honest Reporting:** Report checks strictly as `passed`, `failed`, `skipped`, or `unavailable`; never claim a check passed unless it actually executed and succeeded.
