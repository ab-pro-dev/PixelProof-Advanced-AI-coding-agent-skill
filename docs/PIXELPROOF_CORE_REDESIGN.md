# PixelProof Core Redesign Roadmap

This roadmap governs the redesign of PixelProof from `v0.3.0` (`263c921`) into an **agent-first, evidence-driven visual verification toolkit** based on [PIXELPROOF_CRITICAL_AUDIT.md](./PIXELPROOF_CRITICAL_AUDIT.md) and [PIXELPROOF_BASELINE_REPORT.md](../PIXELPROOF_BASELINE_REPORT.md).

> **Scope Boundary:** Excludes PixelProof Motion, video processing, Smart Capture, and browser extension development.

---

## Permanent Redesign Principles
1. **Agent-first:** Preserve the AI coding agent's native visual reasoning and implementation freedom.
2. **Original evidence first:** Original screenshots (and `.pixelproof/slices/` for tall pages) remain the primary visual references.
3. **Adaptive assistance:** Avoid unnecessary mandatory operations, blocking gates, or redundant tool round-trips.
4. **Separation of concerns:** Deterministic measurements stay strictly separate from AI visual interpretations.
5. **No metric worship:** Numerical similarity (MAE, SSIM, differing pixels) is diagnostic evidence, never proof of complete design fidelity.
6. **Backward compatibility:** Preserve existing CLI flags, JSON schemas, and useful verification workflows.
7. **Quality over score-chasing:** Never optimize pixel scores at the expense of responsiveness, accessibility, functionality, or clean code.
8. **Single active implementation agent & continuous checkpoints:** One active implementation agent per phase; update tracking files at every phase boundary.

---

## Roadmap Phases

- **Phase 0: Baseline and Audit Reproduction (COMPLETED)**
  - Inspect repo, run baseline build/tests (`112` TS + `140` Python), reproduce F-01 through F-12, establish reproducible baseline experiments, and lock safe Git baseline (`263c921`).
- **Phase 1: Lightweight Skill and Adaptive Workflow**
  - Replace rigid 141-line mandatory workflow in `SKILL.md` and `agent-templates.ts` with a concise, opt-in agent-first guide.
  - Remove stale `"NOT BUILT YET"` contradictions; make `/pixelproof build` and `design-spec.md` optional rather than blocking gates.
- **Phase 2: Browser Capture Correctness**
  - Auto-detect or forward reference `colorScheme` (`dark` / `light`) to Playwright `captureUrl()` instead of hardcoding `"light"`.
  - Improve readiness stability and font/scroll handling for tall and dynamic pages.
- **Phase 3: Intelligent Reference Mapping**
  - Fix arbitrary filename route guessing (e.g., single root screenshot should default safely or confirm cleanly), refine section/route grouping, and keep original references primary.
- **Phase 4: Image Analysis Improvements**
  - Replace lossy `160px` NEAREST palette downsampling (`0.03%` sample on tall pages) with stratified multi-band sampling.
  - Fix `row_medians` blindness to multi-column card layouts and make `analyze` optional helper context.
- **Phase 5: Visual Verification Redesign**
  - Handle `1px`/minor `fullPage` height differences with clipped-overlap comparison + height-delta reporting instead of hard `dimension_mismatch` aborts.
  - Fix RGBA dark-mode alpha compositing and reframe region/MAE/SSIM outputs as visual anomaly hints (`diff.png`/`overlay.png`) rather than rigid pass/fail gates.
- **Phase 6: Best Iteration Protection**
  - Preserve `.pixelproof/best/` snapshots (captured actuals, comparison diffs, and metrics) whenever an iteration improves, preventing later edits from erasing the best verified state.
- **Phase 7: CLI and MCP Optimization**
  - Streamline overlapping CLI/MCP entrypoints, trim oversized JSON/inline-image payloads, and deduplicate `importReferenceImages` vs `smartInitProject` in `src/core/init.ts`.
- **Phase 8: Comparative Benchmarking**
  - Run controlled A/B benchmarks (native agent vs redesigned PixelProof) measuring visual fidelity, layout accuracy, token usage, tool call count, and time.
- **Phase 9: Final Integration and Release**
  - Full cross-platform regression verification, documentation updates, release notes, and user-approved release preparation.
