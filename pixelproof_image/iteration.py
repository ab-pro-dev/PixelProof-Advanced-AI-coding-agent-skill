"""PixelProof iteration tracking, delta calculation, and progress evaluation.

AGENT PROPOSAL: Proposed iteration state schema, delta calculation rules,
stall detection window (default: 2), regression tracking rules, and stop reasons
("blocked", "no_differences", "limit_reached", "stalled") pending open architectural questions Q1 and Q8.

Tracks refinement iterations (§8.1, §8.3, §19 Phase 3) by appending iteration evidence
to an atomic state file (iterations.json), measuring progress (MAE and differing pixels)
relative to the previous iteration, and evaluating stop reasons (§8.4).
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import tempfile
from typing import Any, Union

from pixelproof_image.hints import make_error


def _summarize_iteration_quality(
    curr_refs: dict[str, Any],
    run_results: list[dict[str, Any]],
) -> dict[str, Any]:
    compared_vals = [r for r in curr_refs.values() if r.get("status") == "compared"]
    compared_count = len(compared_vals)
    total_pixels = sum(int(r.get("differingPixels", 0)) for r in compared_vals)
    mean_mae = (
        sum(float(r.get("mae", 0.0)) for r in compared_vals) / float(compared_count)
        if compared_count > 0
        else float("inf")
    )
    defect_counts = [
        int(res["multidimensional"]["meaningfulDefectCount"])
        for res in run_results
        if res.get("status") == "compared"
        and isinstance(res.get("multidimensional"), dict)
        and "meaningfulDefectCount" in res["multidimensional"]
    ]
    meaningful_defects = sum(defect_counts) if len(defect_counts) == compared_count and compared_count > 0 else None
    return {
        "comparedCount": compared_count,
        "totalDifferingPixels": total_pixels,
        "meanMae": mean_mae if compared_count > 0 else None,
        "meaningfulDefectCount": meaningful_defects,
    }


def _is_better_iteration(
    curr_summary: dict[str, Any],
    best_summary: dict[str, Any] | None,
) -> bool:
    if best_summary is None:
        return True
    c_comp = int(curr_summary.get("comparedCount", 0))
    b_comp = int(best_summary.get("comparedCount", 0))
    if c_comp != b_comp:
        return c_comp > b_comp
    if c_comp == 0:
        return False

    c_def = curr_summary.get("meaningfulDefectCount")
    b_def = best_summary.get("meaningfulDefectCount")
    if c_def is not None and b_def is not None and int(c_def) != int(b_def):
        return int(c_def) < int(b_def)

    c_px = int(curr_summary.get("totalDifferingPixels", 0))
    b_px = int(best_summary.get("totalDifferingPixels", 0))
    if c_px != b_px:
        return c_px < b_px

    c_mae = curr_summary.get("meanMae")
    b_mae = best_summary.get("meanMae")
    if c_mae is not None and b_mae is not None:
        return float(c_mae) < float(b_mae)
    return False


def _snapshot_best_artifacts(
    base_out_dir: Path,
    best_doc: dict[str, Any],
) -> str | None:
    """Preserve best iteration screenshots and comparison artifacts under <out>/best/."""
    try:
        best_dir = base_out_dir / "best"
        best_final = best_dir / "final"
        best_comp = best_dir / "comparison"
        best_dir.mkdir(parents=True, exist_ok=True)

        src_final = base_out_dir / "final"
        if src_final.exists() and src_final.is_dir():
            if best_final.exists():
                shutil.rmtree(best_final)
            best_final.mkdir(parents=True, exist_ok=True)
            for item in src_final.iterdir():
                if item.is_file():
                    shutil.copy2(item, best_final / item.name)

        src_comp = base_out_dir / "comparison"
        if src_comp.exists() and src_comp.is_dir():
            if best_comp.exists():
                shutil.rmtree(best_comp)
            best_comp.mkdir(parents=True, exist_ok=True)
            for item in src_comp.iterdir():
                if item.is_file():
                    shutil.copy2(item, best_comp / item.name)

        summary_path = best_dir / "best_summary.json"
        summary_path.write_text(json.dumps(best_doc, indent=2) + "\n", encoding="utf-8")
        return "best"
    except OSError:
        return None


def build_correction_recommendations(
    run_results: list[dict[str, Any]],
    best_comparison: dict[str, Any],
    progress_eval: dict[str, Any],
) -> list[dict[str, Any]]:
    """Build prioritized, actionable next-correction recommendations."""
    recs: list[dict[str, Any]] = []
    if best_comparison.get("regressedVsBest"):
        best_num = best_comparison.get("bestIterationNumber")
        snap = best_comparison.get("bestSnapshotDir") or ".pixelproof/best"
        recs.append({
            "priority": "high",
            "kind": "revert_regression",
            "message": (
                f"Current iteration regressed vs best iteration #{best_num}. "
                f"Inspect {snap} and revert recent visual regressions before making further edits."
            ),
        })

    severity_order = {"critical": 0, "major": 1, "minor": 2, "harmless": 3}
    defect_items: list[tuple[int, str, dict[str, Any]]] = []
    for res in run_results:
        if res.get("status") != "compared":
            continue
        ref_id = str(res.get("referenceId") or "unknown")
        md = res.get("multidimensional")
        if isinstance(md, dict) and isinstance(md.get("defects"), list):
            for d in md["defects"]:
                sev = str(d.get("severity") or "minor")
                if sev == "harmless":
                    continue
                defect_items.append((severity_order.get(sev, 2), ref_id, d))

    defect_items.sort(key=lambda x: x[0])
    for _, ref_id, d in defect_items[:3]:
        recs.append({
            "priority": "high" if d.get("severity") == "critical" else "medium",
            "kind": f"fix_{d.get('dimension', 'visual')}",
            "referenceId": ref_id,
            "message": f"[{ref_id}] {d.get('summary', 'Address visual defect.')}",
            **({"region": d["region"]} if "region" in d else {}),
        })

    if not recs and progress_eval.get("stopReason") == "stalled":
        recs.append({
            "priority": "medium",
            "kind": "stop_pixel_chasing",
            "message": "Visual progress stalled; verify layout, accessibility, and interactive behavior directly rather than chasing minor pixel noise.",
        })
    return recs[:5]


def record_iteration(
    state_dir: Union[str, os.PathLike],
    run_results: list[dict[str, Any]],
    max_iterations: int = 5,
    overwrite: bool = False,
    out_dir: Union[str, os.PathLike, None] = None,
) -> dict[str, Any]:
    """Record one refinement iteration and compute deltas vs the previous iteration.

    Args:
        state_dir: Directory where iterations.json is stored.
        run_results: List of run_comparison outputs (compared or failed), one per reference.
        max_iterations: Maximum allowed iterations (stored in state; not enforced as a stop here).
        overwrite: Unused flag matching CLI conventions; earlier iterations are never overwritten.

    Returns:
        Result dictionary containing:
        - "status": "recorded" (or "failed" on error)
        - "iteration": Current iteration number (1-based)
        - "maxIterations": Configured maximum iterations
        - "iterationsRemaining": Remaining iterations (max(0, maxIterations - iteration))
        - "overLimit": Boolean indicating whether iteration > maxIterations
        - "deltas": Dictionary of per-reference delta metrics vs previous iteration
        - Optionally "maxIterationsIgnored": True if passed max_iterations differed from stored state.
    """
    state_dir_path = Path(state_dir)
    state_file = state_dir_path / "iterations.json"

    stored_max = max_iterations
    max_iterations_ignored = False
    iterations_list: list[dict[str, Any]] = []
    prev_best: dict[str, Any] | None = None

    if state_file.exists():
        try:
            with open(state_file, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception as err:
            return {
                "status": "failed",
                "error": make_error(
                    "state_corrupt",
                    f"State file {state_file} is corrupt or unparseable: {err}",
                ),
            }

        if (
            not isinstance(data, dict)
            or data.get("version") != 1
            or not isinstance(data.get("iterations"), list)
        ):
            return {
                "status": "failed",
                "error": make_error(
                    "state_corrupt",
                    f"State file {state_file} has invalid structure or unsupported version",
                ),
            }

        stored_max = data.get("maxIterations", max_iterations)
        if max_iterations != stored_max:
            max_iterations_ignored = True

        iterations_list = data["iterations"]
        if isinstance(data.get("bestIteration"), dict):
            prev_best = data["bestIteration"]

    number = len(iterations_list) + 1
    timestamp = datetime.now(timezone.utc).isoformat()

    # Parse run_results into per-reference status and metrics
    curr_refs: dict[str, Any] = {}
    for res in run_results:
        ref_id = res.get("referenceId", "unknown")
        status = res.get("status")
        if status == "compared":
            curr_refs[ref_id] = {
                "status": "compared",
                "mae": float(res["metrics"]["mae"]),
                "differingPixels": int(res["differingPixels"]),
            }
        else:
            err = res.get("error", {})
            code = err.get("code") if isinstance(err, dict) else str(err)
            curr_refs[ref_id] = {
                "status": "failed",
                "errorCode": code or "unknown_error",
            }

    new_iteration_entry = {
        "number": number,
        "timestamp": timestamp,
        "references": curr_refs,
    }

    # Compute deltas vs previous iteration only
    deltas: dict[str, Any] = {}
    prev_refs: dict[str, Any] | None = (
        iterations_list[-1].get("references") if iterations_list else None
    )

    for ref_id, curr_info in curr_refs.items():
        if prev_refs is None or ref_id not in prev_refs:
            deltas[ref_id] = {"state": "new"}
        else:
            prev_info = prev_refs[ref_id]
            prev_status = prev_info.get("status")
            curr_status = curr_info.get("status")

            if prev_status == "compared" and curr_status == "failed":
                deltas[ref_id] = {"state": "failed"}
            elif prev_status == "failed" and curr_status == "compared":
                deltas[ref_id] = {"state": "recovered"}
            elif prev_status == "failed" and curr_status == "failed":
                deltas[ref_id] = {"state": "failed"}
            else:
                curr_pixels = curr_info["differingPixels"]
                prev_pixels = prev_info["differingPixels"]
                pixels_delta = curr_pixels - prev_pixels
                mae_delta = float(curr_info["mae"] - prev_info["mae"])

                if pixels_delta < 0:
                    delta_state = "improved"
                elif pixels_delta > 0:
                    delta_state = "worse"
                else:
                    delta_state = "same"

                deltas[ref_id] = {
                    "state": delta_state,
                    "maeDelta": mae_delta,
                    "pixelsDelta": pixels_delta,
                }

    curr_summary = _summarize_iteration_quality(curr_refs, run_results)
    is_new_best = _is_better_iteration(curr_summary, prev_best)

    if is_new_best:
        best_doc: dict[str, Any] = {
            "number": number,
            "timestamp": timestamp,
            "comparedCount": curr_summary["comparedCount"],
            "totalDifferingPixels": curr_summary["totalDifferingPixels"],
            "meanMae": curr_summary["meanMae"],
            "meaningfulDefectCount": curr_summary["meaningfulDefectCount"],
            "references": curr_refs,
        }
    else:
        assert prev_best is not None
        best_doc = prev_best

    base_out = Path(out_dir) if out_dir is not None else (
        state_dir_path.parent if state_dir_path.name == "state" else None
    )
    snapshot_dir: str | None = best_doc.get("snapshotDir")
    if is_new_best and base_out is not None and base_out.exists():
        snap = _snapshot_best_artifacts(base_out, best_doc)
        if snap:
            snapshot_dir = snap
            best_doc["snapshotDir"] = snap

    # Compare current iteration against best iteration
    per_ref_vs_best: dict[str, Any] = {}
    best_refs = best_doc.get("references", {})
    for ref_id, curr_info in curr_refs.items():
        if is_new_best:
            per_ref_vs_best[ref_id] = {"state": "best", "pixelsDeltaVsBest": 0, "maeDeltaVsBest": 0.0}
        elif ref_id not in best_refs:
            per_ref_vs_best[ref_id] = {"state": "new"}
        elif curr_info.get("status") != "compared":
            per_ref_vs_best[ref_id] = {"state": "failed"}
        elif best_refs[ref_id].get("status") != "compared":
            per_ref_vs_best[ref_id] = {"state": "recovered"}
        else:
            px_delta_best = int(curr_info["differingPixels"]) - int(best_refs[ref_id]["differingPixels"])
            mae_delta_best = float(curr_info["mae"]) - float(best_refs[ref_id]["mae"])
            ref_state = (
                "worse_than_best"
                if px_delta_best > 0
                else ("improved_vs_best" if px_delta_best < 0 else "same_as_best")
            )
            per_ref_vs_best[ref_id] = {
                "state": ref_state,
                "pixelsDeltaVsBest": px_delta_best,
                "maeDeltaVsBest": mae_delta_best,
            }

    regressed_vs_best = (not is_new_best) and (
        curr_summary["comparedCount"] < int(best_doc.get("comparedCount", 0))
        or curr_summary["totalDifferingPixels"] > int(best_doc.get("totalDifferingPixels", 0))
    )
    best_comparison: dict[str, Any] = {
        "bestIterationNumber": best_doc["number"],
        "isNewBest": is_new_best,
        "regressedVsBest": regressed_vs_best,
        "totalPixelsDeltaVsBest": (
            0
            if is_new_best
            else curr_summary["totalDifferingPixels"] - int(best_doc.get("totalDifferingPixels", 0))
        ),
        "perReferenceVsBest": per_ref_vs_best,
        **({"bestSnapshotDir": snapshot_dir} if snapshot_dir else {}),
    }

    # Atomic write to state file
    state_dir_path.mkdir(parents=True, exist_ok=True)
    state_doc = {
        "version": 1,
        "maxIterations": stored_max,
        "bestIteration": best_doc,
        "iterations": iterations_list + [new_iteration_entry],
    }

    tmp_fd, tmp_file = tempfile.mkstemp(
        dir=state_dir_path,
        prefix="iterations_",
        suffix=".tmp",
    )
    try:
        with os.fdopen(tmp_fd, "w", encoding="utf-8") as f:
            json.dump(state_doc, f, indent=2)
            f.write("\n")
        os.replace(tmp_file, state_file)
    except Exception:
        if os.path.exists(tmp_file):
            try:
                os.unlink(tmp_file)
            except OSError:
                pass
        raise

    remaining = max(0, stored_max - number)
    over_limit = number > stored_max
    progress_eval = evaluate_progress(state_doc, stall_window=2)
    recommendations = build_correction_recommendations(run_results, best_comparison, progress_eval)

    result: dict[str, Any] = {
        "status": "recorded",
        "iteration": number,
        "maxIterations": stored_max,
        "iterationsRemaining": remaining,
        "overLimit": over_limit,
        "deltas": deltas,
        "bestComparison": best_comparison,
        "recommendations": recommendations,
        "progress": progress_eval,
    }
    if max_iterations_ignored:
        result["maxIterationsIgnored"] = True

    return result


def evaluate_progress(
    state: dict[str, Any],
    stall_window: int = 2,
) -> dict[str, Any]:
    """Evaluate refinement progress, regressions, stall condition, and stop reasons.

    AGENT PROPOSAL: Stall detection window (N=2), regression tracking rules,
    and stop reasons ("blocked", "no_differences", "limit_reached", "stalled")
    are proposals pending open questions Q1 and Q8.

    Args:
        state: Parsed dictionary from iterations.json.
        stall_window: Number of consecutive non-decreasing transitions required to trigger stalled (default: 2).

    Returns:
        Dictionary containing:
        - "totalDifferingPixels": List of per-iteration total differing pixels over COMPARED references only.
        - "regressions": List of regression entries for the latest iteration vs previous:
          [{"id": str, "kind": "worse" | "failed", ["pixelsDelta": int]}].
        - "stalled": Boolean indicating if total did not decrease for at least stall_window consecutive iterations.
        - "stallWindow": Configured stall window integer.
        - "stopReason": Precedence-evaluated reason string or None.
        - "stopIsSuccess": Always False (spec §8.4: stop condition is not a success condition).
    """
    if not isinstance(state, dict):
        raise ValueError("state must be a dictionary")
    if not isinstance(stall_window, int) or isinstance(stall_window, bool) or stall_window < 1:
        raise ValueError(f"stall_window must be an integer >= 1, got {stall_window!r}")

    iterations = state.get("iterations", [])
    max_iterations = state.get("maxIterations", 5)

    totals: list[int] = []
    for it in iterations:
        refs = it.get("references", {})
        tot = sum(
            r["differingPixels"]
            for r in refs.values()
            if r.get("status") == "compared" and "differingPixels" in r
        )
        totals.append(tot)

    regressions: list[dict[str, Any]] = []
    if len(iterations) >= 2:
        prev_refs = iterations[-2].get("references", {})
        curr_refs = iterations[-1].get("references", {})

        for ref_id in sorted(curr_refs.keys()):
            curr_info = curr_refs[ref_id]
            if ref_id in prev_refs:
                prev_info = prev_refs[ref_id]
                p_st = prev_info.get("status")
                c_st = curr_info.get("status")

                if p_st == "compared" and c_st == "failed":
                    regressions.append({"id": ref_id, "kind": "failed"})
                elif p_st == "compared" and c_st == "compared":
                    c_pix = curr_info.get("differingPixels", 0)
                    p_pix = prev_info.get("differingPixels", 0)
                    pix_delta = c_pix - p_pix
                    if pix_delta > 0:
                        regressions.append({
                            "id": ref_id,
                            "kind": "worse",
                            "pixelsDelta": pix_delta,
                        })

    stalled = False
    if len(totals) >= stall_window + 1:
        window_totals = totals[-(stall_window + 1):]
        if not all(t == 0 for t in window_totals):
            stalled = all(
                window_totals[i] >= window_totals[i - 1]
                for i in range(1, len(window_totals))
            )

    stop_reason: str | None = None
    if iterations:
        latest_it = iterations[-1]
        latest_refs = latest_it.get("references", {})
        latest_num = latest_it.get("number", len(iterations))
        latest_total = totals[-1]

        # Reason precedence: blocked > no_differences > limit_reached > stalled > null
        any_failed = any(r.get("status") != "compared" for r in latest_refs.values())
        if any_failed:
            stop_reason = "blocked"
        elif latest_refs and all(r.get("status") == "compared" for r in latest_refs.values()) and latest_total == 0:
            stop_reason = "no_differences"
        elif latest_num >= max_iterations:
            stop_reason = "limit_reached"
        elif stalled:
            stop_reason = "stalled"
        else:
            stop_reason = None

    return {
        "totalDifferingPixels": totals,
        "regressions": regressions,
        "stalled": stalled,
        "stallWindow": stall_window,
        "stopReason": stop_reason,
        "stopIsSuccess": False,
    }
