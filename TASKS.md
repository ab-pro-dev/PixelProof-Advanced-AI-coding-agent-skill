# PixelProof Development Tasks

## v0.3.0 Baseline (Historical — Completed at `263c921`)
- [x] Smart Init (`pixelproof init` root auto-discovery, SHA-256 deduplication, rollback)
- [x] Smart Reference Management (`stitch.py`, `section` / `scrollY` / `anchor` capture, dev server validation)
- [x] Standardized Suggested Follow-ups (`src/core/followups.ts`, `pixelproof_followups`)
- [x] Interactive & Persistent Build Configuration (`src/core/build-config.ts`, `pixelproof build`)
- [x] Phase 5 E2E verification & `v0.3.0` release tag (`263c921`, npm publish pending user action)

---

## Core Redesign Roadmap (`docs/PIXELPROOF_CORE_REDESIGN.md`)
- [x] **Phase 0: Baseline and audit reproduction** (`PIXELPROOF_BASELINE_REPORT.md`, `AGENTS.md`, `112/112` TS + `140/140` Python verified)
- [x] **Phase 1: Lightweight skill and adaptive workflow** (`SKILL.md`, `docs/workflow.md`, `src/core/agent-templates.ts`, `src/core/build-config.ts`, `117/117` TS + `140/140` Python verified)
- [x] **Phase 2: Browser capture and comparison correctness** (`capture.ts`, `capture-manifest.ts`, `discover.ts`, `compare.py`, `overlay.py`, `report.py`, `PIXELPROOF_PHASE_2_REPORT.md` — verified in Phase 8)
- [x] **Phase 3: Intelligent Reference Mapping** (`pixelproof_image/discover.py`, `schemas/references.schema.json`, `PIXELPROOF_PHASE_3_REPORT.md` — verified in Phase 8)
- [x] **Phase 4: Image analysis & Multidimensional Visual Verification** (`pixelproof_image/multidimensional.py`, `analyze.py`, `report.py`, `cli.py`, `PIXELPROOF_PHASE_4_REPORT.md` — verified in Phase 8)
- [x] **Phase 5: Best-Iteration Protection & Intelligent Improvement** (`pixelproof_image/iteration.py`, `cli.py`, `src/core/check.ts`, `PIXELPROOF_PHASE_5_REPORT.md` — verified in Phase 8)
- [x] **Phase 6: CLI, MCP & Skill Optimization** (`src/mcp/server.ts`, `src/core/hints.ts`, `pixelproof_image/hints.py`, `SKILL.md`, `PIXELPROOF_PHASE_6_REPORT.md` — verified in Phase 8)
- [x] **Phase 7: Core Integration & Architecture Refinement** (`pixelproof_image/cli.py`, `src/core/check.ts`, `src/core/followups.ts`, `PIXELPROOF_PHASE_7_REPORT.md` — verified in Phase 8)
- [x] **Phase 8: Comparative Benchmarking & Comprehensive Final Verification** (`118/118` TS + `145/145` Python verified, `PIXELPROOF_PHASE_8_REPORT.md`)
- [x] **Phase 9: Bug Fixing, Final Optimization & Release Readiness** (`analyze.py` 5.8× speedup, `CHANGELOG.md`, `README.md`, `118/118` TS + `145/145` Python verified, `PIXELPROOF_PHASE_9_REPORT.md`)
- [ ] **Phase 6: Best Iteration Protection** (`.pixelproof/best/` snapshot & regression guard)
- [ ] **Phase 7: CLI and MCP optimization**
- [ ] **Phase 8: Comparative benchmarking**
- [ ] **Phase 9: Final integration and release**
