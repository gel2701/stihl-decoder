#!/usr/bin/env python3
"""
UX-3C — Visual validation metadata for the UX-3B prepared archive drawings.

Reads the local-only candidates register (data/archive_diagram_candidates.json)
and measures the 137 prepared PNG assets (38 exploded views, 99 technical
detail drawings). It stores only metadata in a committed JSON file; artwork
stays local under output/ux3b/prepared/ and never enters the repository.

The 99 technical detail drawings were visually reviewed on contact sheets.
Only focused technical drawings with readable resolution, proven part callouts
and no narrative/table page character are integrated into the local archive
preview gallery. Excluded drawings remain available locally and are reported
with an explicit reason, not silently dropped.
"""
from __future__ import annotations

import datetime as dt
import io
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATES_PATH = ROOT / "data" / "archive_diagram_candidates.json"
OUT_PATH = ROOT / "data" / "ux3c_archive_visual_validation.json"

TECHNICAL_REVIEW_REASONS = {
    "NARRATIVE_INSTRUCTION_PAGE": "Full instruction/repair narrative page; not a focused detail drawing for part identification.",
    "PARTS_TABLE_OR_LIST": "Parts table or parts list text page; carries no part-callout drawing.",
    "MAINTENANCE_SETTING_DIAGRAM": "Maintenance/depth-gauge setting diagram without catalog position callouts; does not identify a part.",
    "INSTRUCTION_MANUAL_TEXT_FRAGMENT": "Instruction-manual text/table fragment, not a technical detail drawing with part callouts.",
    "LOW_RESOLUTION_OR_TEXT_FRAGMENT": "Low-resolution text strip or unreadable fragment; unsuitable for identification.",
    "PHOTOGRAPH_NOT_DIAGRAM": "Photograph of a machine, not a technical detail drawing.",
    "INSTRUCTION_STEP_DIAGRAM": "Instruction/repair step illustration (numbered sequence or special tool), not a parts-identification drawing with catalog position callouts."
}

# Outcome of visual review of the 99 prepared technical detail drawings.
# Keys are 1-based indices in the technical subset of the UX-3B register.
TECHNICAL_VISUAL_REVIEW = {
    1: "NARRATIVE_INSTRUCTION_PAGE", 2: "NARRATIVE_INSTRUCTION_PAGE",
    3: "NARRATIVE_INSTRUCTION_PAGE", 4: "NARRATIVE_INSTRUCTION_PAGE",
    5: "MAINTENANCE_SETTING_DIAGRAM", 6: "INSTRUCTION_STEP_DIAGRAM",
    7: "NARRATIVE_INSTRUCTION_PAGE",
    8: "PARTS_TABLE_OR_LIST", 9: "PARTS_TABLE_OR_LIST", 10: "PARTS_TABLE_OR_LIST",
    11: "INSTRUCTION_STEP_DIAGRAM", 12: "INSTRUCTION_STEP_DIAGRAM",
    13: "PARTS_TABLE_OR_LIST",
    14: "INSTRUCTION_STEP_DIAGRAM", 15: "MAINTENANCE_SETTING_DIAGRAM", 16: "INSTRUCTION_STEP_DIAGRAM", 17: "INSTRUCTION_STEP_DIAGRAM",
    18: "INSTRUCTION_STEP_DIAGRAM", 19: "INSTRUCTION_STEP_DIAGRAM", 20: "INSTRUCTION_STEP_DIAGRAM",
    21: "PARTS_TABLE_OR_LIST",
    22: "MAINTENANCE_SETTING_DIAGRAM", 23: "INSTRUCTION_STEP_DIAGRAM", 24: "INSTRUCTION_STEP_DIAGRAM",
    25: "PARTS_TABLE_OR_LIST", 26: "NARRATIVE_INSTRUCTION_PAGE", 27: "PARTS_TABLE_OR_LIST",
    28: "PARTS_TABLE_OR_LIST", 29: "PARTS_TABLE_OR_LIST", 30: "PARTS_TABLE_OR_LIST", 31: "PARTS_TABLE_OR_LIST",
    32: "INSTRUCTION_STEP_DIAGRAM", 33: "INSTRUCTION_STEP_DIAGRAM",
    34: "PARTS_TABLE_OR_LIST", 35: "PARTS_TABLE_OR_LIST", 36: "PARTS_TABLE_OR_LIST", 37: "PARTS_TABLE_OR_LIST",
    38: "MAINTENANCE_SETTING_DIAGRAM", 39: "MAINTENANCE_SETTING_DIAGRAM",
    40: "PARTS_TABLE_OR_LIST", 41: "PARTS_TABLE_OR_LIST", 42: "NARRATIVE_INSTRUCTION_PAGE", 43: "PARTS_TABLE_OR_LIST",
    44: "INSTRUCTION_STEP_DIAGRAM", 45: "MAINTENANCE_SETTING_DIAGRAM", 46: "INSTRUCTION_STEP_DIAGRAM", 47: "INSTRUCTION_STEP_DIAGRAM", 48: "INSTRUCTION_STEP_DIAGRAM", 49: "INSTRUCTION_STEP_DIAGRAM",
    50: "INSTRUCTION_STEP_DIAGRAM", 51: "INSTRUCTION_STEP_DIAGRAM", 52: "INSTRUCTION_STEP_DIAGRAM", 53: "INSTRUCTION_STEP_DIAGRAM",
    54: "PARTS_TABLE_OR_LIST", 55: "PARTS_TABLE_OR_LIST",
    56: "INSTRUCTION_STEP_DIAGRAM", 57: "INSTRUCTION_STEP_DIAGRAM",
    58: "PARTS_TABLE_OR_LIST", 59: "PARTS_TABLE_OR_LIST", 60: "INSTRUCTION_STEP_DIAGRAM",
    61: "PARTS_TABLE_OR_LIST", 62: "PARTS_TABLE_OR_LIST", 63: "PARTS_TABLE_OR_LIST", 64: "PARTS_TABLE_OR_LIST",
    65: "MAINTENANCE_SETTING_DIAGRAM", 66: "MAINTENANCE_SETTING_DIAGRAM",
    67: "INSTRUCTION_MANUAL_TEXT_FRAGMENT", 68: "INSTRUCTION_MANUAL_TEXT_FRAGMENT",
    69: "INSTRUCTION_MANUAL_TEXT_FRAGMENT", 70: "INSTRUCTION_MANUAL_TEXT_FRAGMENT",
    71: "PARTS_TABLE_OR_LIST", 72: "PARTS_TABLE_OR_LIST", 73: "PARTS_TABLE_OR_LIST",
    74: "INSTRUCTION_MANUAL_TEXT_FRAGMENT", 75: "PARTS_TABLE_OR_LIST", 76: "PARTS_TABLE_OR_LIST",
    77: "LOW_RESOLUTION_OR_TEXT_FRAGMENT", 78: "INSTRUCTION_MANUAL_TEXT_FRAGMENT",
    79: "PARTS_TABLE_OR_LIST", 80: "PARTS_TABLE_OR_LIST", 81: "PARTS_TABLE_OR_LIST",
    82: "MAINTENANCE_SETTING_DIAGRAM", 83: "MAINTENANCE_SETTING_DIAGRAM",
    84: "MAINTENANCE_SETTING_DIAGRAM", 85: "MAINTENANCE_SETTING_DIAGRAM",
    86: "MAINTENANCE_SETTING_DIAGRAM", 87: "MAINTENANCE_SETTING_DIAGRAM",
    88: "MAINTENANCE_SETTING_DIAGRAM", 89: "MAINTENANCE_SETTING_DIAGRAM",
    90: "MAINTENANCE_SETTING_DIAGRAM", 91: "MAINTENANCE_SETTING_DIAGRAM",
    92: "MAINTENANCE_SETTING_DIAGRAM", 93: "MAINTENANCE_SETTING_DIAGRAM",
    94: "MAINTENANCE_SETTING_DIAGRAM", 95: "MAINTENANCE_SETTING_DIAGRAM",
    96: "MAINTENANCE_SETTING_DIAGRAM", 97: "MAINTENANCE_SETTING_DIAGRAM",
    98: "PHOTOGRAPH_NOT_DIAGRAM", 99: "INSTRUCTION_STEP_DIAGRAM",
}


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def import_pil():
    local = os.path.expandvars(r"%TEMP%\ux3b-py")
    if os.path.isdir(local) and local not in sys.path:
        sys.path.insert(0, local)
    from PIL import Image, ImageFilter, ImageStat  # type: ignore
    return Image, ImageFilter, ImageStat


Image, ImageFilter, ImageStat = import_pil()


def measure_image(path: Path):
    im = Image.open(path).convert("L")
    width, height = im.size
    thumb = im.copy()
    thumb.thumbnail((600, 600))
    stats = ImageStat.Stat(thumb)
    edges = thumb.filter(ImageFilter.FIND_EDGES)
    edge_stats = ImageStat.Stat(edges)
    pixels = list(thumb.getdata())
    total = max(1, len(pixels))
    dark_ratio = sum(1 for v in pixels if v < 200) / total
    non_white_ratio = sum(1 for v in pixels if v < 245) / total
    return {
        "width": width,
        "height": height,
        "min_side_px": min(width, height),
        "aspect_ratio": round(width / max(1, height), 3),
        "bytes": path.stat().st_size,
        "luminance_mean": round(stats.mean[0], 1),
        "luminance_stddev": round(stats.stddev[0], 1),
        "edge_stddev": round(edge_stats.stddev[0], 1),
        "dark_pixel_ratio": round(dark_ratio, 4),
        "non_white_ratio": round(non_white_ratio, 4)
    }


def readable(m: dict, technical: bool) -> bool:
    if technical:
        return (m["width"] >= 340 and m["height"] >= 270 and m["min_side_px"] >= 200
                and m["aspect_ratio"] <= 4.0 and m["aspect_ratio"] >= 0.45
                and m["bytes"] >= 18000 and m["edge_stddev"] >= 20 and m["dark_pixel_ratio"] >= 0.02)
    return (m["width"] >= 600 and m["height"] >= 600 and m["bytes"] >= 30000
            and m["edge_stddev"] >= 15 and m["dark_pixel_ratio"] >= 0.02)


def main():
    candidates = json.loads(CANDIDATES_PATH.read_text(encoding="utf-8"))
    drawings = candidates.get("drawings", [])
    exploded = [d for d in drawings if d["classification"] == "EXPLODED_VIEW"]
    technical = [d for d in drawings if d["classification"] == "TECHNICAL_DETAIL_DRAWING"]
    if len(exploded) != 38 or len(technical) != 99:
        raise SystemExit(f"Expected 38 exploded and 99 technical drawings, got {len(exploded)} and {len(technical)}")
    if len(TECHNICAL_VISUAL_REVIEW) != len(technical):
        raise SystemExit("Technical visual review map does not cover all 99 technical drawings")

    integrated_ids = set()
    tech_by_id = {}
    rows = []
    for idx, drawing in enumerate(technical, start=1):
        asset = ROOT / drawing["extraction"]["asset_file"]
        metrics = measure_image(asset)
        review = TECHNICAL_VISUAL_REVIEW[idx]
        quality_ok = readable(metrics, technical=True)
        integrated = review == "INTEGRATED" and quality_ok
        if review == "INTEGRATED" and not quality_ok:
            raise SystemExit(f"Integrated technical drawing {drawing['drawing_id']} failed quality gate: {metrics}")
        if integrated:
            integrated_ids.add(drawing["drawing_id"])
        tech_by_id[drawing["drawing_id"]] = integrated
        rows.append({
            "drawing_id": drawing["drawing_id"],
            "classification": drawing["classification"],
            "models": [m["model_name"] for m in drawing["models"]],
            "machine_group": drawing.get("machine_group"),
            "source_document_file_name": drawing["source_document"]["file_name"],
            "source_page": drawing["source_document"]["page"],
            "proven_part_count": drawing.get("proven_part_count", 0),
            "hotspot_count": drawing.get("hotspot_count", 0),
            "visual_metrics": metrics,
            "readable_resolution": quality_ok,
            "integrated": integrated,
            "review_outcome": "INTEGRATED" if integrated else review,
            "review_reason": (
                "Focused, readable technical detail drawing with proven catalog part bindings; integrated in local preview."
                if integrated else TECHNICAL_REVIEW_REASONS[review]
            )
        })

    exploded_rows = []
    for drawing in exploded:
        asset = ROOT / drawing["extraction"]["asset_file"]
        metrics = measure_image(asset)
        quality_ok = readable(metrics, technical=False)
        if not quality_ok:
            raise SystemExit(f"Exploded view {drawing['drawing_id']} failed readability gate: {metrics}")
        hotspot_count = drawing.get("hotspot_count", 0)
        position_bindings = [b for b in drawing["proven_part_bindings"]
                             if b.get("catalog_position") and str(b.get("catalog_position")).strip() != "-1"]
        exploded_rows.append({
            "drawing_id": drawing["drawing_id"],
            "classification": drawing["classification"],
            "models": [m["model_name"] for m in drawing["models"]],
            "machine_group_nl": drawing.get("machine_group_nl"),
            "illustration_letter": drawing.get("illustration_letter"),
            "source_document_file_name": drawing["source_document"]["file_name"],
            "source_page": drawing["source_document"]["page"],
            "extraction_kind": drawing["extraction"]["extraction_kind"],
            "proven_part_count": drawing.get("part_binding_count", 0),
            "unique_bound_part_numbers": drawing.get("unique_bound_part_numbers", 0),
            "bindings_with_catalog_position": len(position_bindings),
            "hotspot_count": hotspot_count,
            "hotspot_coordinate_basis": drawing.get("hotspot_coordinate_basis", []),
            "visual_metrics": metrics,
            "readable_resolution": quality_ok,
            "integrated": True,
            "review_outcome": "INTEGRATED_WITH_HOTSPOTS" if hotspot_count > 0 else "INTEGRATED_WITHOUT_CONFIRMED_CALLOUT_HOTSPOTS",
            "review_reason": (
                "Readable exploded parts list drawing; integrated in secure local preview with proven hotspots."
                if hotspot_count > 0 else
                "Readable exploded parts list drawing; integrated in secure local preview; no confirmed callout coordinates, verified part list fallback."
            )
        })

    all_rows_by_id = {r["drawing_id"]: r for r in exploded_rows + rows}
    drawings_out = [all_rows_by_id[d["drawing_id"]] for d in drawings]

    model_map = {}
    for d in drawings:
        for model in d["models"]:
            entry = model_map.setdefault(model["model_id"], {
                "model_id": model["model_id"],
                "model_slug": model["model_slug"],
                "model_name": model["model_name"],
                "prepared_drawings": 0,
                "exploded_views_available": 0,
                "technical_detail_drawings_available": 0,
                "integrated_exploded_views": 0,
                "integrated_technical_drawings": 0,
                "hotspots_available": 0,
                "exploded_drawing_ids": [],
                "integrated_technical_drawing_ids": []
            })
            entry["prepared_drawings"] += 1
            if d["classification"] == "EXPLODED_VIEW":
                entry["exploded_views_available"] += 1
                entry["integrated_exploded_views"] += 1
                entry["hotspots_available"] += d.get("hotspot_count", 0)
                entry["exploded_drawing_ids"].append(d["drawing_id"])
            else:
                entry["technical_detail_drawings_available"] += 1
                if d["drawing_id"] in integrated_ids:
                    entry["integrated_technical_drawings"] += 1
                    entry["integrated_technical_drawing_ids"].append(d["drawing_id"])

    coverage_ids = [m["model_id"] for m in candidates.get("model_coverage", [])]
    models_out = []
    for model_id in coverage_ids:
        entry = model_map.get(model_id)
        if entry:
            entry["has_available_images"] = entry["prepared_drawings"] > 0
            entry["has_integrated_images"] = (entry["integrated_exploded_views"] + entry["integrated_technical_drawings"]) > 0
            models_out.append(entry)
    models_out.sort(key=lambda x: x["model_name"])

    outcomes = {}
    for row in rows:
        outcomes[row["review_outcome"]] = outcomes.get(row["review_outcome"], 0) + 1

    output = {
        "schema_version": "ux3c-archive-visual-validation-v1",
        "generated_at": now_iso(),
        "status": "LOCAL_VISUAL_VALIDATION_ONLY",
        "policy": {
            "public_artwork_published": 0,
            "local_preview_only": True,
            "no_invented_hotspots": True,
            "no_generic_pictograms": True,
            "source_artwork_committed": False
        },
        "criteria": {
            "exploded_readable": "width >= 600, height >= 600, bytes >= 30000, edge_stddev >= 15, dark_pixel_ratio >= 0.02",
            "technical_readable": "width >= 340, height >= 270, min side >= 200, aspect 0.45-4.0, bytes >= 18000, edge_stddev >= 20, dark_pixel_ratio >= 0.02",
            "technical_integration": "Only readable part-identification drawings with usable catalog position callouts are integrated. Parts tables, instruction/repair step illustrations, maintenance-setting diagrams, narrative pages, text fragments and photographs are excluded. Visual review found 0 qualifying technical drawings."
        },
        "summary": {
            "drawings_reviewed": len(drawings_out),
            "exploded_views_reviewed": len(exploded_rows),
            "exploded_views_integrated": len(exploded_rows),
            "exploded_views_readable": sum(1 for r in exploded_rows if r["readable_resolution"]),
            "exploded_views_with_hotspots": sum(1 for r in exploded_rows if r["hotspot_count"] > 0),
            "exploded_views_without_confirmed_hotspots": sum(1 for r in exploded_rows if r["hotspot_count"] == 0),
            "technical_drawings_reviewed": len(rows),
            "technical_drawings_integrated": len(integrated_ids),
            "technical_drawings_not_integrated": len(rows) - len(integrated_ids),
            "technical_readable": sum(1 for r in rows if r["readable_resolution"]),
            "technical_outcomes": outcomes,
            "models_with_prepared_images": sum(1 for m in models_out if m["has_available_images"]),
            "models_with_integrated_images": sum(1 for m in models_out if m["has_integrated_images"]),
            "total_proven_part_bindings": candidates["metrics"]["ipl_part_bindings_total"] +
                sum(d.get("proven_part_count", 0) for d in technical),
            "total_confirmed_hotspots": candidates["metrics"]["hotspots_total"]
        },
        "integrated_technical_drawing_ids": sorted(integrated_ids),
        "models": models_out,
        "drawings": drawings_out
    }
    OUT_PATH.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(output["summary"], ensure_ascii=False, indent=2))
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
