# PixelProof Critical Technical Audit

**Audit Date:** 2026-12-01  
**Audited Revision:** `v0.3.0` (commit `263c921`, `main`)  
**Scope:** Static source inspection, instruction/adapter audit, MCP/CLI contract review, and controlled Python/Node verification experiments. Excludes PixelProof Motion, video analysis, Smart Capture, and browser extensions.

---

## 1. Executive Summary

Your observation—that an AI coding agent produced a **better** frontend *without* PixelProof than *with* it—is **technically consistent with PixelProof's current design**.

PixelProof's **deterministic verification core** (Playwright capture, tall-page slicing, visual diff/overlay generation, localhost safety checks, and environment doctor) is solid. However, PixelProof's **agent orchestration layer** wraps that core in a rigid, high-ceremony workflow (`doctor` → `init --dry-run` → classification → `init` → `inspect` → `analyze` → `design-spec.md` → `build` → approval gate → `check` → `iterate` → `report`) that:

1. **Consumes ~5,500+ tokens of instructions and 10+ tool round-trips** before the agent writes its first line of UI code.
2. **Degrades visual fidelity via lossy abstractions**: `pixelproof analyze` shrinks tall pages (`1588×9175`) to **`28×160` pixels (`0.03%` of pixels)** before palette extraction and uses full-row median averaging that erases multi-column card sections.
3. **Penalizes harmless `1px` shifts 4× more heavily than deleted UI components**: in our controlled experiment, a `1px` vertical layout shift scored **`MAE = 4.353` (`2.07%` diff — fails `1.0%` target)** while **completely deleting the primary CTA button** scored **`MAE = 1.072` (`0.88%` diff — passes `< 1.0%`)**.
4. **Hardcodes `colorScheme: "light"`** in Playwright capture while providing **no best-iteration checkpointing**—so iterative "fixes" can overwrite a stronger earlier build.

**Bottom line:** Today, PixelProof adds measurable value **only** as an **optional post-build verification tool** (`slice` + `capture` + `diff.png` visual inspection), and **actively harms** output quality when used as a mandatory upfront gatekeeper and numerical score optimizer.

---

## 2. Existing Architecture & Actual Execution Workflow

PixelProof operates as a hybrid **TypeScript CLI/MCP orchestrator** (`src/`) delegating image processing and manifest validation to a **Python Pillow/NumPy CLI** (`pixelproof_image/`):

```
Agent (/pixelproof*)
  ├─► TS CLI / MCP Server (src/cli/index.ts, src/mcp/server.ts)
  │     ├─► Smart Init (src/core/init.ts: 942 lines)
  │     ├─► Build Config Gate (src/core/build-config.ts: 571 lines)
  │     ├─► Follow-ups Engine (src/core/followups.ts: 376 lines)
  │     ├─► Playwright Capture (src/browser/capture.ts, capture-manifest.ts)
  │     └─► Unified Check (src/core/check.ts)
  └─► Python CLI via execFile (pixelproof_image/cli.py)
        ├─► discover.py / stitch.py / slice.py
        ├─► analyze.py (palette + horizontal bands)
        ├─► compare.py / regions.py / overlay.py
        └─► iteration.py / final_report.py
```

### Actual Runtime Path Enforced on Agents
1. `pixelproof doctor` (environment check)
2. `pixelproof init --dry-run` → visual inspection → `pixelproof init --classifications <json>`
3. `pixelproof inspect --project .` + `pixelproof analyze --manifest references.json --markdown` → write `design-spec.md`
4. `pixelproof build` (blocks code generation with `canGenerateCode: false`) → user approval → `pixelproof build --accept-recommended`
5. Agent builds frontend
6. `pixelproof check` (Playwright capture + `iterate --regions` + `run_summary.json`)
7. Repeat step 6 up to `maxIterations` (`5`), then `pixelproof report`

---

## 3. Critical Findings & Root Causes

| ID | Severity | Area | Summary |
|---|---|---|---|
| **F-01** | **CRITICAL** | Workflow / Skill | Mandatory 10+ step ceremony and pre-code gating stifle native agent reasoning |
| **F-02** | **CRITICAL** | Comparison Metrics | Pixel MAE & `< 1.0%` diff threshold penalize `1px` shifts 4× more than deleted CTA buttons |
| **F-03** | **CRITICAL** | Refinement Loop | No best-iteration snapshot/rollback; `check` overwrites `.pixelproof/final/` every run |
| **F-04** | **CRITICAL** | Browser Capture | Playwright defaults to `colorScheme: "light"` even on dark-mode references |
| **F-05** | **HIGH** | Visual Analysis | `analyze.py` shrinks tall pages to `160px` max edge (`0.03%` sample) & misses multi-column cards |
| **F-06** | **HIGH** | Context / Tokens | Repetitive instructions + conflicting `"NOT BUILT YET"` docs waste context window |
| **F-07** | **HIGH** | Comparison Engine | `dimension_mismatch` hard-aborts on `1px` `fullPage` height difference |
| **F-08** | **HIGH** | Build Config | `build-config.ts` infers tech stack from route count alone and gates coding |
| **F-09** | **MEDIUM** | Image Loading | `compare.py` composites RGBA transparency over pure white `(255,255,255)` |
| **F-10** | **MEDIUM** | Region Ranking | `areaFraction * diffRatio` lets large empty backgrounds outrank broken small controls |
| **F-11** | **MEDIUM** | CLI / MCP | Redundant command surface (16 CLI commands, 10 MCP tools) & oversized `init.ts` |
| **F-12** | **LOW** | Portability | Live verification covers Linux x86_64 only; Windows/macOS runtime unverified in session |

---

### Detailed Findings with Evidence

#### F-01 [CRITICAL] — Over-Controlling Skill Instructions & Pre-Code Ceremony
- **Evidence:**
  - `SKILL.md` (`11,184` chars, `141` lines, `~2,796` est. tokens) defines **"The Mandatory Workflow"** (lines 35–46) requiring sequential execution of Steps 01–08, plus **"How to Inspect and Analyze Screenshots"** (lines 49–53) forcing `design-spec.md` creation before coding, and **"How to Iterate and Stop"** (lines 87–116).
  - `src/core/agent-templates.ts` (`10,903` chars, `~2,726` est. tokens) adds 4 slash workflows (`pixelproof`, `pixelproof-init`, `pixelproof-build`, `pixelproof-verify`) and explicitly forbids coding until `canGenerateCode === true` (`build-config.ts`).
  - `src/core/followups.ts` + `src/core/init.ts` append structured `initSummary` and `followUps` JSON objects to `init` and `check` outputs, further instructing agents to render menus and wait before proceeding.
- **Root Cause & Impact:** Without PixelProof, a modern coding agent looks directly at the screenshot, plans the layout natively in one mental pass, and writes clean idiomatic components immediately. With PixelProof, the agent spends ~8–12 tool calls and thousands of tokens on `doctor`, `init --dry-run`, `classifications.json`, `analyze`, `design-spec.md`, and `build-config.json` *before writing any UI*, fragmenting its visual memory of the original design across JSON schemas.

#### F-02 [CRITICAL] — Visual Metrics Do Not Measure Design Fidelity (Verified by Experiment)
- **Evidence:**
  - `pixelproof_image/compare.py:213-215`: computes raw channel-wise `np.mean(np.abs(ref - act))` (`mae`).
  - `pixelproof_image/regions.py:133-146`: computes `differingPixels` and `diffRatio`.
  - `src/core/build-config.ts:253`: sets default target `maxDifferingPixelsPct: 1.0`.
  - **Executed Experiment A** (on `1280×720` mock UI with 12 text bars and a `180×44` primary CTA button):
    - **1px vertical shift** (visually ~99% faithful): **`MAE = 4.353`**, **`SSIM = 0.9200`**, **`differingPixels = 19,106 (2.07%)`** → **FAILS `1.0%` threshold**.
    - **Deleted primary CTA button** (broken conversion UI): **`MAE = 1.072`**, **`SSIM = 0.9942`**, **`differingPixels = 8,145 (0.88%)`** → **PASSES `1.0%` threshold**.
- **Root Cause & Impact:** Pixel-exact metrics are hypersensitive to 1px subpixel/font-metric/line-height shifts across dense text, and insensitive to deleted high-importance UI elements that occupy small screen area. Agents pushed to "reduce differingPixels" resort to brittle `margin-top: -1px` / fixed-pixel hacks instead of clean responsive CSS.

#### F-03 [CRITICAL] — No Best-Iteration Protection Against Regressions
- **Evidence:**
  - `pixelproof_image/iteration.py:115-160`: appends metric summaries (`mae`, `differingPixels`) to `iterations.json` and computes deltas *relative to the previous iteration only*. It stores **zero** snapshots of source code, captured screenshots, or diff artifacts from the best-scoring iteration.
  - `src/core/check.ts:193`: calls `captureFromManifest({ ..., overwrite: true })` and `iterate ... --overwrite`, overwriting `.pixelproof/final/*.png` and `.pixelproof/comparison/*` on every loop.
- **Root Cause & Impact:** If an agent starts with a clean layout in Iteration 1, tweaks CSS in Iteration 2 to chase a region score, and accidentally breaks responsiveness or alignment, `iterations.json` only reports `"state": "worse"`—with no mechanism to inspect or restore Iteration 1's rendered artifacts.

#### F-04 [CRITICAL] — Hardcoded `colorScheme: "light"` in Playwright Capture
- **Evidence:**
  - `src/browser/capture.ts:230`: `const colorScheme = options.colorScheme ?? "light";`
  - `src/browser/capture-manifest.ts:170-182`: calls `captureUrl({...})` **without** forwarding any `colorScheme` field from `references.json` or `analyze.py` (`theme: "dark" | "light"`).
- **Root Cause & Impact:** Any dark-mode reference implemented with `prefers-color-scheme: dark` (or Tailwind `darkMode: 'media'`) is captured in forced light mode by Chromium, producing massive false pixel differences on every run.

#### F-05 [HIGH] — Lossy `160px` Downsampling & Row-Median Blindness in `analyze.py`
- **Evidence:**
  - `pixelproof_image/analyze.py:28-32`: `scale = min(1.0, 160.0 / max(1, max(w, h)))` with `Image.Resampling.NEAREST`.
    - On the user's real screenshot `/home/abpro/Downloads/daniel-gidey.png` (`1588×9175`), `scale = 0.01744`, shrinking the entire `14.57M`-pixel website down to **`28×160` (`4,480` pixels — `0.03%` of pixels)** before `MEDIANCUT` quantization.
  - `pixelproof_image/analyze.py:65`: `row_medians = np.median(rgb_arr.astype(np.float64), axis=1)`.
  - **Executed Experiment B** (`1588×9175` page with two `250×300` colored cards side-by-side at `y=400..700`): `analyze_image` reported **`bandCount: 1`**—completely missing the card section because cards covering `< 50%` of row width leave the row median equal to the background color.
- **Root Cause & Impact:** Relying on `analyze --markdown` and `design-spec.md` instead of native visual inspection causes the agent to miss multi-column card bands, subtle borders, shadows, and small accent colors.

#### F-06 [HIGH] — Stale Documentation Contradictions & Context Bloat
- **Evidence:**
  - `SKILL.md:43-45` still claims `"SSIM: NOT BUILT YET; DOM geometry checks: NOT BUILT YET; severity labels (high/medium/low): NOT BUILT YET"`, while `SKILL.md:70, 116` repeat `"pixelproof run: NOT BUILT YET"`—even though `ssim` (`--ssim` in `compare.py` & `check.ts`) IS built.
  - `src/mcp/server.ts` (`19,935` chars, `533` lines) exposes 10 tools (`pixelproof_init`, `discover`, `analyze`, `slice`, `inspect`, `build`, `check`, `report`, `followups`, `doctor`), overlapping heavily with CLI commands and attaching up to 4 inline base64 PNGs (up to 4 MB each) in `pixelproof_check`.

#### F-07 [HIGH] — Hard `dimension_mismatch` Failure on `1px` Full-Page Height Drift
- **Evidence:** `pixelproof_image/compare.py:197-210`: if `ref_size != act_size` (e.g., `1588×9175` reference vs `1588×9174` browser render), `compare_images` immediately fails with `dimension_mismatch`, returning **no MAE, no SSIM, no diff image, and no region ranking**.
- **Impact:** Tall full-page websites almost always vary by a few pixels due to font rendering or line wrapping. Failing hard without generating a diff forces agents into fragile fixed-height CSS (`height: 9175px`) to make the tool run.

#### F-08 [HIGH] — Over-Prescriptive `build-config.ts` Stack Heuristics
- **Evidence:** `src/core/build-config.ts:199-231` picks `html-css` (`<=1` route, no mobile/tall/sections), `vite-react` (`2–4` routes), or `next` + `app-router` + `shadcn-ui` (`>=5` routes) purely from `references.json` counts, ignoring user prompt nuance (e.g., an interactive dashboard on 1 route). Its approval gate (`canGenerateCode: false`) adds an extra blocking turn even when the user already specified the stack in their prompt.

#### F-09 [MEDIUM] — RGBA Alpha Compositing Assumes White Background
- **Evidence:** `pixelproof_image/compare.py:76-80` composites `RGBA`, `LA`, and `P` images over `(255, 255, 255, 255)` unconditionally, distorting semi-transparent edges/shadows on dark-mode screenshots.

#### F-10 [MEDIUM] — Uniform 4×4 Grid Biases Toward Large Blank Regions
- **Evidence:** `pixelproof_image/regions.py:183-185`: `score = float(item["areaFraction"] * item["diffRatio"])`. On a `1588×9175` page (`2,293px`-tall cells in a 4×4 grid!), each cell spans multiple sections, mixing unrelated diffs and letting wide background tint shifts outrank broken buttons/inputs.

#### F-11 [MEDIUM] — Redundant CLI/MCP Surface & Monolithic `init.ts`
- **Evidence:** `src/core/init.ts` is `942` lines (`32,504` chars) with two parallel import paths (`importReferenceImages` and `smartInitProject`). CLI has 16 commands (`init`, `discover`, `build`, `analyze`, `slice`, `check`, `validate`, `inspect`, `capture`, `compare`, `report`, `iterate`, `progress`, `doctor`, `mcp`, `install-skill`/`uninstall-skill`), many of which (`validate`, `capture`, `compare`, `iterate`, `progress`) are already wrapped inside `check` or `init`.

#### F-12 [LOW] — Cross-Platform Runtime Verification Gap
- **Evidence:** All 112 TS and 140 Python tests passed on Linux x86_64 (`Node v24.22.2`, `Python 3.14.4`); Windows and macOS CI runners were not executed in this session (cross-platform compatibility is inferred from standard library usage).

---

## 4. What Genuinely Helps vs What Restricts AI Agents

| Component | Verdict | Why |
|---|---|---|
| `pixelproof slice` (`slice.py`) | **KEEP (High Value)** | Vision models genuinely downscale `9,000px` tall screenshots; `1000px` overlapping strips preserve readable copy at 1:1 scale. |
| `pixelproof check` / `capture.ts` | **SIMPLIFY & FIX** | Automated headless Chromium localhost capture + `diff.png`/`overlay.png` saves manual browser checks—once `colorScheme` and `dimension_mismatch` tolerance are fixed. |
| `pixelproof doctor` | **KEEP (Optional)** | Fast 1-command check for Playwright/Python readiness. |
| `pixelproof_image/stitch.py` | **KEEP (Utility)** | Safe overlap detection without fabricating missing geometry. |
| Mandatory `/pixelproof build` gate | **REMOVE / MAKE OPT-IN** | Adds blocking turns and rigid heuristics when the agent/user already knows the stack. |
| Mandatory `analyze --markdown` → `design-spec.md` | **SIMPLIFY / OPTIONAL** | `160px` quantization & row-median bands lose visual nuance compared to the agent looking at `.pixelproof/slices/` directly. |
| Pixel MAE / `1.0%` stop target | **REDESIGN** | Penalizes `1px` shifts over missing UI elements; must never be treated as a primary quality gate. |
| `SKILL.md` 8-step mandatory script | **REPLACE WITH LIGHTWEIGHT GUIDE** | Replace rigid 141-line process with concise, non-blocking tool recipes (~35 lines). |

---

## 5. Reference Management, Verification & MCP Assessment

1. **Reference Understanding:** Agents perform best when they inspect the **original image (and `.pixelproof/slices/` strips for tall pages)** directly with native vision. PixelProof's `discover.py` + `analyze.py` pipeline encourages agents to build from `references.json` + `design-spec.md` summaries instead of holistic visual inspection. Also, `discover.py` still guesses routes from arbitrary filenames (`daniel-gidey.png` → `/daniel-gidey` instead of `/`) unless overridden.
2. **Verification & Refinement:** Because Playwright enforces `colorScheme: "light"`, `compare.py` aborts on 1px height mismatches, and `iteration.py` keeps no best-iteration checkpoint, the refinement loop can degrade an initially good UI into brittle pixel-hacked CSS.
3. **CLI & MCP Overhead:** Having both 16 CLI commands and 10 MCP tools forces the agent to spend turns choosing/calling tools (`doctor`, `init`, `inspect`, `analyze`, `build`, `validate`, `check`, `report`, `followups`) rather than building UI. For most agents, **3 focused capabilities** (`slice`, `capture + diff`, `doctor`) are sufficient.

---

## 6. Comparative Evaluation (Executed vs Hypothesis)

| Dimension | Without PixelProof | With PixelProof (`v0.3.0`) | Evidence Basis |
|---|---|---|---|
| **Pre-code Token Overhead** | `0` extra skill/schema tokens | `~5,522+` tokens (`SKILL.md` + `agent-templates.ts`) + JSON outputs | **Measured** (`wc -c` / `len/4`) |
| **Pre-code Tool Calls** | `0–1` (read screenshot directly) | `5–9` (`doctor`, `init --dry-run`, `init`, `inspect`, `analyze`, `build`, `build --approve`) | **Verified** in `SKILL.md` & `agent-templates.ts` |
| **Tall Screenshot Readability** | Native vision downscales tall PNGs (`>3000px`) | **Better** via `1000px` PNG strips (`.pixelproof/slices/`) | **Executed** on `daniel-gidey.png` (`1588×9175` → 11 strips) |
| **Metric Alignment w/ UX** | Agent judges hierarchy & components holistically | **Worse** if optimizing MAE/`<1%`: `1px` shift (`2.07%`) > deleted CTA (`0.88%`) | **Executed Experiment A** |
| **Dark-Mode Capture Fidelity** | Agent builds dark mode directly | Playwright forces `colorScheme: "light"` unless overridden | **Verified** in `capture.ts:230` |
| **Overall First-Pass UI Quality** | Higher creative coherence, fewer brittle hacks | Higher risk of rigid layout/CSS hacks to satisfy pixel metrics | **Hypothesis** (consistent with user's A/B test & F-01–F-05) |

---

## 7. Prioritized Improvement Roadmap

1. **P0 — Strip Mandatory Ceremony (`SKILL.md`, `agent-templates.ts`):** Reduce `SKILL.md` to a concise opt-in toolkit guide (~40 lines). Never block code generation with `build-config.json` or force `design-spec.md` generation unless requested.
2. **P0 — Fix Capture & Comparison Correctness (`capture.ts`, `compare.py`):**
   - Auto-pass `colorScheme: "dark" | "light"` from detected reference polarity into `captureUrl()`.
   - Replace hard `dimension_mismatch` abort on `fullPage` captures with clipped-overlap comparison + explicit height-delta reporting.
3. **P0 — Add Best-Iteration Snapshot Protection (`iteration.py`, `check.ts`):** Save `.pixelproof/best/` artifacts whenever visual metrics genuinely improve so regressions never overwrite the best verified state.
4. **P1 — Replace `160px` Quantization & Reframe Metrics (`analyze.py`, `regions.py`):** Sample at higher resolution (`>= 800px` or stratified row sampling), remove row-median blindness, and frame pixel diffs strictly as **visual anomaly hints** (`diff.png` + `overlay.png`) rather than pass/fail quality gates.
5. **P2 — Consolidate CLI/MCP Surface:** Merge overlapping commands into 4 core entrypoints (`slice`, `capture`, `diff`, `doctor`) and remove duplicated `importReferenceImages` vs `smartInitProject` paths in `init.ts`.

---

## 8. Final Assessment: Does PixelProof Currently Add Measurable Value?

**Yes, selectively — No, as a mandatory end-to-end framework.**

- **Where it adds clear value today:** Cropping ultra-tall screenshots into readable `1000px` strips (`pixelproof slice`) and providing automated headless Chromium screenshots + visual diff overlays (`diff.png`) *after* the agent finishes building.
- **Why agents perform better without it today:** In `v0.3.0`, PixelProof imposes ~5,500+ tokens of rigid workflow rules, gates coding behind `build-config.json`, summarizes visuals through lossy `160px` / row-median abstractions, hardcodes light-mode browser captures, lacks regression rollback, and scores `1px` layout shifts worse than missing CTA buttons. Removing the workflow ceremony and keeping PixelProof as a lightweight **post-build visual check + tall-page slicer** will immediately restore native agent quality while keeping deterministic verification intact.
