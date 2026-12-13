# AGENTS.md — PixelProof Agent Handover & Engineering Rules

This repository is executing the **PixelProof Core Redesign** ([docs/PIXELPROOF_CORE_REDESIGN.md](./docs/PIXELPROOF_CORE_REDESIGN.md)) grounded in [docs/PIXELPROOF_CRITICAL_AUDIT.md](./docs/PIXELPROOF_CRITICAL_AUDIT.md) and [PIXELPROOF_BASELINE_REPORT.md](./PIXELPROOF_BASELINE_REPORT.md).

## Permanent Redesign Principles
1. **Agent-first:** Preserve the AI coding agent's native visual reasoning and implementation freedom.
2. **Original evidence first:** Original screenshots (and `.pixelproof/slices/` strips for tall pages) remain the primary visual references.
3. **Adaptive assistance:** Never force unnecessary mandatory pre-code gates or tool calls.
4. **Deterministic vs AI separation:** Keep deterministic measurements (`compare`, `regions`, `capture`, `slice`) separate from AI interpretation.
5. **No metric worship:** Numerical scores (MAE, SSIM, differing pixels) are diagnostic evidence, never proof of complete design fidelity.
6. **Backward compatibility:** Preserve existing CLI commands, JSON schemas, and non-breaking defaults.
7. **Quality over score-chasing:** Never sacrifice responsiveness, accessibility, functionality, or clean code to lower pixel diff numbers.

## Scope Guardrails
- **Out of scope:** Do NOT add PixelProof Motion, video processing, Smart Capture, or browser extension code here. Keep Motion development separate.
- **One active implementation agent at a time:** Complete and verify the active phase, update `TASKS.md`, `PROGRESS.md`, and `HANDOVER.md`, and leave a clean Git state before handing over.

## Verification Commands
```bash
npm run build
npm test
.venv/bin/python -m pytest -q
```
