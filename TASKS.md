# PixelProof Development Tasks

## Phase 1: Smart Init — COMPLETED
- [x] Auto-discover reference screenshots in project root (`discoverRootScreenshots`)
- [x] Support single, tall `fullPage`, and multi-page screenshots
- [x] Separate deterministic file ops (`--dry-run`, `--classifications`) from AI visual classification
- [x] Transactional move/rename into `references/` with SHA-256 deduplication and rollback on failure
- [x] Asset guard (`favicon`, `logo`, `<=128x128` icons) and filename collision protection (`-2`, `-3`, ...)
- [x] Idempotent re-initialization and `uncertainClassifications` reporting
- [x] MCP `pixelproof_init` tool, CLI flags, skill templates, docs, and `tests/test_smart_init.test.ts`

## Phase 2: Smart Reference Management — COMPLETED
- [x] Backward-compatible `references.schema.json` & `manifest.py` metadata (`pageId`, `sectionId`, `sectionOrder`, `parentId`, `scrollY`, `anchor`, `viewportState`, `sourceKind`, `confidence`, `cropRegion`, `captureType: "section"`)
- [x] Visual overlap detection & lossless vertical stitching (`pixelproof_image/stitch.py`)
- [x] Folder/section-suffix grouping and wide composite flagging (`pixelproof_image/discover.py`)
- [x] Playwright `section`, `scrollY`, and `anchor` capture (`src/browser/capture.ts`, `capture-manifest.ts`)
- [x] Dev server identity validation (`validateDevServerCandidate`, `rejectedPorts` in `src/core/discover.ts`, `src/core/check.ts`)
- [x] `tests/test_smart_references.py` and `tests/test_phase2_references.test.ts`

## Phase 3: Standardized Suggested Follow-ups — COMPLETED
- [x] Shared follow-up action catalog (11 stable action IDs) & state-aware evaluator (`src/core/followups.ts`)
- [x] Post-init `initSummary` and non-auto-executing `followUps` (`autoExecute: false`)
- [x] Native selectable + numbered fallback (`numberedText`) across Antigravity, Claude, Cursor, Copilot, OpenCode, Codex
- [x] MCP `pixelproof_followups` tool and `tests/test_followups.test.ts`

## Phase 4: Interactive & Persistent Build Configuration — COMPLETED
- [x] Read-only context inspection & complexity-adaptive recommendations (`src/core/build-config.ts`)
- [x] Existing-project technology preservation & `approval_required` change gate
- [x] Versioned `.pixelproof/build-config.json` (`schemas/build-config.schema.json`) & `.pixelproof/implementation-plan.md`
- [x] Resume/edit/reset & non-interactive `--accept-recommended` / `--non-interactive`
- [x] CLI `pixelproof build`, MCP `pixelproof_build`, `/pixelproof build` workflows, and `tests/test_build_config.test.ts`

## Phase 5: Final Integration, Testing & Release Preparation — COMPLETED
- [x] Complete 15-step E2E test (`tests/test_phase5_e2e.test.ts`)
- [x] Cross-agent adapter & handover verification across all 6 adapters
- [x] Real tall screenshot end-to-end check (`/home/abpro/Downloads/daniel-gidey.png`, 1588x9175 -> 11 slices)
- [x] Documentation, troubleshooting, `CHANGELOG.md`, `TASKS.md`, `PROGRESS.md`, `HANDOVER.md`
- [ ] npm publish `v0.3.0` (awaiting explicit user authorization)
