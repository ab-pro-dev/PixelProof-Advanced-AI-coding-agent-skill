"""PixelProof image comparison, manifest validation, project inspection, and final reporting CLI.

Invocations:
    python -m pixelproof_image.cli compare --id ID --reference PATH --actual PATH --out DIR [--overwrite]
    python -m pixelproof_image.cli validate --manifest PATH
    python -m pixelproof_image.cli inspect --project DIR
    python -m pixelproof_image.cli report --summary PATH --out DIR [--overwrite]

Notes:
- Exit codes (0 for success, 1 for failure) are an AGENT PROPOSAL
  pending resolution of open question Q2 (how Phase 1 tools are invoked before the TypeScript CLI exists).
- Statuses, error codes, and report fields are AGENT PROPOSALS (Q5).
- Never prints anything except JSON on stdout.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

from pixelproof_image.analyze import analyze_image, analyze_manifest, format_analysis_markdown
from pixelproof_image.discover import discover_references
from pixelproof_image.final_report import build_report, write_report
from pixelproof_image.hints import make_error
from pixelproof_image.inspect_project import inspect_project
from pixelproof_image.iteration import evaluate_progress, record_iteration
from pixelproof_image.manifest import validate_manifest
from pixelproof_image.regions import parse_grid, validate_region_weights
from pixelproof_image.multidimensional import verify_responsive_consistency
from pixelproof_image.report import run_comparison
from pixelproof_image.slice import slice_image, slice_manifest


def main(argv: list[str] | None = None) -> None:
    """CLI entry point for PixelProof commands."""
    parser = argparse.ArgumentParser(
        prog="pixelproof_image.cli",
        description="PixelProof image comparison, manifest validation, project inspection, and final reporting tool.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # 1. Compare subcommand
    compare_parser = subparsers.add_parser(
        "compare",
        help="Compare reference and actual images and output a JSON report.",
    )
    compare_parser.add_argument(
        "--id",
        required=True,
        dest="reference_id",
        help="Reference identifier (allowed: [A-Za-z0-9_-], max 64 chars).",
    )
    compare_parser.add_argument(
        "--reference",
        required=True,
        help="Path to reference image.",
    )
    compare_parser.add_argument(
        "--actual",
        required=True,
        help="Path to actual image.",
    )
    compare_parser.add_argument(
        "--out",
        required=True,
        dest="output_dir",
        help="Directory to store comparison artifacts.",
    )
    compare_parser.add_argument(
        "--overwrite",
        action="store_true",
        default=False,
        help="Overwrite existing comparison artifacts.",
    )
    compare_parser.add_argument(
        "--regions",
        action="store_true",
        default=False,
        help="Include region-based measurements in comparison report.",
    )
    compare_parser.add_argument(
        "--grid",
        default=None,
        help="Grid dimensions RxC for regions (default: 4x4).",
    )
    compare_parser.add_argument(
        "--weights",
        default=None,
        help="Path to JSON file containing regionWeights object.",
    )
    compare_parser.add_argument(
        "--tolerance",
        type=int,
        default=0,
        help="Max RGB channel tolerance per pixel (0-255, default: 0).",
    )
    compare_parser.add_argument(
        "--ssim",
        action="store_true",
        default=False,
        help="Include pure-NumPy Structural Similarity Index (SSIM) in metrics.",
    )
    compare_parser.add_argument(
        "--background",
        default="auto",
        help="Compositing background for transparent images: auto (default), white, black, or #RRGGBB.",
    )
    compare_parser.add_argument(
        "--dimension-mode",
        choices=["auto", "strict", "overlap"],
        default="auto",
        help="Dimension handling mode: auto (overlap minor height drift), strict, or overlap.",
    )
    compare_parser.add_argument(
        "--no-multidimensional",
        action="store_true",
        default=False,
        help="Disable multidimensional visual diagnostics in compare output.",
    )

    # 2. Validate subcommand
    validate_parser = subparsers.add_parser(
        "validate",
        help="Validate a reference manifest file and output a JSON report.",
    )
    validate_parser.add_argument(
        "--manifest",
        required=True,
        help="Path to reference manifest JSON file.",
    )

    # 3. Inspect subcommand
    inspect_parser = subparsers.add_parser(
        "inspect",
        help="Inspect a target frontend project and output a JSON report.",
    )
    inspect_parser.add_argument(
        "--project",
        required=True,
        dest="project_dir",
        help="Path to project directory to inspect.",
    )

    # 4. Report subcommand
    report_parser = subparsers.add_parser(
        "report",
        help="Build and write final report files (JSON and Markdown) under output directory.",
    )
    report_parser.add_argument(
        "--summary",
        required=True,
        dest="summary_path",
        help="Path to run summary JSON file.",
    )
    report_parser.add_argument(
        "--out",
        required=True,
        dest="output_dir",
        help="Base directory under which reports/ will be created.",
    )
    report_parser.add_argument(
        "--overwrite",
        action="store_true",
        default=False,
        help="Overwrite existing report files.",
    )

    # 5. Iterate subcommand
    iterate_parser = subparsers.add_parser(
        "iterate",
        help="Record one refinement iteration and report deltas vs the previous iteration.",
    )
    iterate_parser.add_argument("--max-iterations", type=int, default=5)
    iterate_parser.add_argument(
        "--manifest",
        required=True,
        help="Path to reference manifest JSON file.",
    )
    iterate_parser.add_argument(
        "--actual-dir",
        required=True,
        help="Directory containing actual screenshots (<id>.png).",
    )
    iterate_parser.add_argument(
        "--out",
        required=True,
        dest="output_dir",
        help="Base output directory for comparison artifacts and state/.",
    )
    iterate_parser.add_argument(
        "--overwrite",
        action="store_true",
        default=False,
        help="Accepted for compatibility; comparison artifacts are always regenerated.",
    )
    iterate_parser.add_argument(
        "--regions",
        action="store_true",
        default=False,
        help="Include top failing region coordinates and artifact paths in iteration output.",
    )
    iterate_parser.add_argument(
        "--tolerance",
        type=int,
        default=0,
        help="Max RGB channel tolerance per pixel (0-255, default: 0).",
    )
    iterate_parser.add_argument(
        "--ssim",
        action="store_true",
        default=False,
        help="Include SSIM in per-reference iteration metrics.",
    )
    iterate_parser.add_argument(
        "--background",
        default="auto",
        help="Compositing background for transparent images: auto (default), white, black, or #RRGGBB.",
    )
    iterate_parser.add_argument(
        "--dimension-mode",
        choices=["auto", "strict", "overlap"],
        default="auto",
        help="Dimension handling mode: auto (overlap minor height drift), strict, or overlap.",
    )

    # 6. Progress subcommand
    progress_parser = subparsers.add_parser(
        "progress",
        help="Evaluate iteration progress, regressions, stall condition, and stop reasons.",
    )
    progress_parser.add_argument(
        "--state",
        required=True,
        help="Path to iterations.json state file.",
    )
    progress_parser.add_argument(
        "--stall-window",
        default="2",
        dest="stall_window",
        help="Number of consecutive iterations required to detect a stall (default: 2).",
    )

    # 7. Discover subcommand
    discover_parser = subparsers.add_parser(
        "discover",
        help="Scan a references directory for screenshot images and generate references.json.",
    )
    discover_parser.add_argument(
        "--references-dir",
        required=True,
        dest="references_dir",
        help="Directory containing reference screenshots.",
    )
    discover_parser.add_argument(
        "--out",
        required=True,
        dest="out_manifest",
        help="Output path for generated references.json manifest.",
    )
    discover_parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:3000",
        dest="base_url",
        help="Project base URL (default: http://127.0.0.1:3000).",
    )
    discover_parser.add_argument(
        "--overwrite",
        action="store_true",
        default=False,
        help="Overwrite existing references.json.",
    )
    discover_parser.add_argument(
        "--dry-run",
        action="store_true",
        default=False,
        dest="dry_run",
        help="Return discovered manifest JSON without writing files.",
    )
    discover_parser.add_argument(
        "--classifications",
        default=None,
        dest="classifications_path",
        help="Optional JSON file mapping filenames or relative paths to semantic {id, route, confidence, uncertain} overrides.",
    )

    # 8. Analyze subcommand
    analyze_parser = subparsers.add_parser(
        "analyze",
        help="Extract dominant color palette, theme polarity, and horizontal section bands from references.",
    )
    analyze_group = analyze_parser.add_mutually_exclusive_group(required=True)
    analyze_group.add_argument(
        "--image",
        help="Path to a single reference screenshot.",
    )
    analyze_group.add_argument(
        "--manifest",
        help="Path to references.json manifest.",
    )
    analyze_parser.add_argument(
        "--markdown",
        action="store_true",
        default=False,
        help="Include ready-to-paste Markdown design-spec summary in output.",
    )

    # 9. Slice subcommand
    slice_parser = subparsers.add_parser(
        "slice",
        help="Slice tall reference screenshots into overlapping readable PNG strips for AI vision.",
    )
    slice_group = slice_parser.add_mutually_exclusive_group(required=True)
    slice_group.add_argument("--image", help="Path to a single reference screenshot.")
    slice_group.add_argument("--manifest", help="Path to references.json manifest.")
    slice_parser.add_argument(
        "--out",
        required=True,
        dest="output_dir",
        help="Output directory for cropped slice PNGs.",
    )
    slice_parser.add_argument("--slice-height", type=int, default=1000, dest="slice_height")
    slice_parser.add_argument("--overlap", type=int, default=120)
    slice_parser.add_argument("--overwrite", action="store_true", default=False)

    args = parser.parse_args(argv)

    if args.command == "compare":
        if args.weights and not args.regions:
            fail_report = {
                "referenceId": args.reference_id,
                "status": "failed",
                "error": make_error(
                    "weights_require_regions",
                    "--weights requires --regions to be enabled.",
                ),
            }
            sys.stdout.write(json.dumps(fail_report, indent=2) + "\n")
            sys.exit(1)

        region_weights_data = None
        if args.weights:
            weights_path = Path(args.weights)
            if not weights_path.is_file():
                fail_report = {
                    "referenceId": args.reference_id,
                    "status": "failed",
                    "error": make_error(
                        "invalid_weights_file",
                        f"Weights file does not exist or is not a file: {args.weights}",
                    ),
                }
                sys.stdout.write(json.dumps(fail_report, indent=2) + "\n")
                sys.exit(1)
            try:
                with open(weights_path, "r", encoding="utf-8") as f:
                    region_weights_data = json.load(f)
            except Exception as err:
                fail_report = {
                    "referenceId": args.reference_id,
                    "status": "failed",
                    "error": make_error(
                        "invalid_weights_file",
                        f"Failed to parse weights JSON: {err}",
                    ),
                }
                sys.stdout.write(json.dumps(fail_report, indent=2) + "\n")
                sys.exit(1)

            rw_errors = validate_region_weights(region_weights_data)
            if rw_errors:
                fail_report = {
                    "referenceId": args.reference_id,
                    "status": "failed",
                    "error": make_error(
                        "invalid_weights_file",
                        rw_errors[0]["message"],
                    ),
                }
                sys.stdout.write(json.dumps(fail_report, indent=2) + "\n")
                sys.exit(1)

        grid_arg = args.grid if args.grid is not None else "4x4"
        if args.regions or args.grid is not None:
            try:
                parse_grid(grid_arg)
            except ValueError as err:
                fail_report = {
                    "referenceId": args.reference_id,
                    "status": "failed",
                    "error": make_error(
                        "invalid_grid",
                        str(err),
                    ),
                }
                sys.stdout.write(json.dumps(fail_report, indent=2) + "\n")
                sys.exit(1)

        report = run_comparison(
            reference_id=args.reference_id,
            reference_path=args.reference,
            actual_path=args.actual,
            output_dir=args.output_dir,
            overwrite=args.overwrite,
            regions=args.regions,
            grid=grid_arg,
            region_weights=region_weights_data,
            tolerance=args.tolerance,
            ssim=args.ssim,
            background=args.background,
            dimension_mode=args.dimension_mode,
            multidimensional=not args.no_multidimensional,
        )
        sys.stdout.write(json.dumps(report, indent=2) + "\n")
        sys.exit(0 if report.get("status") == "compared" else 1)
    elif args.command == "validate":
        report = validate_manifest(args.manifest)
        sys.stdout.write(json.dumps(report, indent=2) + "\n")
        sys.exit(0 if report.get("status") == "valid" else 1)
    elif args.command == "inspect":
        report = inspect_project(args.project_dir)
        sys.stdout.write(json.dumps(report, indent=2) + "\n")
        sys.exit(0 if report.get("status") == "inspected" else 1)
    elif args.command == "report":
        summary_file = Path(args.summary_path)
        if not summary_file.exists() or not summary_file.is_file():
            err_res = {
                "status": "failed",
                "error": make_error(
                    "summary_missing",
                    f"Summary file not found: {args.summary_path}",
                ),
            }
            sys.stdout.write(json.dumps(err_res, indent=2) + "\n")
            sys.exit(1)

        try:
            with open(summary_file, "r", encoding="utf-8") as f:
                summary_data = json.load(f)
        except Exception as e:
            err_res = {
                "status": "failed",
                "error": make_error(
                    "summary_unparseable",
                    f"Cannot parse summary JSON: {e}",
                ),
            }
            sys.stdout.write(json.dumps(err_res, indent=2) + "\n")
            sys.exit(1)

        try:
            report_data = build_report(summary_data)
            write_res = write_report(report_data, args.output_dir, overwrite=args.overwrite)
            sys.stdout.write(json.dumps(write_res, indent=2) + "\n")
            sys.exit(0)
        except FileExistsError as e:
            err_res = {
                "status": "failed",
                "error": make_error(
                    "output_exists",
                    str(e).replace("overwrite=True", "--overwrite"),
                ),
            }
            sys.stdout.write(json.dumps(err_res, indent=2) + "\n")
            sys.exit(1)
        except Exception as e:
            err_res = {
                "status": "failed",
                "error": make_error(
                    "report_failed",
                    str(e),
                ),
            }
            sys.stdout.write(json.dumps(err_res, indent=2) + "\n")
            sys.exit(1)

    if args.command == "iterate":
        manifest_res = validate_manifest(args.manifest)
        if manifest_res.get("status") != "valid":
            fail_report = {
                "status": "failed",
                "error": make_error(
                    "manifest_invalid",
                    "Manifest validation failed",
                    errors=manifest_res.get("errors", []),
                ),
            }
            sys.stdout.write(json.dumps(fail_report, indent=2) + "\n")
            sys.exit(1)

        references = manifest_res.get("references", [])
        actual_dir = Path(args.actual_dir)
        out_dir = Path(args.output_dir)

        run_results = []
        for ref in references:
            ref_id = ref["id"]
            ref_path = ref["image"]
            actual_path = actual_dir / f"{ref_id}.png"
            res = run_comparison(
                reference_id=ref_id,
                reference_path=ref_path,
                actual_path=actual_path,
                output_dir=out_dir,
                overwrite=True,
                regions=bool(args.regions),
                tolerance=args.tolerance,
                ssim=args.ssim,
                background=args.background,
                dimension_mode=args.dimension_mode,
            )
            if "pageId" in ref:
                res["pageId"] = ref["pageId"]
            if "viewportState" in ref:
                res["viewportState"] = ref["viewportState"]
            run_results.append(res)

        state_dir = out_dir / "state"
        record_res = record_iteration(
            state_dir=state_dir,
            run_results=run_results,
            max_iterations=args.max_iterations,
            overwrite=args.overwrite,
            out_dir=out_dir,
        )

        if record_res.get("status") != "recorded":
            sys.stdout.write(json.dumps(record_res, indent=2) + "\n")
            sys.exit(1)

        compact_refs = []
        failed_count = 0
        for r in run_results:
            st = r.get("status")
            if st == "compared":
                entry: dict[str, Any] = {
                    "id": r["referenceId"],
                    "status": "compared",
                    "mae": r["metrics"]["mae"],
                    "differingPixels": r["differingPixels"],
                }
                if args.ssim and "ssim" in r["metrics"]:
                    entry["ssim"] = r["metrics"]["ssim"]
                if "compositing" in r:
                    entry["compositing"] = r["compositing"]
                if "dimensionComparison" in r:
                    entry["dimensionComparison"] = r["dimensionComparison"]
                if isinstance(r.get("multidimensional"), dict):
                    md = r["multidimensional"]
                    entry["multidimensional"] = {
                        "assessment": md.get("assessment"),
                        "meaningfulDefectCount": md.get("meaningfulDefectCount"),
                        "harmlessDiffCount": md.get("harmlessDiffCount"),
                        "defects": md.get("defects", []),
                    }
                if args.regions:
                    entry["artifacts"] = r.get("artifacts", {})
                    regions_doc = r.get("regions", {})
                    items_by_idx = {
                        item["index"]: item for item in regions_doc.get("items", [])
                    }
                    top_regions = []
                    for rank_item in regions_doc.get("ranking", [])[:3]:
                        reg = items_by_idx.get(rank_item["index"])
                        if reg:
                            top_regions.append({
                                "rank": rank_item["rank"],
                                "row": reg["row"],
                                "col": reg["col"],
                                "bounds": {
                                    "x": reg["x"],
                                    "y": reg["y"],
                                    "width": reg["width"],
                                    "height": reg["height"],
                                },
                                "differingPixels": reg["differingPixels"],
                                "diffRatio": reg["diffRatio"],
                                "score": rank_item["score"],
                            })
                    entry["topRegions"] = top_regions
                compact_refs.append(entry)
            else:
                failed_count += 1
                err = r.get("error", {})
                code = err.get("code") if isinstance(err, dict) else str(err)
                compact_refs.append({
                    "id": r["referenceId"],
                    "status": "failed",
                    "errorCode": code or "unknown_error",
                })

        cli_doc: dict[str, Any] = {
            "status": "recorded",
            "iteration": record_res["iteration"],
            "iterationsRemaining": record_res["iterationsRemaining"],
            "overLimit": record_res.get("overLimit", False),
            "deltas": record_res["deltas"],
            "bestComparison": record_res.get("bestComparison"),
            "recommendations": record_res.get("recommendations", []),
            "responsiveConsistency": verify_responsive_consistency(run_results),
            "progress": record_res["progress"],
            "references": compact_refs,
        }
        if "maxIterationsIgnored" in record_res:
            cli_doc["maxIterationsIgnored"] = record_res["maxIterationsIgnored"]
        if failed_count > 0:
            cli_doc["failedReferences"] = failed_count

        sys.stdout.write(json.dumps(cli_doc, indent=2) + "\n")
        sys.exit(0 if failed_count == 0 else 1)

    if args.command == "progress":
        try:
            stall_win = int(args.stall_window)
            if stall_win < 1:
                raise ValueError()
        except Exception:
            err_doc = {
                "status": "failed",
                "error": make_error(
                    "invalid_stall_window",
                    f"Invalid stall window: {args.stall_window!r}. Must be an integer >= 1.",
                ),
            }
            sys.stdout.write(json.dumps(err_doc, indent=2) + "\n")
            sys.exit(1)

        state_path = Path(args.state)
        if not state_path.is_file():
            err_doc = {
                "status": "failed",
                "error": make_error(
                    "state_missing",
                    f"State file not found: {args.state}",
                ),
            }
            sys.stdout.write(json.dumps(err_doc, indent=2) + "\n")
            sys.exit(1)

        try:
            with open(state_path, "r", encoding="utf-8") as f:
                state_data = json.load(f)
        except Exception as err:
            err_doc = {
                "status": "failed",
                "error": make_error(
                    "state_corrupt",
                    f"State file {args.state} is corrupt or unparseable: {err}",
                ),
            }
            sys.stdout.write(json.dumps(err_doc, indent=2) + "\n")
            sys.exit(1)

        if (
            not isinstance(state_data, dict)
            or state_data.get("version") != 1
            or not isinstance(state_data.get("iterations"), list)
        ):
            err_doc = {
                "status": "failed",
                "error": make_error(
                    "state_corrupt",
                    f"State file {args.state} has invalid structure or unsupported version",
                ),
            }
            sys.stdout.write(json.dumps(err_doc, indent=2) + "\n")
            sys.exit(1)

        eval_res = evaluate_progress(state_data, stall_window=stall_win)
        sys.stdout.write(json.dumps(eval_res, indent=2) + "\n")
        sys.exit(0)

    if args.command == "discover":
        classifications_map = None
        if args.classifications_path:
            try:
                classifications_map = json.loads(Path(args.classifications_path).read_text(encoding="utf-8"))
                if not isinstance(classifications_map, dict):
                    classifications_map = None
            except Exception as exc:
                sys.stdout.write(
                    json.dumps(
                        {
                            "status": "failed",
                            "error": make_error(
                                "manifest_invalid",
                                f"Failed to read classifications JSON '{args.classifications_path}': {exc}",
                            ),
                        },
                        indent=2,
                    )
                    + "\n"
                )
                sys.exit(1)
        res = discover_references(
            references_dir=args.references_dir,
            manifest_path=args.out_manifest,
            base_url=args.base_url,
            overwrite=args.overwrite,
            dry_run=args.dry_run,
            classifications=classifications_map,
        )
        sys.stdout.write(json.dumps(res, indent=2) + "\n")
        sys.exit(0 if res.get("status") == "discovered" else 1)

    if args.command == "analyze":
        res = analyze_manifest(args.manifest) if args.manifest else analyze_image(args.image)
        if res.get("status") == "analyzed" and args.markdown:
            res["markdown"] = format_analysis_markdown(res)
        sys.stdout.write(json.dumps(res, indent=2) + "\n")
        sys.exit(0 if res.get("status") == "analyzed" else 1)

    if args.command == "slice":
        if args.manifest:
            res = slice_manifest(
                args.manifest,
                args.output_dir,
                slice_height=args.slice_height,
                overlap=args.overlap,
                overwrite=args.overwrite,
            )
        else:
            res = slice_image(
                args.image,
                args.output_dir,
                slice_height=args.slice_height,
                overlap=args.overlap,
                overwrite=args.overwrite,
            )
        sys.stdout.write(json.dumps(res, indent=2) + "\n")
        sys.exit(0 if res.get("status") == "sliced" else 1)


if __name__ == "__main__":
    main()
