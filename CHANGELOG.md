# Changelog

All notable changes to PixelProof are documented in this file.

## v0.4.0 (Core Redesign — Ready for Release)

Major agent-first redesign grounded in the v0.3.0 technical audit (`docs/PIXELPROOF_CRITICAL_AUDIT.md`):

- **Lightweight Skill & Operating Modes:**
  - Streamlined `SKILL.md` (-68% chars) and unified `src/core/agent-templates.ts` around an **original-reference-first** policy (`docs/workflow.md` for optional deep reference).
  - Added three persisted operating modes (`adaptive` default, `guided`, `verification-only`) across `pixelproof build --mode`, `pixelproof_build`, and `.pixelproof/build-config.json`.
  - Updated `recommendBuildDecisions()` to consider complexity, interactivity, and explicit user choices rather than route count alone.
- **Theme-Aware & Dimension-Aware Capture/Comparison:**
  - Removed unconditional `colorScheme: "light"` assumption (`src/browser/capture.ts`), supporting `light`, `dark`, `auto`, `no-preference`, `themeStorage`, and `themeAttribute` at project and per-reference levels.
  - Added `zoom`, `waitForImages` readiness reporting, bounded `stabilizationMs`, CSS `viewport` vs PNG `outputDimensions`, and `<out>/metadata/<id>.meta.json` persistence.
  - Replaced hard `dimension_mismatch` aborts on minor `fullPage` height drift with `--dimension-mode auto|strict|overlap` (`pixelproof_image/compare.py`, `overlay.py`, `report.py`).
  - Replaced unconditional white RGBA compositing with `--background auto|white|black|#RRGGBB` (`inferred_reference_border` in `auto` mode) + `compositing` metadata.
  - Improved `resolveEffectiveBaseUrl()` in `src/core/discover.ts` to report ambiguous multi-port localhost candidates instead of guessing.
- **Intelligent Reference Mapping:**
  - Prevented arbitrary single-file route guessing (`daniel-gidey.png` defaults safely to `/`), added semantic section/component mapping (`suggestedSelectors`), responsive `viewportState`, `parentId` linking, and `referenceMap` (`pixelproof_image/discover.py`).
- **Multidimensional Visual Verification & Image Analysis:**
  - Added `pixelproof_image/multidimensional.py` evaluating layout shifts, missing/extra blocks, component sizing & hierarchy, typography/text-band alignment, color/background, image cropping, responsive consistency, and `critical`/`major`/`minor`/`harmless` defect classification.
  - Fixed `160px` NEAREST palette downsampling and multi-column row-median blindness in `pixelproof_image/analyze.py` with stratified multi-band sampling and row foreground occupancy.
- **Best-Iteration Protection & MCP Optimization:**
  - Preserves `<out>/best/` snapshots on improvements, detects regressions vs best (`bestComparison`), and emits prioritized `recommendations` (`pixelproof_image/iteration.py`).
  - Prioritizes highest-diff inline PNGs in `src/mcp/server.ts`, adds `compact` mode on `pixelproof_check`, and enriches MCP error payloads with `hintFor()`.

### Migration Notes (`v0.3.0` → `v0.4.0`)
- All existing CLI commands, `references.json` v1 manifests, and `build-config.json` v1 files remain backward-compatible.
- `compare_images()` defaults to `dimension_mode="auto"` (overlapping minor height drift `<= 5%` / `<= 4px`); pass `--dimension-mode strict` to restore strict exact-height aborts.

## v0.3.0

- **Phase 4: Interactive & Persistent Build Configuration (`pixelproof build`, `/pixelproof build`, `pixelproof_build`):**
  - Inspects existing architecture, dependencies, language, styling, component libraries, registered routes/sections, `design-spec.md`, and existing `.pixelproof/build-config.json` before any code generation.
  - Generates context-aware stack recommendations tailored to project/reference complexity (rather than a single fixed stack), preserves existing project technologies unless `--approve-changes` is confirmed, persists `.pixelproof/build-config.json` (`schemas/build-config.schema.json`) + `.pixelproof/implementation-plan.md`, and supports resuming/editing or `--accept-recommended` / `--non-interactive`.
- **Phase 3: Standardized Suggested Follow-ups (`src/core/followups.ts`, `pixelproof_followups`):**
  - Consistent post-init summary (`initSummary`) and state-aware, non-auto-executing `followUps` catalog across all supported AI coding agents.
- **Phase 2: Smart Reference Management (`pixelproof_image/stitch.py`, `capture.ts`, `discover.ts`):**
  - Supports multi-section pages, nested folders, visual overlap alignment (`detect_vertical_overlap`), lossless stitching, wide composite flagging, Playwright `section`/`scrollY`/`anchor` capture, and dev server identity validation.
- **Project-Root Screenshot Auto-Discovery (`pixelproof init` & `pixelproof_init` MCP tool):** Drop screenshots directly into an empty project root and run `/pixelproof init` (or `pixelproof init`) without explicit file paths.
- **AI Semantic Classification Separation (`--dry-run` + `--classifications`):** Deterministic file operations stay separate from AI-assisted visual classification; supports route/id/group overrides and reports `uncertainClassifications` instead of silently guessing generic filenames.
- **Safe Transactional Move/Rename & Rollback:** Safely moves confirmed project-root screenshots into `references/` preserving exact original bytes, resolves filename collisions without overwriting, and rolls back moved/created files on failure.
- **SHA-256 Deduplication, Asset Guard & Idempotency:** Detects duplicate images by content hash (`duplicatesSkipped`), leaves likely app assets (`favicon`, `logo`, `<=128px` icons) untouched (`skippedAssets`), and makes repeated `pixelproof init` runs idempotent.

## v0.2.0

Major agent usability and verification efficiency release:
- **Native Slash Commands & Universal `.agents/` Discovery:** `install-skill` and `uninstall-skill` now register `/pixelproof`, `/pixelproof init`, `/pixelproof verify` commands across Antigravity (`.agents/`), Claude Code (`.claude/commands/`), Cursor (`.cursor/commands/`), OpenCode, and Codex.
- **Built-in Reference Auto-Discovery (`pixelproof discover`):** Scans `references/` for screenshots, detects dimensions & `@2x` scaling, infers routes and active localhost ports, and writes valid `references.json` (also wired automatically into `pixelproof init` when images exist).
- **Unified Single-Call Verification (`pixelproof check`):** Combines capture, `iterate --regions`, progress evaluation, top defect bounding boxes, and `run_summary.json` into one CLI call.
- **Design Token Extraction (`pixelproof analyze`):** Deterministically extracts background color, light/dark polarity, dominant hex swatches, layout bands, and starter `design-spec.md` Markdown.
- **`fullPage` & `selector` Capture + `--tolerance` / `--ssim`:** Added `captureType: "fullPage" | "selector"`, anti-aliasing channel tolerance (`0–255`), and pure-NumPy Structural Similarity Index (`--ssim`).
- **Zero-Dependency MCP Server (`pixelproof mcp` & `install-skill --mcp`):** Exposes all tools natively over stdio JSON-RPC 2.0 and attaches diff PNGs directly as inline MCP images.

## v0.1.0 (preview)

Initial preview release of PixelProof: portable AI coding-agent skill and deterministic visual verification toolkit.

### What is Built

The CLI provides 9 commands (`pixelproof <command>`):
- `init`: Create starter reference manifest, folder, and configuration (`references.json`, `references/.gitkeep`, `pixelproof.config.json`).
- `validate`: Validate reference manifest JSON schema, relative paths, viewport bounds, and deviceScaleFactor.
- `inspect`: Inspect target frontend project directory in read-only mode (package manager, framework, scripts, styling, assets, git status).
- `capture`: Deterministically capture full-page and viewport screenshots for all registered manifest routes via Playwright (localhost-only).
- `compare`: Compare reference and actual images, compute Mean Absolute Error (MAE), count differing pixels, generate visual artifacts (overlay, diff, side-by-side), and calculate 4×4 regional grid metrics with priority ranking.
- `report`: Build and write final report files (`report.json` and `report.md`) enforcing honest completion criteria (OVERALL: COMPLETE or INCOMPLETE).
- `iterate`: Record refinement iterations, evaluate deltas vs previous iteration, and regenerate comparison artifacts under `<out>/comparison/`.
- `progress`: Evaluate iteration progress, regressions, stall detection, and stop reasons from state file.
- `doctor`: Check runtime environment, dependencies, Node.js, Python, and browser capabilities.

### Frameworks Tested

End-to-end benchmarked and verified across four frontend environments:
- **Vite + React** (`examples/real-app`): 2 routes (`/`, `/dashboard`), 1280×720, DSF 1.
- **Plain HTML/CSS/JS** (`examples/plain-html`): 2 routes (`/`, `/about`), 1280×720, DSF 1.
- **Next.js** (`examples/nextjs-app`): App router, 2 routes (`/`, `/about`), 1280×720, DSF 1.
- **Vite + Vue** (`examples/vue-app`): In-component path routing without router library, 2 routes (`/`, `/about`), 1280×720, DSF 1.

### Left Out by Decision

Per owner-delegated decisions (Appendix A, `docs/decisions.md`):
- **Perceptual SSIM**: Left out to prioritize deterministic numeric MAE and pixel-level diffing.
- **DOM Geometry Checks**: Left out in favor of non-intrusive screenshot-based visual comparison.
- **Factor R (Effort/Risk)**: Priority scoring uses $P = A \times S \times V$ without heuristic risk factor R.
- **Autonomous `run` Loop**: Left out to keep human and agent in control; iterative refinement is agent-driven via `iterate` and `progress`.

### Known Limits

- **Agent Portability**: Other coding agents remain UNTESTED (tested exclusively with Google Antigravity).
- **Platform Support**: Tested only on Linux; macOS and Windows are not yet verified in CI.
- **API & Schema Stability**: Schemas, CLI flags, and report shapes are proposals and may change before v1.0.
