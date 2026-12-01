# PixelProof Handover & Release Preparation

## Recommended Semantic Versioning Release: **`0.3.0`** (Minor Release)

### Why `0.3.0` (and not `0.2.3` or `1.0.0`)
- **Backward-compatible feature additions:** Introduces new CLI subcommand `pixelproof build`, new MCP tools (`pixelproof_init`, `pixelproof_followups`, `pixelproof_build`), new optional `references.json` metadata (`pageId`, `sectionId`, `sectionOrder`, `scrollY`, `anchor`, `captureType: "section"`, `sourceKind`, `confidence`, `cropRegion`), and `.pixelproof/build-config.json` (`schemas/build-config.schema.json`) without breaking any `0.2.x` manifest, CLI command, or schema.
- Follows SemVer `MINOR` bump (`0.2.2` -> `0.3.0`).

## Release Notes Summary (`v0.3.0`)
1. **Smart Init (`pixelproof init`, `/pixelproof init`, `pixelproof_init`):** Auto-discovers screenshots dropped in project root, filters out icons/assets, deduplicates by SHA-256, separates deterministic transactional file moves/renames (`--dry-run`, `--classifications`) from AI visual classification, rolls back on error, slices tall pages, and supports idempotent re-runs.
2. **Smart Reference Management:** Groups multi-section pages (`references/<page>/<section>.png` or `*-section-N.png`), aligns consecutive sections using deterministic visual overlap (`pixelproof_image/stitch.py`), extends Playwright capture for `section` / `scrollY` / `anchor`, flags wide composites, and validates dev server identity to prevent capturing unrelated apps on auto-detected ports.
3. **Standardized Suggested Follow-ups (`src/core/followups.ts`, `pixelproof_followups`):** Delivers consistent `initSummary` and state-aware, non-auto-executing `followUps` across Antigravity, Claude Code, Cursor, Copilot, OpenCode, and Codex.
4. **Interactive & Persistent Build Configuration (`pixelproof build`, `/pixelproof build`, `pixelproof_build`):** Inspects existing stack, references, and `design-spec.md`; recommends context-aware stacks; gates code generation until approved; persists `.pixelproof/build-config.json` + `.pixelproof/implementation-plan.md`; and supports resume/edit/non-interactive flows.

## Cross-Agent & Security Checklist
- **Security & Privacy:** All capture targets remain restricted to localhost (`127.0.0.1`, `localhost`, `::1`) unless `--allow-external` is explicitly supplied; `execFile` (`shell: false`) used for Python subprocesses; symlink and path-escape checks enforced on `init`, `discover`, `slice`, and `validate`.
- **Resource & File Safety:** Preflight validation runs before any disk mutation; transactional rollback restores moved files on failure; original screenshot bytes are preserved without re-encoding.
- **Platform Compatibility:** Pure Node.js (`>= 20`) `path`/`fs`/`crypto`/`net`/`http` and Python (`>= 3.12`) `pathlib`/`Pillow`/`NumPy` — cross-platform compatible across Linux, macOS, and Windows (tested live on Linux x86_64; Windows/macOS paths handled via `path.resolve`/`posix` normalization, though Windows/macOS CI runners were not executed in this local Linux session).
- **npm Publish Status:** **NOT published** (awaiting explicit user authorization).
