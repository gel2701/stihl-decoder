#!/usr/bin/env python3
"""
UX-3B — Archive-first STIHL diagram recovery.

Processes the local STIHL documentation archives (PDF service manuals,
illustrated parts lists, instruction manuals and knowledge-bank sources) with
PyMuPDF and produces:

  data/archive_diagram_candidates.json       local-only candidates register
  output/ux3b/prepared/archive/...           prepared local artwork (NOT public)
  output/ux3b/archive_recovery_report.json   extraction/linking metrics

Invariants:
  - Extracted artwork stays local. publication_status is PUBLICATION_RESTRICTED
    and permission_status is NOT_REQUESTED unless the existing rights register
    already records PUBLICATION_ALLOWED. This script never marks rights as
    approved and never writes into data/diagram_rights_register.json.
  - No geometry is invented. Hotspot coordinates come from PDF text callouts,
    embedded vector callout positions or OCR-confirmed callout digits.
  - Part bindings require a proven catalog fitment for the exact model.
  - Only local relative asset paths are emitted; no hotlinks.

Requirements: PyMuPDF (`pip install pymupdf`) and, for OCR callouts on raster
IPL pages, Node with tesseract.js + @tesseract.js-data/eng (project deps).
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KB_ROOT = Path(r"C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank")
KB_DB = KB_ROOT / "databases"
KB_ARCHIVES = KB_ROOT / "archives"
WORKSTATION_SERVICE_DIR = Path(r"D:\Downloads\Manuel Service")
WORKSTATION_LIBRARY_DIR = Path(r"D:\Downloads\Stihl library\Stihl library\PDF")
WORKSTATION_STIHL_DIR = Path(r"D:\Downloads\stihl")
KB_DOWNLOAD_DIR = Path(r"C:\Users\GelliusSnippe\.agents\stihl_archive_downloads")

OUT_DIR = ROOT / "output" / "ux3b"
PREPARED_DIR = OUT_DIR / "prepared" / "archive"
REPORT_PATH = OUT_DIR / "archive_recovery_report.json"
CANDIDATES_PATH = ROOT / "data" / "archive_diagram_candidates.json"
RIGHTS_REGISTER_PATH = ROOT / "data" / "diagram_rights_register.json"


def import_fitz():
    try:
        import pymupdf as fitz  # type: ignore
        return fitz
    except Exception:
        local = os.path.expandvars(r"%TEMP%\ux3b-py")
        if os.path.isdir(local) and local not in sys.path:
            sys.path.insert(0, local)
            import pymupdf as fitz  # type: ignore
            return fitz
        raise


fitz = import_fitz()


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def slugify(value: str, fallback="item") -> str:
    s = re.sub(r"[^a-z0-9]+", "-", str(value or "").lower()).strip("-")
    return s or fallback


def clean_text(value: str) -> str:
    return re.sub(r"[\s\xa0]+", " ", str(value or "")).strip()


def norm_pn(value: str) -> str:
    digits = re.sub(r"\D", "", str(value or ""))
    return digits if len(digits) == 11 else ""


def pn_display(pn: str) -> str:
    return f"{pn[:4]} {pn[4:7]} {pn[7:]}" if len(pn) == 11 else pn


PART_RE = re.compile(r"(?<!\d)(\d{4})\s?(\d{3})\s?(\d{4})(?!\d)")
PN_INLINE_RE = re.compile(r"(?<!\d)(\d{4})\s*(\d{3})\s*(\d{4})(?!\d)")


def extract_part_numbers(text: str):
    out = []
    seen = set()
    for m in PN_INLINE_RE.finditer(text or ""):
        pn = m.group(1) + m.group(2) + m.group(3)
        if pn.startswith("0458") or pn.startswith("0000000"):
            continue
        if pn not in seen:
            seen.add(pn)
            out.append(pn)
    return out


GROUP_TRANSLATIONS = {
    "shortblock": ("Shortblock", "Korte motor"),
    "engine housing": ("Engine housing", "Motorbehuizing"),
    "quick tensioner parts": ("Quick tensioner parts", "Snelkettingspanner"),
    "oil pump": ("Oil pump", "Oliepomp"),
    "clutch": ("Clutch", "Koppeling"),
    "chain brake": ("Chain brake", "Kettingsrem"),
    "muffler": ("Muffler", "Uitlaat"),
    "ignition system": ("Ignition system", "Ontsteking"),
    "rewind starter": ("Rewind starter", "Startinrichting"),
    "air filter": ("Air filter", "Luchtfilter"),
    "handle housing": ("Handle housing", "Handgreepbehuizing"),
    "tools, extras": ("Tools, Extras", "Gereedschap, extra's"),
    "crankcase": ("Crankcase", "Carter"),
    "cylinder": ("Cylinder", "Cilinder"),
    "шумоглушитель": ("Muffler", "Uitlaat"),
    "цилиндр": ("Cylinder", "Cilinder"),
    "картер": ("Crankcase", "Carter"),
    "масляный насос": ("Oil pump", "Oliepomp"),
    "mасляный насос": ("Oil pump", "Oliepomp"),
    "муфта": ("Clutch", "Koppeling"),
    "тормоз пильной цепи": ("Chain brake", "Kettingsrem"),
    "система зажигания": ("Ignition system", "Ontsteking"),
    "пусковое устройство": ("Rewind starter", "Startinrichting"),
    "корпус топливного бака": ("Fuel tank housing", "Brandstoftankbehuizing"),
    "антивибрационная система": ("Anti-vibration system", "Trillingdemping"),
    "устройство управления": ("Throttle control", "Gasklepbediening"),
    "дроссельной заслонкой": ("Throttle control", "Gasklepbediening"),
    "кожух": ("Cover", "Kap"),
    "воздушный фильтр": ("Air filter", "Luchtfilter"),
    "карбюратор": ("Carburetor", "Carburateur"),
    "натяжное устройство цепи": ("Chain tensioner", "Kettingspanner"),
    "инструмент": ("Tools", "Gereedschap"),
    "специальные принадлежности": ("Special accessories", "Speciale accessoires"),
    "рама рукоятки": ("Handle frame", "Handgreepframe"),
    "carter": ("Crankcase", "Carter"),
    "carburateur": ("Carburetor", "Carburateur"),
}

DUTCH_BY_EN = {en.lower(): nl for en, nl in GROUP_TRANSLATIONS.values()}


def translate_group(raw_title: str):
    raw = clean_text(raw_title)
    low = raw.lower()
    # carburetor with type codes
    if low.startswith(("carburetor", "карбюратор")) or "carburateur" in low:
        en = re.sub(r"^(карбюратор|carburetor)", "Carburetor", raw, flags=re.I)
        return en, "Carburateur", "carburator"
    parts_en = []
    parts_nl = []
    for chunk in re.split(r"\s+[-–—]\s+|\s*,\s*", raw):
        c = clean_text(chunk)
        cl = c.lower()
        hit = None
        for key, (en, nl) in GROUP_TRANSLATIONS.items():
            if key in cl or cl in key:
                hit = (en, nl)
                break
        if hit:
            parts_en.append(hit[0])
            parts_nl.append(hit[1])
        elif c and not re.fullmatch(r"\d+", c):
            # keep original readable fragment if no dictionary hit
            parts_en.append(c if c.isascii() else clean_text(c))
            parts_nl.append(c if c.isascii() else clean_text(c))
    if not parts_en:
        parts_en = [raw]
        parts_nl = [raw]
    en = " - ".join(dict.fromkeys(parts_en))
    nl = " - ".join(dict.fromkeys(parts_nl))
    return en, nl or en, slugify(parts_en[0] if parts_en else raw, "machine-group")


# ---------------------------------------------------------------------------
# Source data
# ---------------------------------------------------------------------------

def load_json(path: Path):
    with io.open(path, encoding="utf-8") as f:
        return json.load(f)


def load_catalog_and_models():
    database = load_json(ROOT / "data" / "stihl_database.json")
    catalog = load_json(ROOT / "data" / "parts_catalog.json")
    parts_by_pn = {p["part_number"]: p for p in catalog.get("parts", [])}
    models = database.get("models", [])
    aliases = database.get("aliases", {}) or {}
    by_name = {}

    def add(model, key):
        k = clean_text(key).lower()
        if k:
            by_name.setdefault(k, model)
            compact = re.sub(r"[\s\-]+", "", k)
            if compact:
                by_name.setdefault(compact, model)

    for m in models:
        for key in (m.get("model_name"), m.get("id"), m.get("slug")):
            add(m, key)
        if m.get("id", "").startswith("stihl_"):
            add(m, m["id"][6:].replace("_", "-"))
            add(m, m["id"][6:])
    for k, v in aliases.items():
        target = by_name.get(clean_text(v).lower())
        if target:
            add(target, k)
    # fitment key -> db model
    fitment_key_to_model = {}
    for m in models:
        keys = {m["id"], m["id"].removeprefix("stihl_"), m.get("slug", ""), m.get("slug", "").replace("-", "_")}
        for k in keys:
            if k:
                fitment_key_to_model.setdefault(k, m)

    def resolve_model_name(raw):
        raw = clean_text(raw)
        if not raw:
            return None
        hit = by_name.get(raw.lower()) or by_name.get(re.sub(r"[\s\-]+", "", raw.lower()))
        if hit:
            return hit
        m = re.match(r"^(MS|FS|TS|BG|BR|HS|HT|HL|KM|KW|FC|FH|FR|BT|SR|SP|SE|RE|GS|SG|MSA|HSA|HSE|FSA|BGA|E)\s*-?\s*(\d{2,4}[A-Za-z]?)$", raw, re.I)
        if m:
            hit = by_name.get(clean_text(f"{m.group(1)} {m.group(2)}").lower())
            if hit:
                return hit
            hit = by_name.get(clean_text(f"{m.group(1)} {int(m.group(2))}").lower())
            if hit:
                return hit
            hit = by_name.get(clean_text(m.group(2)).lower())
            if hit:
                return hit
        # legacy pure number: match model name token
        if re.fullmatch(r"\d{2,4}[A-Za-z]?", raw):
            for cand in models:
                if re.search(rf"(^|[^0-9]){re.escape(raw)}([^0-9]|$)", cand.get("model_name", ""), re.I):
                    return cand
        return None

    def resolve_models_from_text(text):
        out = []
        seen = set()
        if not text:
            return out
        raw = str(text)
        # prefixed groups incl. comma lists: "MS 210, 230, 250"
        for m in re.finditer(r"\b(MS|FS|TS|BG|BR|HS|HT|HL|KM|KW|FC|FH|FR|BT|SR|SP|SE|RE|GS|SG|MSA|HSA|HSE|FSA|BGA|E)\s*-?\s*(\d{2,4}[A-Za-z]?)((?:\s*,\s*\d{2,4}[A-Za-z]?)*)", raw, re.I):
            prefix = m.group(1).upper()
            nums = [m.group(2)] + re.findall(r"\d{2,4}[A-Za-z]?", m.group(3) or "")
            for num in nums:
                model = resolve_model_name(f"{prefix} {num}")
                if model and model["id"] not in seen:
                    seen.add(model["id"])
                    out.append(model)
        # explicit model names from DB in text (e.g. aliases/title)
        low = clean_text(raw).lower()
        for key, model in by_name.items():
            if len(key) >= 4 and key in low and model["id"] not in seen:
                # avoid single generic letters; by_name only model keys
                seen.add(model["id"])
                out.append(model)
        return out

    return database, parts_by_pn, models, fitment_key_to_model, resolve_model_name, resolve_models_from_text


def load_fitments(parts_by_pn, fitment_key_to_model):
    """canonical_model_id -> part_number -> list of compact fitment records."""
    fitments = collections.defaultdict(lambda: collections.defaultdict(list))
    shard_paths = sorted((ROOT / "data" / "parts" / "fitments").glob("model_part_fitments_shard_*.jsonl.gz"))
    for shard in shard_paths:
        with gzip.open(shard, "rt", encoding="utf-8") as f:
            for line in f:
                try:
                    row = json.loads(line)
                except Exception:
                    continue
                cm = row.get("canonical_model_id")
                pn = row.get("part_number")
                if not cm or not pn:
                    continue
                model = fitment_key_to_model.get(cm)
                if not model:
                    # try direct lookup by stripped trailing decorations
                    base = re.sub(r"(_\d+|_[a-z])$", "", cm)
                    model = fitment_key_to_model.get(base)
                if not model:
                    continue
                fitments[cm][pn].append({
                    "fitment_id": row.get("fitment_id"),
                    "part_number": pn,
                    "canonical_model_id": cm,
                    "variant_key": row.get("variant_key"),
                    "fitment_scope": row.get("fitment_scope"),
                    "section_key": row.get("section_key") or "general_unresolved",
                    "section_name": row.get("section_name") or "Unresolved Diagram Section",
                    "diagram_position": str(row.get("diagram_position") or ""),
                })
    # map db model id -> fitment index (resolved by keys)
    model_fitments = {}
    for cm, parts in fitments.items():
        model = fitment_key_to_model.get(cm)
        if not model:
            base = re.sub(r"(_\d+|_[a-z])$", "", cm)
            model = fitment_key_to_model.get(base)
        if not model:
            continue
        # prefer base fitments first
        for pn, rows in parts.items():
            rows.sort(key=lambda r: (
                0 if (r.get("variant_key") in (None, "", "base")) else 1,
                0 if "BASE" in str(r.get("fitment_scope")) else 1,
                r.get("fitment_id") or ""
            ))
        model_fitments.setdefault(model["id"], {})
        for pn, rows in parts.items():
            existing = model_fitments[model["id"]].setdefault(pn, [])
            known = {r["fitment_id"] for r in existing}
            for r in rows:
                if r["fitment_id"] not in known:
                    existing.append(r)
    return model_fitments


def load_knowledge_bank_maps():
    """file_path lower -> {'title','stihl_models','doc_type','models_index'}."""
    info = {}
    for db_name in ("stihl_local_library.db", "stihl_manuel_service_documentation.db"):
        db_path = KB_DB / db_name
        if not db_path.exists():
            continue
        con = sqlite3.connect(str(db_path))
        try:
            try:
                for fp, title, stihl_models, doc_type in con.execute(
                    "select file_path, title, stihl_models, doc_type from manual_documents"
                ):
                    if not fp:
                        continue
                    rec = info.setdefault(str(fp).lower(), {"manual_titles": [], "stihl_models": [], "doc_types": [], "index_models": []})
                    if title:
                        rec["manual_titles"].append(str(title))
                    if stihl_models:
                        rec["stihl_models"].append(str(stihl_models))
                    if doc_type:
                        rec["doc_types"].append(str(doc_type))
            except Exception:
                pass
            try:
                for model_name, fp in con.execute("select model_name, file_path from model_index"):
                    if not fp:
                        continue
                    rec = info.setdefault(str(fp).lower(), {"manual_titles": [], "stihl_models": [], "doc_types": [], "index_models": []})
                    if model_name:
                        rec["index_models"].append(str(model_name))
            except Exception:
                pass
        finally:
            con.close()
    return info


def discover_documents():
    """Collect unique local PDFs from the knowledge-bank-linked workstation roots."""
    kb_info = load_knowledge_bank_maps()
    candidates = []

    def add_path(path_str, collection, origin_note=""):
        p = Path(path_str)
        if p.exists() and p.is_file() and p.suffix.lower() == ".pdf":
            candidates.append((p, collection, origin_note))

    # 1. service-manual database
    svc_db = KB_DB / "stihl_manuel_service_documentation.db"
    if svc_db.exists():
        con = sqlite3.connect(str(svc_db))
        try:
            for (fp,) in con.execute("select file_path from service_manual_files"):
                add_path(fp, "LOCAL_SERVICE_MANUALS", "stihl_manuel_service_documentation.db")
        finally:
            con.close()

    # 2. local library DB PDF documents
    lib_db = KB_DB / "stihl_local_library.db"
    if lib_db.exists() and WORKSTATION_LIBRARY_DIR.exists():
        for p in sorted(WORKSTATION_LIBRARY_DIR.rglob("*.pdf")):
            add_path(str(p), "LOCAL_SCS_LIBRARY", "stihl_local_library.db")

    # 3. workstation stihl archive (contains real IPLs)
    if WORKSTATION_STIHL_DIR.exists():
        for p in sorted(WORKSTATION_STIHL_DIR.rglob("*.pdf")):
            add_path(str(p), "LOCAL_STIHL_ARCHIVE", "D:/Downloads/stihl")

    # 4. knowledge-bank archive downloads (same PDFs as knowledge-bank ZIPs)
    if KB_DOWNLOAD_DIR.exists():
        for p in sorted(KB_DOWNLOAD_DIR.rglob("*.pdf")):
            add_path(str(p), "KNOWLEDGE_BANK_ARCHIVE", "stihl-knowledge-bank archives")

    docs = {}
    for p, collection, note in candidates:
        try:
            digest = sha256_file(p)
        except Exception:
            continue
        rec = docs.get(digest)
        if not rec:
            rec = {
                "document_id": f"ux3b-doc-{digest[:12]}",
                "sha256": digest,
                "file_name": p.name,
                "path": p,
                "collections": set(),
                "collection_notes": set(),
            }
            docs[digest] = rec
        rec["collections"].add(collection)
        rec["collection_notes"].add(note)

    # Deduplicate unique PDF list and attach DB metadata
    for rec in docs.values():
        meta = kb_info.get(str(rec["path"]).lower(), {})
        rec["kb_meta"] = meta
        labels = []
        for key in ("models_index", "stihl_models"):
            for raw in meta.get(key, []):
                labels.extend([x.strip() for x in re.split(r"[,;/|]| und | and ", str(raw)) if x.strip()])
        rec["model_labels"] = labels
        name = rec["file_name"]
        low = name.lower()
        doc_types = [d.lower() for d in meta.get("doc_types", [])]
        if ".ipl" in low or "illustrated parts list" in low:
            dtype = "ILLUSTRATED_PARTS_LIST"
        elif "LOCAL_SERVICE_MANUALS" in rec["collections"] or "service_manual" in " ".join(doc_types) or re.search(r"\bRA[_ -]|workshop|service manual|repair manual|composants|moteur de base", name, re.I):
            dtype = "SERVICE_MANUAL"
        elif "technical_information" in " ".join(doc_types) or re.search(r"(^|[_ -])TI[_ -]|technical information|technische information", name, re.I) or "PDF\\ti\\" in str(rec["path"]).lower():
            dtype = "TECHNICAL_INFORMATION"
        else:
            dtype = "INSTRUCTION_MANUAL"
        rec["doc_type"] = dtype
    return docs


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def cluster_rects(rects, expand=6.0):
    """Union overlapping expanded rect tuples -> list of [x0,y0,x1,y1,count]."""
    items = sorted(((r[0] - expand, r[1] - expand, r[2] + expand, r[3] + expand) for r in rects), key=lambda r: (r[0], r[1]))
    clusters = []
    for r in items:
        merged = False
        for c in clusters:
            if r[0] <= c[2] and r[2] >= c[0] and r[1] <= c[3] and r[3] >= c[1]:
                c[0] = min(c[0], r[0]); c[1] = min(c[1], r[1]); c[2] = max(c[2], r[2]); c[3] = max(c[3], r[3])
                c[4] += 1
                merged = True
                break
        if not merged:
            clusters.append([r[0], r[1], r[2], r[3], 1])
    changed = True
    while changed:
        changed = False
        out = []
        for r in clusters:
            hit = None
            for c in out:
                if r[0] <= c[2] and r[2] >= c[0] and r[1] <= c[3] and r[3] >= c[1]:
                    c[0] = min(c[0], r[0]); c[1] = min(c[1], r[1]); c[2] = max(c[2], r[2]); c[3] = max(c[3], r[3])
                    c[4] += r[4]
                    hit = c; changed = True; break
            if hit is None:
                out.append(r)
        clusters = out
    return clusters


def vector_clusters(page, min_area=2400.0, min_paths=2):
    """Cluster vector path boxes in display coordinates, ignoring page borders."""
    mat = page.rotation_matrix
    W, H = page.rect.width, page.rect.height
    bl = page.get_bboxlog()
    rects = []
    for typ, bb in bl:
        if typ not in ("stroke-path", "fill-path"):
            continue
        r = fitz.Rect(bb)
        if page.rotation:
            r = r * mat
        w, h = r.width, r.height
        if w <= 0 and h <= 0:
            continue
        if w > 0.85 * W or h > 0.85 * H or w * h > 0.9 * W * H:
            continue
        rects.append((r.x0, r.y0, r.x1, r.y1))
    clusters = cluster_rects(rects, expand=6.0)
    out = []
    for c in clusters:
        x0, y0, x1, y1, count = c
        area = max(0.0, x1 - x0) * max(0.0, y1 - y0)
        if count < min_paths or area < min_area:
            continue
        bbox = fitz.Rect(max(0, x0), max(0, y0), min(W, x1), min(H, y1))
        if bbox.width < 20 or bbox.height < 20 or bbox.width > 0.96 * W or bbox.height > 0.92 * H:
            continue
        out.append({"bbox": bbox, "path_count": count, "area": area})
    out.sort(key=lambda f: f["area"], reverse=True)
    return out


def vector_cluster_bbox_only(page, min_area=2400.0, min_paths=2):
    return vector_clusters(page, min_area=min_area, min_paths=min_paths)


def color_hex(c):
    if c is None:
        return None
    if isinstance(c, (int, float)):
        c = (c, c, c)
    try:
        vals = [max(0, min(255, int(round(float(x) * 255)))) for x in c[:3]]
    except Exception:
        return None
    return "#" + "".join(f"{v:02x}" for v in vals)


def fmt_num(v):
    return f"{float(v):.2f}".rstrip("0").rstrip(".")


def transform_point(pt, mat):
    p = fitz.Point(pt) * mat
    return p.x, p.y


def build_svg_for_bbox(page, bbox):
    """Vector extraction of PDF drawings inside bbox -> SVG string (display coords)."""
    mat = page.rotation_matrix
    x0, y0, x1, y1 = bbox.x0, bbox.y0, bbox.x1, bbox.y1
    w, h = max(1.0, x1 - x0), max(1.0, y1 - y0)
    paths = []
    try:
        drawings = page.get_drawings()
    except Exception:
        drawings = []
    for d in drawings:
        dr = d.get("rect")
        if dr is None:
            continue
        dr = fitz.Rect(dr)
        if page.rotation:
            dr = dr * mat
        if dr.x1 < x0 - 2 or dr.x0 > x1 + 2 or dr.y1 < y0 - 2 or dr.y0 > y1 + 2:
            continue
        segs = []
        for item in d.get("items", []):
            op = item[0]
            if op == "l":
                p1, p2 = item[1], item[2]
                ax, ay = transform_point(p1, mat); bx, by = transform_point(p2, mat)
                segs.append(f"M {fmt_num(ax - x0)} {fmt_num(ay - y0)} L {fmt_num(bx - x0)} {fmt_num(by - y0)}")
            elif op == "c":
                pts = [transform_point(p, mat) for p in item[1:5]]
                dstr = " ".join(f"{fmt_num(px - x0)} {fmt_num(py - y0)}" for px, py in pts)
                segs.append(f"M {fmt_num(pts[0][0] - x0)} {fmt_num(pts[0][1] - y0)} C {dstr}")
            elif op == "re":
                rr = fitz.Rect(item[1])
                if page.rotation:
                    rr = rr * mat
                rx0, ry0, rx1, ry1 = rr.x0 - x0, rr.y0 - y0, rr.x1 - x0, rr.y1 - y0
                segs.append(f"M {fmt_num(rx0)} {fmt_num(ry0)} L {fmt_num(rx1)} {fmt_num(ry0)} L {fmt_num(rx1)} {fmt_num(ry1)} L {fmt_num(rx0)} {fmt_num(ry1)} Z")
            elif op == "qu":
                quad = item[1]
                pts = [transform_point(quad.ul, mat), transform_point(quad.ur, mat), transform_point(quad.lr, mat), transform_point(quad.ll, mat)]
                dstr = " L ".join(f"{fmt_num(px - x0)} {fmt_num(py - y0)}" for px, py in pts)
                segs.append(f"M {dstr} Z")
        if not segs:
            continue
        fill = color_hex(d.get("fill"))
        stroke = color_hex(d.get("color"))
        sw = d.get("width")
        attrs = [f'd="{ " ".join(segs) }"']
        attrs.append(f'fill="{fill}"' if fill else 'fill="none"')
        attrs.append(f'stroke="{stroke}"' if stroke else 'stroke="none"')
        if stroke:
            attrs.append(f'stroke-width="{fmt_num(sw if sw and sw > 0 else 0.6)}"')
            attrs.append('stroke-linecap="round" stroke-linejoin="round"')
        if d.get("even_odd"):
            attrs.append('fill-rule="evenodd"')
        paths.append(f'<path {" ".join(attrs)}/>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {fmt_num(w)} {fmt_num(h)}" '
            f'width="{fmt_num(w)}" height="{fmt_num(h)}">'
            f'<rect x="0" y="0" width="{fmt_num(w)}" height="{fmt_num(h)}" fill="#ffffff"/>'
            + "".join(paths) + "</svg>")


def render_crop_png(page, bbox, dpi=180):
    pix = page.get_pixmap(clip=bbox, dpi=dpi)
    return pix.tobytes("png"), pix.width, pix.height


def page_display_words(page):
    mat = page.rotation_matrix
    words = []
    for w in page.get_text("words"):
        try:
            r = fitz.Rect(w[:4])
            if page.rotation:
                r = r * mat
            txt = str(w[4] or "").strip()
            if not txt:
                continue
            words.append({
                "x0": r.x0, "y0": r.y0, "x1": r.x1, "y1": r.y1,
                "xc": (r.x0 + r.x1) / 2, "yc": (r.y0 + r.y1) / 2, "text": txt
            })
        except Exception:
            continue
    return words


def group_words_to_lines(words, tol=3.2):
    ws = sorted(words, key=lambda w: (w["yc"], w["x0"]))
    lines = []
    for w in ws:
        if lines and abs(w["yc"] - lines[-1]["yc"]) <= tol:
            lines[-1]["words"].append(w)
        else:
            lines.append({"yc": w["yc"], "words": [w]})
    for line in lines:
        line["words"].sort(key=lambda w: w["x0"])
        line["text"] = " ".join(w["text"] for w in line["words"])
    return lines


# ---------------------------------------------------------------------------
# IPL processing
# ---------------------------------------------------------------------------

ROW_RE = re.compile(r"^[\W_]{0,4}(\d{1,3})[\s\.\)]+(\d{4})\s+(\d{3})\s+(\d{4})\s+(\d{1,3})\s+(.+)$")
ROW_NO_POS_RE = re.compile(r"^[\W_]{0,4}(\d{4})\s+(\d{3})\s+(\d{4})\s+(\d{1,3})\s+(.+)$")


def parse_ipl_rows(page, x_min=None):
    words = page_display_words(page)
    if x_min is not None:
        words = [w for w in words if w["x0"] >= x_min]
    lines = group_words_to_lines(words)
    rows = []
    for line in lines:
        text = clean_text(line["text"])
        m = ROW_RE.match(text)
        if not m:
            m2 = ROW_NO_POS_RE.match(text)
            if m2:
                pos = None
                pn = m2.group(1) + m2.group(2) + m2.group(3)
                qty = m2.group(4)
                name = m2.group(5)
            else:
                continue
        else:
            pos = int(m.group(1))
            pn = m.group(2) + m.group(3) + m.group(4)
            qty = m.group(5)
            name = m.group(6)
        if pn.startswith("0458") or pn.startswith("0000000"):
            continue
        rows.append({
            "position": pos,
            "part_number": pn,
            "part_number_display": pn_display(pn),
            "quantity": int(qty) if str(qty).isdigit() else None,
            "name": clean_text(name),
            "raw_line": text,
        })
    return rows


def callouts_from_pdf_text(page, bbox):
    """position number -> list of {x_pct,y_pct} from PDF text words inside bbox."""
    out = collections.defaultdict(list)
    for w in page_display_words(page):
        if w["xc"] < bbox.x0 or w["xc"] > bbox.x1 or w["yc"] < bbox.y0 or w["yc"] > bbox.y1:
            continue
        t = w["text"].strip().rstrip(".)")
        if not re.fullmatch(r"\d{1,3}", t):
            continue
        pos = str(int(t))
        x_pct = round((w["xc"] - bbox.x0) / max(1.0, bbox.width) * 100, 2)
        y_pct = round((w["yc"] - bbox.y0) / max(1.0, bbox.height) * 100, 2)
        if 0 <= x_pct <= 100 and 0 <= y_pct <= 100:
            out[pos].append({"x_pct": x_pct, "y_pct": y_pct, "confidence": 100.0, "coordinate_basis": "PDF_TEXT_CALLOUT"})
    for pos in out:
        # deterministic order top-left to bottom-right
        out[pos].sort(key=lambda p: (round(p["y_pct"], 1), p["x_pct"]))
    return out


def run_ocr_helper(image_path: Path, width: int, height: int):
    helper = ROOT / "scripts" / "ux3b_ocr_callouts.mjs"
    node = os.environ.get("UX3B_NODE_BIN") or "node"
    try:
        proc = subprocess.run(
            [node, str(helper), str(image_path), str(width), str(height)],
            cwd=str(ROOT), capture_output=True, text=True, timeout=120,
            env=os.environ.copy()
        )
    except Exception as exc:
        print(f"  [ocr] failed to start helper: {exc}", flush=True)
        return {}
    if proc.returncode != 0:
        print(f"  [ocr] helper error rc={proc.returncode}: {proc.stderr.strip()[:300]}", flush=True)
        return {}
    try:
        payload = json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception as exc:
        print(f"  [ocr] invalid JSON: {exc} out={proc.stdout[:200]}", flush=True)
        return {}
    out = collections.defaultdict(list)
    for w in payload.get("words", []):
        pos = str(int(w["text"]))
        out[pos].append({
            "x_pct": w["x_pct"], "y_pct": w["y_pct"], "confidence": round(float(w.get("confidence", 0)), 1),
            "coordinate_basis": "OCR_CALLOUT_DIGIT"
        })
    for pos in out:
        out[pos].sort(key=lambda p: (-p["confidence"], p["y_pct"], p["x_pct"]))
        out[pos] = out[pos][:4]
    return out


def parse_ipl_publication(doc, doc_rec, resolve_models_from_text, parts_by_pn, model_fitments):
    """Extract published IPL illustrations, part lists and hotspots."""
    name = doc_rec["file_name"]
    low = name.lower()
    model_specs = []
    if "ms-210" in low and "ms-230" in low and "ms-250" in low:
        model_specs = [
            {"label": "MS 210", "marker": "1", "page_specific": 1},
            {"label": "MS 230", "marker": "2", "page_specific": 2},
            {"label": "MS 250", "marker": "3", "page_specific": 3},
        ]
        family = "ms210"
    elif "ms-341" in low:
        model_specs = [{"label": "MS 341", "marker": "1", "page_specific": None}]
        family = "ms341"
    elif "ms-180" in low:
        model_specs = [{"label": "MS 180", "marker": None, "page_specific": None}]
        family = "ms180"
    else:
        family = "unknown"
    # map labels to db models
    label_models = {}
    for spec in model_specs:
        model = resolve_models_from_text(spec["label"])
        if model and any(m.get("model_name") == spec["label"] for m in model):
            hit = next(m for m in model if m.get("model_name") == spec["label"])
        else:
            hit = model[0] if model else None
        if hit:
            label_models[spec["label"]] = hit

    # TOC mapping for MS 210/230/250
    toc_by_page = {}
    toc_by_letter = {}
    if family == "ms210":
        txt = doc[0].get_text("text")
        lines = [clean_text(l) for l in txt.splitlines() if l.strip()]
        cur_letter = None
        for line in lines:
            if re.fullmatch(r"[A-Z]", line):
                cur_letter = line
                continue
            m = re.match(r"^([A-Z])\s+(.+?)\s*\.{2,}\s*(\d+)$", line)
            if m:
                letter = m.group(1)
                title = clean_text(m.group(2))
                page_no = int(m.group(3))
            else:
                m = re.match(r"^(.+?)\s*\.{2,}\s*(\d+)$", line)
                if not m:
                    m = None
                else:
                    letter = cur_letter
                    title = clean_text(m.group(1))
                    page_no = int(m.group(2))
            if m:
                toc_by_page[page_no] = {"letter": letter, "title": title}
                if letter:
                    toc_by_letter[letter] = {"title": title, "page": page_no}

    illustrations = {}
    list_rows_by_letter = collections.defaultdict(list)
    for page_index in range(len(doc)):
        page = doc[page_index]
        page_no = page_index + 1
        page_text = page.get_text("text")
        lines = [clean_text(l) for l in page_text.splitlines() if l.strip()]
        if family == "ms210":
            if page_no in toc_by_page:
                entry = toc_by_page[page_no]
                letter, title = entry["letter"], entry["title"]
            else:
                continue
            # same-page part list on the right side
            rows = parse_ipl_rows(page, x_min=425)
            if rows:
                list_rows_by_letter[letter].extend(rows)
            illustrations[(letter, page_no)] = {"letter": letter, "title": title, "page": page_index, "page_no": page_no}
        else:
            # title page: Illustration / letter / title; callout pages: image-only or list
            idx = None
            for i, ln in enumerate(lines):
                if re.fullmatch(r"(Illustration|Иллюстрация)", ln, flags=re.I):
                    idx = i
                    break
            if idx is None:
                continue
            letter = None
            title_lines = []
            for ln in lines[idx + 1: idx + 6]:
                if re.fullmatch(r"[A-Z]", ln) and letter is None:
                    letter = ln
                    continue
                if letter is None:
                    continue
                if re.match(r"^(MS\s*\d+|Printed from MediaCat|Ссылка|Код артикула|Количе|Наименование|Иллюстрация|Illustration|195009|E[−-]mail|Тел|факс|www\.|\d{3,}|ул\.)", ln, flags=re.I):
                    break
                if re.match(r"^(Ref\.|ID|Part|Number|Qty\.|Part Number)", ln):
                    break
                title_lines.append(ln)
            if not letter:
                continue
            title = " ".join(title_lines) if title_lines else ""
            has_big_image = any(w >= 800 and h >= 600 for (_, _, w, h, *_rest) in [(i[0], i[1], i[2], i[3]) for i in page.get_images(full=True)])
            is_illustration_page = False
            if family in ("ms341", "ms180"):
                is_illustration_page = has_big_image and "Ссылка" not in page_text
            if is_illustration_page:
                illustrations[(letter, page_no)] = {"letter": letter, "title": title, "page": page_index, "page_no": page_no}
            else:
                rows = parse_ipl_rows(page)
                if rows:
                    list_rows_by_letter[letter].extend(rows)

    drawings = []
    prepared_assets = {}
    asset_folder = PREPARED_DIR / "exploded"
    asset_folder.mkdir(parents=True, exist_ok=True)
    # First extract assets for all illustration entries
    for (letter, page_no), info in sorted(illustrations.items(), key=lambda kv: kv[0][1]):
        page = doc[info["page"]]
        info["page_text"] = page.get_text("text")
        title = info["title"] or toc_by_letter.get(letter, {}).get("title") or f"Illustration {letter}"
        # page-specific model restriction
        page_model_specs = list(model_specs)
        if family == "ms210":
            if info["page_no"] in (2, 3, 4):
                page_model_specs = [model_specs[info["page_no"] - 2]]
            elif re.search(r"MS\s*210", title):
                page_model_specs = [model_specs[0]]
            elif re.search(r"MS\s*230", title):
                page_model_specs = [model_specs[1]]
            elif re.search(r"MS\s*250", title):
                page_model_specs = [model_specs[2]]
        en_title, nl_title, group_key = translate_group(title)
        if family == "ms210":
            # title already English; strip model suffix and map to Dutch
            en_title = clean_text(re.sub(r"\s+MS\s*\d+.*$", "", clean_text(title), flags=re.I))
            nl_title = DUTCH_BY_EN.get(en_title.lower(), en_title)
            # carburetor types keep raw
            if en_title.lower().startswith("carburetor"):
                nl_title = re.sub(r"^Carburetor", "Carburateur", en_title, flags=re.I)
            group_key = slugify(en_title, "machine-group")
        drawing_ref = f"ux3b-ipl-{family}-{letter.lower()}-p{page_no}"

        asset_info = {}
        raster_image_path = None
        img_infos = page.get_image_info(xrefs=True) or []
        big_imgs = [i for i in img_infos if i.get("width", 0) >= 800 and i.get("height", 0) >= 600 and i.get("xref")]
        if big_imgs:
            # embedded raster illustration: extract original image
            img = max(big_imgs, key=lambda i: i.get("width", 0) * i.get("height", 0))
            xref = img["xref"]
            try:
                ext = doc.extract_image(xref)
                ext_name = (ext.get("ext") or "png").lower()
                if ext_name == "png":
                    png_bytes = ext["image"]
                else:
                    pix = fitz.Pixmap(doc, xref)
                    png_bytes = pix.tobytes("png")
                width, height = int(img.get("width") or ext.get("width") or 0), int(img.get("height") or ext.get("height") or 0)
            except Exception as exc:
                print(f"  [ipl] raster extract failed {doc_rec['file_name']} p{page_no}: {exc}", flush=True)
                continue
            asset_rel = f"exploded/{family}/{drawing_ref}.png"
            asset_path = PREPARED_DIR / asset_rel
            asset_path.parent.mkdir(parents=True, exist_ok=True)
            asset_path.write_bytes(png_bytes)
            raster_image_path = asset_path
            asset_info = {
                "asset_file": f"output/ux3b/prepared/archive/{asset_rel}",
                "preview_asset_url": f"/archive-preview/{asset_rel}",
                "asset_format": "PNG",
                "width": width, "height": height,
                "bytes": len(png_bytes), "sha256": sha256_bytes(png_bytes),
                "extraction_kind": "EMBEDDED_RASTER"
            }
            asset_info["_kind"] = "EMBEDDED_RASTER"
        else:
            clusters = vector_cluster_bbox_only(page, min_area=3000.0, min_paths=3)
            if not clusters:
                clusters = vector_cluster_bbox_only(page, min_area=1000.0, min_paths=1)
            if not clusters:
                print(f"  [ipl] no illustration found {doc_rec['file_name']} p{page_no}", flush=True)
                continue
            bbox = clusters[0]["bbox"]
            png_bytes, width, height = render_crop_png(page, bbox, dpi=180)
            svg_text = build_svg_for_bbox(page, bbox)
            asset_rel = f"exploded/{family}/{drawing_ref}.png"
            svg_rel = f"exploded/{family}/{drawing_ref}.svg"
            asset_path = PREPARED_DIR / asset_rel
            svg_path = PREPARED_DIR / svg_rel
            asset_path.parent.mkdir(parents=True, exist_ok=True)
            asset_path.write_bytes(png_bytes)
            svg_path.write_text(svg_text, encoding="utf-8")
            asset_info = {
                "asset_file": f"output/ux3b/prepared/archive/{asset_rel}",
                "preview_asset_url": f"/archive-preview/{asset_rel}",
                "asset_format": "PNG",
                "width": width, "height": height,
                "bytes": len(png_bytes), "sha256": sha256_bytes(png_bytes),
                "vector_asset_file": f"output/ux3b/prepared/archive/{svg_rel}",
                "vector_asset_format": "SVG",
                "vector_path_count": clusters[0].get("path_count", 0),
                "extraction_kind": "EMBEDDED_VECTOR",
                "_kind": "EMBEDDED_VECTOR"
            }
            asset_info["_kind"] = "EMBEDDED_VECTOR"

        info["asset_info"] = asset_info
        info["drawing_ref"] = drawing_ref
        info["en_title"] = en_title
        info["nl_title"] = nl_title
        info["group_key"] = group_key
        info["page_model_specs"] = page_model_specs
        info["raster_image_path"] = raster_image_path
        info["letter"] = letter
        info["source_page_no"] = page_no
        prepared_assets[drawing_ref] = asset_info

    # Rows: determine applicability per row and bind to proven fitments
    footnote_marks = {}
    if family == "ms210":
        footnote_marks = {"1": "MS 210", "2": "MS 230", "3": "MS 250"}
    elif family == "ms341":
        footnote_marks = {"1": "MS 341", "2": "MS 341-Z"}
    for (letter, page_no), info in sorted(illustrations.items(), key=lambda kv: kv[0][1]):
        rows = list_rows_by_letter.get(letter, [])
        if not rows:
            continue
        # Dedup identical consecutive rows
        deduped = []
        seen_rows = set()
        for r in rows:
            key = (r["position"], r["part_number"], r["quantity"], r["raw_line"])
            if key in seen_rows:
                continue
            seen_rows.add(key)
            deduped.append(r)
        rows = deduped
        # callout coordinates
        if info["asset_info"].get("_kind") == "EMBEDDED_VECTOR":
            # recompute bbox for callout text
            clusters = vector_cluster_bbox_only(doc[info["page"]], min_area=3000.0, min_paths=3) or vector_cluster_bbox_only(doc[info["page"]], min_area=1000.0, min_paths=1)
            callouts = callouts_from_pdf_text(doc[info["page"]], clusters[0]["bbox"]) if clusters else {}
        else:
            raster_path = info.get("raster_image_path")
            if os.environ.get("UX3B_OCR_ENABLED") == "1" and raster_path and raster_path.exists():
                callouts = run_ocr_helper(raster_path, info["asset_info"]["width"], info["asset_info"]["height"])
            else:
                callouts = {}
        info["callouts"] = callouts
        page_specs = info["page_model_specs"]
        bindings = []
        archive_rows_summary = []
        for row in rows:
            marker_match = re.search(r"\((\d)\)", row["name"]) or re.search(r"\((\d)\)", row["raw_line"])
            marker = marker_match.group(1) if marker_match else None
            if marker and family == "ms341" and marker == "2":
                # MS 341-Z variant, not a base model; keep record but don't bind base
                archive_rows_summary.append({**row, "applicability": "MS 341-Z", "variant_only": True})
                continue
            applicable_specs = page_specs
            if marker and family in ("ms210", "ms341"):
                target_label = footnote_marks.get(marker)
                matched_specs = [s for s in page_specs if s["label"] == target_label]
                if matched_specs:
                    applicable_specs = matched_specs
                elif target_label:
                    # marker refers to another model than page-specific restriction: skip
                    archive_rows_summary.append({**row, "applicability": target_label, "variant_only": False, "out_of_scope": True})
                    continue
            row_models = []
            for spec in applicable_specs:
                model = label_models.get(spec["label"])
                if not model:
                    continue
                pn = row["part_number"]
                fit_rows = model_fitments.get(model["id"], {}).get(pn, [])
                if not fit_rows:
                    row_models.append({"model_id": model["id"], "model_slug": model["slug"], "model_name": model["model_name"], "fitment_proven": False})
                    continue
                # prefer base fitment
                fit = fit_rows[0]
                cat = parts_by_pn.get(pn, {})
                binding = {
                    "part_number": pn,
                    "part_number_display": pn_display(pn),
                    "part_name": cat.get("part_name_normalized") or cat.get("part_name") or row["name"],
                    "source_part_name": row["name"],
                    "model_id": model["id"],
                    "model_slug": model["slug"],
                    "model_name": model["model_name"],
                    "archive_position": str(row["position"]) if row["position"] is not None else None,
                    "archive_quantity": row["quantity"],
                    "catalog_position": fit.get("diagram_position") or None,
                    "catalog_section_key": fit.get("section_key") or "general_unresolved",
                    "catalog_section_name": fit.get("section_name") or "Unresolved Diagram Section",
                    "fitment_id": fit.get("fitment_id"),
                    "fitment_scope": fit.get("fitment_scope"),
                    "fitment_variant_key": fit.get("variant_key"),
                    "fitment_proven": True,
                    "catalog_part_known": pn in parts_by_pn,
                }
                bindings.append(binding)
                row_models.append(binding)
            archive_rows_summary.append({**row, "models": row_models, "marker": marker})

        # hotspots only for proven bindings with a real callout coordinate
        used_callout_idx = collections.Counter()
        hotspots = []
        seen_hotspots = set()
        for b in bindings:
            pos = b["archive_position"]
            if not pos:
                continue
            hp_cat_pos = str(b.get("catalog_position") or "").strip()
            if not re.fullmatch(r"[0-9]+(\.[0-9]+)?[a-zA-Z]?", hp_cat_pos):
                continue
            coords = callouts.get(str(int(pos))) if str(pos).isdigit() else None
            if not coords:
                continue
            idx = used_callout_idx[str(int(pos))] % len(coords)
            used_callout_idx[str(int(pos))] += 1
            c = coords[idx]
            if c is None:
                continue
            key = (b["part_number"], str(pos), b["catalog_position"])
            if key in seen_hotspots:
                continue
            seen_hotspots.add(key)
            hotspots.append({
                "part_number": b["part_number"],
                "position": str(pos),
                "archive_position": str(pos),
                "catalog_position": b["catalog_position"],
                "x_pct": round(float(c["x_pct"]), 2),
                "y_pct": round(float(c["y_pct"]), 2),
                "coordinate_basis": c.get("coordinate_basis", "PDF_TEXT_CALLOUT"),
                "confidence": c.get("confidence"),
                "verified_part_fitment": True,
            })

        models_meta = []
        seen_models = set()
        for spec in page_specs:
            model = label_models.get(spec["label"])
            if not model or model["id"] in seen_models:
                continue
            seen_models.add(model["id"])
            models_meta.append({
                "model_id": model["id"],
                "model_slug": model["slug"],
                "model_name": model["model_name"],
                "fitment_key": next((k for k, v in {model["id"]: model}.items()), model["id"].removeprefix("stihl_")),
            })
        catalog_sections = sorted({b["catalog_section_key"] for b in bindings})
        sections_meta = []
        for sk in catalog_sections:
            first = next(b for b in bindings if b["catalog_section_key"] == sk)
            sections_meta.append({"section_key": sk, "section_name": first["catalog_section_name"]})
        asset = {k: v for k, v in info["asset_info"].items() if not k.startswith("_")}
        doc_meta = {
            "document_id": doc_rec["document_id"],
            "file_name": doc_rec["file_name"],
            "sha256": doc_rec["sha256"],
            "page": info["source_page_no"],
            "collection": "LOCAL_STIHL_ARCHIVE",
            "document_type": doc_rec["doc_type"],
        }
        drawing = {
            "drawing_id": info["drawing_ref"],
            "classification": "EXPLODED_VIEW",
            "classification_basis": "ILLUSTRATED_PARTS_LIST_NUMBERED_CALLOUTS_AND_PART_TABLE",
            "source_id": "local_stihl_archive",
            "source_document": doc_meta,
            "illustration_letter": letter,
            "machine_group": info["en_title"],
            "machine_group_nl": info["nl_title"],
            "machine_group_key": info["group_key"],
            "variant_scope": {
                "variant_key": None,
                "variant_label": "Base model" if family != "ms341" else "MS 341 (excl. MS 341-Z variant rows)",
                "variant_basis": "IPL sheet model footnote; only base models linked; variant-only rows recorded but not bound",
                "variant_rows_notes": ["MS 341-Z (footnote 2) rows recorded but not bound to base"] if family == "ms341" else [],
            },
            "models": models_meta,
            "catalog_section_keys": catalog_sections,
            "catalog_sections": sections_meta,
            "part_binding_count": len(bindings),
            "unique_bound_part_numbers": len({b["part_number"] for b in bindings}),
            "proven_part_bindings": bindings,
            "part_list_row_count": len(rows),
            "variant_only_row_count": sum(1 for r in archive_rows_summary if r.get("variant_only")),
            "out_of_scope_row_count": sum(1 for r in archive_rows_summary if r.get("out_of_scope")),
            "hotspot_count": len(hotspots),
            "hotspots": hotspots,
            "hotspot_coordinate_basis": sorted({h["coordinate_basis"] for h in hotspots}) if hotspots else [],
            "extraction": asset,
            "prepared": True,
            "rights": {
                "rights_holder": "ANDREAS STIHL AG & Co. KG",
                "publication_status": "PUBLICATION_RESTRICTED",
                "permission_status": "NOT_REQUESTED",
                "reuse_decision": "LOCAL_PREPARATION_ONLY",
                "permission_reference": None,
                "published": False,
            },
            "source_rights_note": "STIHL/service documentation: online version not for reprint; local preparation only until written permission is registered.",
        }
        drawings.append(drawing)

    return drawings


# ---------------------------------------------------------------------------
# General PDF scan (service manuals, instruction manuals, TI bulletins)
# ---------------------------------------------------------------------------

TECH_KEYWORDS = re.compile(
    r"(remove|install|disassembl|assembl|repair|adjust|troubleshoot|replace|clean|check|inspect|test|measure|torque|"
    r"carburetor|cylinder|piston|crankcase|clutch|chain brake|starter|recoil|oil pump|spark plug|ignition|muffler|"
    r"air filter|fuel tank|handle|sprocket|guide bar|chain|valve|bearing|seal|shaft|gear|screw|"
    r"ausbau|einbau|zerlegen|montieren|prüfen|einstellen|reinigen|wechseln|zylinder|kolben|kupplung|vergaser|"
    r"снят|установ|разбор|сборк|ремонт|регулир|очист|замен|цилиндр|поршень|карбюратор|сцеплен|стартер)",
    re.I,
)
STRONG_TECH_KEYWORDS = re.compile(
    r"(exploded|remove|install|disassembl|assembl|adjust|replace|torque|cylindre|piston|kolben|zylinder|carburetor|vergaser|"
    r"bremse|kupplung|clutch|starter|ignition|zündung|мотор|цилиндр|сцеплен|ремонт|регулир)",
    re.I,
)


def detect_heading(page, text_lines):
    skip = re.compile(r"(online version|not for reprint|©|copyright|stihl ag|printed from|mediamarkt|vald|тел/факс|e-mail|www\.)", re.I)
    candidates = []
    for raw in text_lines[:18]:
        ln = clean_text(raw)
        if not ln or len(ln) > 90 or skip.search(ln):
            continue
        if re.match(r"^\d+(\.\d+)*[\.\)]?\s+[A-ZА-ЯÄÖÜ][\w\sÀ-ÿ/&,\.\(\)-]{2,70}$", ln):
            candidates.append(ln)
        elif len(ln) <= 55 and (ln.isupper() or re.match(r"^(Section|Chapter|Kapitel|Abschnitt)\b", ln, re.I)):
            candidates.append(ln)
    if candidates:
        return candidates[0]
    for raw in text_lines[:8]:
        ln = clean_text(raw)
        if ln and len(ln) <= 75 and not skip.search(ln) and not re.fullmatch(r"[\d\.\-–/ ]+", ln):
            return ln
    return None


def figure_render_key(fig):
    return (fig.get("bbox"), fig.get("source_kind"), fig.get("xref"))


def rerender_figure_asset(doc_path: Path, fig: dict, out_base: Path):
    """Render a selected figure crop (and SVG for vector) from the PDF."""
    doc = fitz.open(str(doc_path))
    try:
        page = doc[fig["page_index"]]
        bbox = fitz.Rect(fig["bbox"])
        kind = fig["source_kind"]
        out_base.parent.mkdir(parents=True, exist_ok=True)
        if kind == "EMBEDDED_RASTER" and fig.get("xref"):
            try:
                ext = doc.extract_image(int(fig["xref"]))
                ext_name = (ext.get("ext") or "png").lower()
                if ext_name == "png":
                    data = ext["image"]
                else:
                    pix = fitz.Pixmap(doc, int(fig["xref"]))
                    data = pix.tobytes("png")
                png_path = out_base.with_suffix(".png")
                png_path.write_bytes(data)
                return {
                    "asset_file": str(png_path.relative_to(ROOT)).replace("\\", "/"),
                    "preview_asset_url": "/archive-preview/" + str(png_path.relative_to(PREPARED_DIR)).replace("\\", "/"),
                    "asset_format": "PNG", "width": int(fig.get("width") or ext.get("width") or 0),
                    "height": int(fig.get("height") or ext.get("height") or 0),
                    "bytes": len(data), "sha256": sha256_bytes(data),
                    "extraction_kind": "EMBEDDED_RASTER",
                }
            except Exception:
                pass
        png_bytes, width, height = render_crop_png(page, bbox, dpi=150)
        png_path = out_base.with_suffix(".png")
        png_path.write_bytes(png_bytes)
        result = {
            "asset_file": str(png_path.relative_to(ROOT)).replace("\\", "/"),
            "preview_asset_url": "/archive-preview/" + str(png_path.relative_to(PREPARED_DIR)).replace("\\", "/"),
            "asset_format": "PNG", "width": width, "height": height,
            "bytes": len(png_bytes), "sha256": sha256_bytes(png_bytes),
            "extraction_kind": "EMBEDDED_VECTOR" if kind == "EMBEDDED_VECTOR" else "RASTER_REGION",
        }
        if kind == "EMBEDDED_VECTOR":
            try:
                svg_text = build_svg_for_bbox(page, bbox)
                svg_path = out_base.with_suffix(".svg")
                svg_path.write_text(svg_text, encoding="utf-8")
                result["vector_asset_file"] = str(svg_path.relative_to(ROOT)).replace("\\", "/")
                result["vector_asset_format"] = "SVG"
            except Exception:
                pass
        return result
    finally:
        doc.close()


def scan_general_document(doc_rec, resolve_models_from_text, parts_by_pn, model_fitments, fitment_key_to_model):
    """Fast figure scan for one non-IPL PDF. Returns (figures, document_stats)."""
    path = doc_rec["path"]
    doc = fitz.open(str(path))
    doc_models = []
    seen_model_ids = set()
    # resolve from model labels (DB-derived)
    labels = " , ".join(doc_rec.get("model_labels", []))
    for raw in re.split(r"[,;/|]| und | and ", labels):
        raw = clean_text(raw)
        if not raw:
            continue
        for m in resolve_models_from_text(raw):
            if m["id"] not in seen_model_ids:
                seen_model_ids.add(m["id"]); doc_models.append(m)
    if not doc_models:
        for m in resolve_models_from_text(doc_rec["file_name"]):
            if m["id"] not in seen_model_ids:
                seen_model_ids.add(m["id"]); doc_models.append(m)
    # store fitment key on model
    for m in doc_models:
        keys = [m["id"], m["id"].removeprefix("stihl_"), m.get("slug", "").replace("-", "_")]
        m["_fitment_key"] = next((k for k in keys if k in fitment_key_to_model), None)
    doc_rec["models_resolved"] = [
        {"model_id": m["id"], "model_slug": m["slug"], "model_name": m["model_name"]} for m in doc_models
    ]
    figures = []
    pages_scanned = 0
    page_stats = []
    doc_type = doc_rec["doc_type"]
    for page_index in range(len(doc)):
        try:
            page = doc[page_index]
        except Exception:
            continue
        pages_scanned += 1
        page_no = page_index + 1
        try:
            text = page.get_text("text") or ""
        except Exception:
            text = ""
        text_lines = [l for l in text.splitlines() if l.strip()]
        low_text = text.lower()
        # page-level model narrowing
        page_models = doc_models
        if len(doc_models) > 1:
            narrowed = [m for m in doc_models if re.search(rf"(?<![a-z0-9]){re.escape(m['model_name'].lower())}(?![a-z0-9])", low_text)]
            if narrowed:
                page_models = narrowed
        matched_parts = []
        matched_positions = []
        seen_parts = set()
        for pn in extract_part_numbers(text):
            for m in page_models:
                fk = m.get("_fitment_key")
                fit_rows = model_fitments.get(m["id"], {}).get(pn, []) if fk else []
                if not fit_rows:
                    continue
                if pn in seen_parts:
                    continue
                seen_parts.add(pn)
                fit = fit_rows[0]
                matched_parts.append({
                    "part_number": pn,
                    "part_number_display": pn_display(pn),
                    "part_name": (parts_by_pn.get(pn) or {}).get("part_name_normalized") or (parts_by_pn.get(pn) or {}).get("part_name") or "",
                    "model_id": m["id"],
                    "catalog_position": fit.get("diagram_position") or None,
                    "catalog_section_key": fit.get("section_key") or "general_unresolved",
                    "fitment_proven": True,
                })
                if len(matched_parts) >= 20:
                    break
            if len(matched_parts) >= 20:
                break
        has_tech_text = bool(TECH_KEYWORDS.search(text))
        strong_tech = bool(STRONG_TECH_KEYWORDS.search(text))
        is_parts_table = bool(re.search(r"(Ref\.\s*ID|Ссылка\s*№|Part\s+Number.*Qty|Код\s+артикула)", text))
        is_illustration_heading = bool(re.search(r"(Illustration|Иллюстрация)", text)) and is_parts_table
        heading = detect_heading(page, text_lines)
        # figures: vector clusters
        try:
            clusters = vector_cluster_bbox_only(page, min_area=1800.0, min_paths=2)
        except Exception:
            clusters = []
        page_figures = []
        seen_bbox = set()
        for cluster in clusters[:6]:
            bbox = cluster["bbox"]
            key = (round(bbox.x0, 1), round(bbox.y0, 1), round(bbox.x1, 1), round(bbox.y1, 1))
            if key in seen_bbox:
                continue
            seen_bbox.add(key)
            page_figures.append({
                "bbox": [round(bbox.x0, 2), round(bbox.y0, 2), round(bbox.x1, 2), round(bbox.y1, 2)],
                "source_kind": "EMBEDDED_VECTOR",
                "vector_path_count": cluster["path_count"],
                "xref": None,
                "width": int(round(bbox.width * 2)), "height": int(round(bbox.height * 2)),
            })
        # figures: embedded raster images
        try:
            img_infos = page.get_image_info(xrefs=True) or []
        except Exception:
            img_infos = []
        seen_xrefs = set()
        for info in img_infos:
            xref = info.get("xref")
            w, h = int(info.get("width") or 0), int(info.get("height") or 0)
            if not xref or xref in seen_xrefs or w < 180 or h < 140:
                continue
            bbox = info.get("bbox")
            if not bbox:
                continue
            br = fitz.Rect(bbox)
            if br.is_empty or br.width < 30 or br.height < 30:
                continue
            seen_xrefs.add(xref)
            key = (round(br.x0, 1), round(br.y0, 1), round(br.x1, 1), round(br.y1, 1))
            if key in seen_bbox:
                continue
            seen_bbox.add(key)
            page_figures.append({
                "bbox": [round(br.x0, 2), round(br.y0, 2), round(br.x1, 2), round(br.y1, 2)],
                "source_kind": "EMBEDDED_RASTER",
                "vector_path_count": 0,
                "xref": int(xref),
                "width": w, "height": h,
            })
        for fig in page_figures:
            # classify
            if is_illustration_heading and "ILLUSTRATED_PARTS_LIST" in doc_type:
                classification = "EXPLODED_VIEW"
                basis = "ILLUSTRATION_HEADING_WITH_PARTS_TABLE"
            elif doc_type in ("SERVICE_MANUAL", "TECHNICAL_INFORMATION"):
                if page_no <= 1 and not matched_parts and not strong_tech:
                    classification = "GENERAL_ILLUSTRATION"
                    basis = "DOCUMENT_COVER_OR_INTRO_WITHOUT_TECHNICAL_CONTENT"
                elif matched_parts or has_tech_text or strong_tech:
                    classification = "TECHNICAL_DETAIL_DRAWING"
                    basis = "SERVICE_TECHNICAL_PAGE_TEXT"
                else:
                    classification = "GENERAL_ILLUSTRATION"
                    basis = "SERVICE_PAGE_WITHOUT_TECHNICAL_MARKERS"
            else:  # instruction manuals
                if strong_tech and (matched_parts or len(TECH_KEYWORDS.findall(text)) >= 2):
                    classification = "TECHNICAL_DETAIL_DRAWING"
                    basis = "INSTRUCTION_MANUAL_TECHNICAL_PAGE_WITH_STRONG_MARKERS"
                elif matched_parts and has_tech_text:
                    classification = "TECHNICAL_DETAIL_DRAWING"
                    basis = "INSTRUCTION_MANUAL_WITH_PROVEN_PART_NUMBERS_AND_TECHNICAL_TEXT"
                else:
                    classification = "GENERAL_ILLUSTRATION"
                    basis = "INSTRUCTION_MANUAL_OPERATION_SAFETY_OR_OVERVIEW"
            fig_id = f"ux3b-fig-{doc_rec['sha256'][:8]}-p{page_no}-{len(figures) + 1}"
            linked = bool(
                page_models
                and (matched_parts or classification == "EXPLODED_VIEW")
                and classification in ("EXPLODED_VIEW", "TECHNICAL_DETAIL_DRAWING")
            )
            fig.update({
                "drawing_id": fig_id,
                "classification": classification,
                "classification_basis": basis,
                "page": page_no,
                "page_index": page_index,
                "machine_group": heading,
                "machine_group_key": slugify(heading, "unstuctured") if heading else None,
                "models": [
                    {"model_id": m["id"], "model_slug": m["slug"], "model_name": m["model_name"]} for m in page_models
                ],
                "linked": linked,
                "linked_part_numbers": [p["part_number"] for p in matched_parts],
                "proven_part_bindings": matched_parts if classification in ("EXPLODED_VIEW", "TECHNICAL_DETAIL_DRAWING") else [],
                "proven_part_count": len(matched_parts),
                "prepared": False,
                "source_document": {
                    "document_id": doc_rec["document_id"],
                    "file_name": doc_rec["file_name"],
                    "sha256": doc_rec["sha256"],
                    "page": page_no,
                    "collection": sorted(doc_rec["collections"])[0],
                    "document_type": doc_type,
                },
            })
            figures.append(fig)
        if page_figures:
            page_stats.append({"page": page_no, "figures": len(page_figures), "matched_parts": len(matched_parts), "heading": heading})
    doc.close()
    stats = {
        "document_id": doc_rec["document_id"],
        "file_name": doc_rec["file_name"],
        "collection": sorted(doc_rec["collections"]),
        "document_type": doc_type,
        "pages": pages_scanned,
        "models": [m["model_name"] for m in doc_models],
        "figures": len(figures),
    }
    return figures, stats


# ---------------------------------------------------------------------------
# Selection & register assembly
# ---------------------------------------------------------------------------

def select_technical_for_preparation(figures, max_total=600, per_model_first=1, per_model_second=2):
    candidates = [
        f for f in figures
        if f.get("classification") == "TECHNICAL_DETAIL_DRAWING"
        and f.get("models") and f.get("machine_group")
        and f.get("proven_part_count", 0) > 0
    ]
    # group by model
    by_model = collections.defaultdict(list)
    for f in candidates:
        for m in f["models"]:
            by_model[m["model_id"]].append(f)
    selected = {}
    per_model_count = collections.Counter()

    def priority(f):
        doc_rank = 0 if f["source_document"]["document_type"] in ("SERVICE_MANUAL", "TECHNICAL_INFORMATION") else 1
        return (doc_rank, -f.get("proven_part_count", 0), f.get("page", 0))

    # First pass: ensure every suitable model with linked technical figures gets prepared assets
    for model_id in sorted(by_model):
        for f in sorted(by_model[model_id], key=priority):
            if selected.get(f["drawing_id"]):
                continue
            # avoid same document page for the same model (one figure per page)
            selected[f["drawing_id"]] = f
            per_model_count[model_id] += 1
            break
    # Second pass: fill up to per_model_second per model
    for round_no in range(per_model_second - per_model_first):
        for model_id in sorted(by_model):
            if per_model_count[model_id] >= per_model_second:
                continue
            for f in sorted(by_model[model_id], key=priority):
                if selected.get(f["drawing_id"]):
                    continue
                if len(selected) >= max_total:
                    break
                selected[f["drawing_id"]] = f
                per_model_count[model_id] += 1
                break
        if len(selected) >= max_total:
            break
    return list(selected.values())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-assets", action="store_true", help="scan only; do not render local technical assets")
    parser.add_argument("--max-technical-assets", type=int, default=600)
    parser.add_argument("--ocr", action="store_true", default=bool(os.environ.get("UX3B_ENABLE_OCR")), help="enable OCR helper for raster IPL callouts")
    args = parser.parse_args()

    t0 = time.time()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    PREPARED_DIR.mkdir(parents=True, exist_ok=True)
    print("[ux3b] loading catalog, models and fitments...", flush=True)
    database, parts_by_pn, models, fitment_key_to_model, resolve_model_name, resolve_models_from_text = load_catalog_and_models()
    model_fitments = load_fitments(parts_by_pn, fitment_key_to_model)

    rights_register = load_json(RIGHTS_REGISTER_PATH)
    existing_allowed = [
        d for d in rights_register.get("drawings", [])
        if d.get("publication_status") == "PUBLICATION_ALLOWED" and d.get("permission_reference")
    ]
    print(f"[ux3b] existing rights register: {len(rights_register.get('drawings', []))} drawings, {len(existing_allowed)} publication-allowed", flush=True)

    print("[ux3b] discovering local archive PDFs...", flush=True)
    docs = discover_documents()
    print(f"[ux3b] unique PDFs: {len(docs)} (scan {time.time() - t0:.1f}s)", flush=True)

    # map doc records: model resolution via DB metadata + filename
    for rec in docs.values():
        labels = " , ".join(rec.get("model_labels", []))
        resolved = []
        seen = set()
        for raw in re.split(r"[,;/|]| und | and ", labels):
            raw = clean_text(raw)
            if not raw:
                continue
            for m in resolve_models_from_text(raw):
                if m["id"] not in seen:
                    seen.add(m["id"]); resolved.append(m)
        if not resolved:
            for m in resolve_models_from_text(rec["file_name"]):
                if m["id"] not in seen:
                    seen.add(m["id"]); resolved.append(m)
        rec["models_resolved"] = resolved

    all_drawings = []
    all_figures_technical_general = []
    ipl_docs = [r for r in docs.values() if r["doc_type"] == "ILLUSTRATED_PARTS_LIST"]
    other_docs = [r for r in docs.values() if r["doc_type"] != "ILLUSTRATED_PARTS_LIST"]

    # Pass 1: IPLs
    print(f"[ux3b] processing {len(ipl_docs)} IPL PDFs...", flush=True)
    if not args.ocr:
        print("[ux3b] OCR disabled (set UX3B_ENABLE_OCR=1 or pass --ocr to enable raster callout OCR)", flush=True)
    # OCR helper needs env flag; if args.ocr, inject env so run_ocr_helper works
    if args.ocr:
        os.environ["UX3B_OCR_ENABLED"] = "1"
    for rec in ipl_docs:
        try:
            doc = fitz.open(str(rec["path"]))
        except Exception as exc:
            print(f"  [ipl] open failed {rec['file_name']}: {exc}", flush=True)
            continue
        try:
            drawings = parse_ipl_publication(doc, rec, resolve_models_from_text, parts_by_pn, model_fitments)
            all_drawings.extend(drawings)
            print(f"  [ipl] {rec['file_name']}: {len(drawings)} exploded views", flush=True)
        finally:
            doc.close()

    # Patch OCR callouts for existing raster IPL assets when OCR is re-enabled:
    # run_ocr_helper is called during parse above; if OCR was disabled the drawings
    # have part bindings but no raster hotspots. A rerun with --ocr fills them.

    # Pass 2: scan all non-IPL docs
    print(f"[ux3b] scanning {len(other_docs)} service/instruction/TI PDFs...", flush=True)
    doc_stats = []
    scanned_pages = 0
    for idx, rec in enumerate(other_docs):
        try:
            figures, stats = scan_general_document(rec, resolve_models_from_text, parts_by_pn, model_fitments, fitment_key_to_model)
        except Exception as exc:
            print(f"  [scan] failed {rec['file_name']}: {exc}", flush=True)
            doc_stats.append({"document_id": rec["document_id"], "file_name": rec["file_name"], "error": str(exc)})
            continue
        all_figures_technical_general.extend(figures)
        doc_stats.append(stats)
        scanned_pages += stats.get("pages", 0)
        rec["pages_scanned"] = stats.get("pages", 0)
        if idx % 25 == 0 or idx == len(other_docs) - 1:
            print(f"  [scan] {idx + 1}/{len(other_docs)} docs, figures so far: {len(all_figures_technical_general)}, t={time.time() - t0:.1f}s", flush=True)

    # re-open IPL docs to count pages
    ipl_pages = 0
    for rec in ipl_docs:
        try:
            with fitz.open(str(rec["path"])) as d:
                rec["pages_scanned"] = len(d)
                ipl_pages += len(d)
        except Exception:
            rec["pages_scanned"] = 0

    # Select technical drawings for local asset preparation
    selected_technical = [] if args.skip_assets else select_technical_for_preparation(
        all_figures_technical_general, max_total=args.max_technical_assets
    )
    print(f"[ux3b] selected {len(selected_technical)} technical detail drawings for local preparation", flush=True)
    tech_asset_folder = PREPARED_DIR / "technical"
    tech_asset_folder.mkdir(parents=True, exist_ok=True)
    prepared_ok = 0
    skipped_prepare = 0
    if selected_technical and not args.skip_assets:
        by_doc = collections.defaultdict(list)
        for f in selected_technical:
            by_doc[f["source_document"]["document_id"]].append(f)
        doc_by_id = {r["document_id"]: r for r in docs.values()}
        for did, figs in by_doc.items():
            rec = doc_by_id.get(did)
            if not rec:
                continue
            for f in figs:
                out_base = tech_asset_folder / f"{f['drawing_id']}.png"
                try:
                    asset = rerender_figure_asset(rec["path"], f, out_base)
                except Exception as exc:
                    skipped_prepare += 1
                    f["prepare_error"] = str(exc)[:160]
                    continue
                f["prepared"] = True
                f["extraction"] = asset
                f["preview_asset_url"] = asset["preview_asset_url"]
                prepared_ok += 1
            print(f"  [prepare] {rec['file_name']}: {len(figs)} assets (total ok {prepared_ok})", flush=True)

    # Attach rights to technical figures and build candidates register
    for f in all_figures_technical_general:
        if not f.get("prepared"):
            continue
        f["source_id"] = "local_stihl_archive"
        f["rights"] = {
            "rights_holder": "ANDREAS STIHL AG & Co. KG",
            "publication_status": "PUBLICATION_RESTRICTED",
            "permission_status": "NOT_REQUESTED",
            "reuse_decision": "LOCAL_PREPARATION_ONLY",
            "permission_reference": None,
            "published": False,
        }
        f["variant_scope"] = {
            "variant_key": None,
            "variant_label": "Base model",
            "variant_basis": "Document/model metadata; no variant-specific publication without proven variant binding",
        }
        f["catalog_section_keys"] = sorted({b.get("catalog_section_key") for b in f.get("proven_part_bindings", []) if b.get("catalog_section_key")})
        f["hotspot_count"] = 0
        f["hotspots"] = []
        f["hotspot_note"] = "Technical detail drawing: no invented hotspots; viewer shows verified catalog part list and zoom controls."

    # candidate drawings = all exploded views + all prepared technical detail drawings
    candidate_drawings = []
    for d in all_drawings:
        candidate_drawings.append(d)
    for f in all_figures_technical_general:
        if f.get("prepared") and f.get("classification") == "TECHNICAL_DETAIL_DRAWING":
            # remove internal fields not needed in register
            item = {k: v for k, v in f.items() if k not in ("page_index", "bbox", "xref", "vector_path_count", "linked")}
            candidate_drawings.append(item)

    # Metrics
    figs_by_class = collections.Counter()
    figs_by_kind = collections.Counter()
    linked_by_class = collections.Counter()
    models_linked = set()
    models_prepared = set()
    models_linked_all = set()
    machine_groups_linked = set()
    linked_part_numbers = set()
    variants_linked = set()
    for f in all_figures_technical_general:
        cls = f.get("classification")
        figs_by_class[cls] += 1
        figs_by_kind[(cls, f.get("source_kind"))] += 1
        if f.get("linked"):
            linked_by_class[cls] += 1
            for m in f.get("models", []):
                models_linked_all.add(m["model_id"])
            if f.get("machine_group"):
                machine_groups_linked.add(f["machine_group"])
            for p in f.get("linked_part_numbers", []):
                linked_part_numbers.add(p)
        if f.get("prepared"):
            for m in f.get("models", []):
                models_prepared.add(m["model_id"])
    exploded_count = 0
    exploded_linked = 0
    exploded_prepared = 0
    for d in all_drawings:
        exploded_count += 1
        figs_by_class["EXPLODED_VIEW"] += 1
        figs_by_kind[("EXPLODED_VIEW", d["extraction"].get("extraction_kind"))] += 1
        if d.get("part_binding_count", 0) > 0 and d.get("models"):
            exploded_linked += 1
            linked_by_class["EXPLODED_VIEW"] += 1
            for m in d.get("models", []):
                models_linked_all.add(m["model_id"])
            machine_groups_linked.add(d.get("machine_group_nl") or d.get("machine_group") or "")
            for b in d.get("proven_part_bindings", []):
                linked_part_numbers.add(b["part_number"])
        if d.get("prepared"):
            exploded_prepared += 1
            for m in d.get("models", []):
                models_prepared.add(m["model_id"])
    total_figures = len(all_drawings) + len(all_figures_technical_general)
    total_linked = exploded_linked + linked_by_class["TECHNICAL_DETAIL_DRAWING"] + linked_by_class["GENERAL_ILLUSTRATION"]
    total_prepared = exploded_prepared + prepared_ok
    published = sum(1 for d in candidate_drawings if d.get("rights", {}).get("published"))
    # Also respect any existing PUBLICATION_ALLOWED in existing rights register
    published_existing_allowed = len(existing_allowed)

    # model fitment keys for reporting
    model_report = []
    models_by_id = {m["id"]: m for m in models}
    for mid in sorted(models_prepared | models_linked_all):
        m = models_by_id.get(mid, {"id": mid, "slug": mid, "model_name": mid})
        model_report.append({
            "model_id": mid,
            "model_slug": m.get("slug"),
            "model_name": m.get("model_name"),
            "linked_drawings": any(mid in {mm["model_id"] for mm in d.get("models", [])} for d in all_drawings) or any(mid in {mm["model_id"] for mm in f.get("models", [])} for f in all_figures_technical_general if f.get("linked")),
            "prepared_drawings": mid in models_prepared,
        })

    sources = {
        "local_stihl_archive": {
            "id": "local_stihl_archive",
            "name": "Lokale STIHL-documentatiearchieven (workstation + knowledge bank)",
            "source_type": "LOCAL_OFFICIAL_DOCUMENT_ARCHIVE",
            "rights_holder": "ANDREAS STIHL AG & Co. KG",
            "rights_basis": "STIHL/service documentation: 'Online version - not for reprint', internal service use; no written publication permission recorded.",
            "publication_status": "PUBLICATION_RESTRICTED",
            "permission_status": "NOT_REQUESTED",
            "reuse_decision": "LOCAL_PREPARATION_ONLY",
            "permission_reference": None,
            "documents_scanned": len(docs),
            "collections": {
                "LOCAL_SERVICE_MANUALS": sum(1 for r in docs.values() if "LOCAL_SERVICE_MANUALS" in r["collections"]),
                "LOCAL_SCS_LIBRARY": sum(1 for r in docs.values() if "LOCAL_SCS_LIBRARY" in r["collections"]),
                "LOCAL_STIHL_ARCHIVE": sum(1 for r in docs.values() if "LOCAL_STIHL_ARCHIVE" in r["collections"]),
                "KNOWLEDGE_BANK_ARCHIVE": sum(1 for r in docs.values() if "KNOWLEDGE_BANK_ARCHIVE" in r["collections"]),
            },
            "knowledge_bank": {
                "root": "C:/Users/GelliusSnippe/.agents/stihl-knowledge-bank",
                "databases_used": ["stihl_manuel_service_documentation.db", "stihl_local_library.db"],
                "zip_archives_indexed": 8,
                "note": "PDFs in knowledge-bank archive ZIPs match the extracted archive downloads and workstation roots; SHA-256 deduped.",
            },
        }
    }

    register = {
        "schema_version": "ux3b-archive-diagram-candidates-v1",
        "generated_at": now_iso(),
        "status": "PREPARED_LOCAL_ONLY",
        "policy": {
            "public_artwork_published": published,
            "existing_publication_allowed_source_drawings": published_existing_allowed,
            "rights_rule": "No archive image is marked PUBLICATION_ALLOWED. All extracted artwork keeps publication_status PUBLICATION_RESTRICTED, permission_status NOT_REQUESTED and published=false. Rendering in the interactive viewer is only possible in explicit local preview mode (UX3B_LOCAL_ARCHIVE_PREVIEW=1) or after a recorded permission is added to data/diagram_rights_register.json.",
            "no_hotlinks": True,
            "no_invented_geometry": True,
            "hotspot_coordinate_basis": ["PDF_TEXT_CALLOUT", "OCR_CALLOUT_DIGIT"],
            "variant_scope_strict": True,
            "fitment_rule": "Every part binding requires a proven catalog fitment for the exact model.",
        },
        "sources": sources,
        "documents": {
            "unique_pdfs_scanned": len(docs),
            "pages_scanned": scanned_pages + ipl_pages,
            "ipl_documents": ipl_pages and len(ipl_docs) or len(ipl_docs),
            "by_type": dict(collections.Counter(r["doc_type"] for r in docs.values())),
            "by_collection": {
                "LOCAL_SERVICE_MANUALS": sum(1 for r in docs.values() if "LOCAL_SERVICE_MANUALS" in r["collections"]),
                "LOCAL_SCS_LIBRARY": sum(1 for r in docs.values() if "LOCAL_SCS_LIBRARY" in r["collections"]),
                "LOCAL_STIHL_ARCHIVE": sum(1 for r in docs.values() if "LOCAL_STIHL_ARCHIVE" in r["collections"]),
                "KNOWLEDGE_BANK_ARCHIVE": sum(1 for r in docs.values() if "KNOWLEDGE_BANK_ARCHIVE" in r["collections"]),
            },
            "ipl_document_files": [r["file_name"] for r in ipl_docs],
            "document_index": sorted([
                {
                    "document_id": r["document_id"],
                    "file_name": r["file_name"],
                    "sha256": r["sha256"],
                    "document_type": r["doc_type"],
                    "collections": sorted(r["collections"]),
                    "pages": r.get("pages_scanned", 0),
                    "models": [m["model_name"] for m in r.get("models_resolved", [])],
                } for r in docs.values()
            ], key=lambda x: x["file_name"]),
        },
        "metrics": {
            "images_extracted": total_figures,
            "images_extracted_breakdown": {
                "exploded_views": figs_by_class["EXPLODED_VIEW"],
                "technical_detail_drawings": figs_by_class["TECHNICAL_DETAIL_DRAWING"],
                "general_illustrations": figs_by_class["GENERAL_ILLUSTRATION"],
                "embedded_vector_illustrations": sum(v for (cls, kind), v in figs_by_kind.items() if kind == "EMBEDDED_VECTOR"),
                "embedded_raster_illustrations": sum(v for (cls, kind), v in figs_by_kind.items() if kind == "EMBEDDED_RASTER"),
            },
            "images_linked_to_model_group_and_proven_parts": total_linked,
            "images_linked_breakdown": {
                "exploded_views": exploded_linked,
                "technical_detail_drawings": linked_by_class["TECHNICAL_DETAIL_DRAWING"],
                "general_illustrations": linked_by_class["GENERAL_ILLUSTRATION"],
            },
            "images_prepared_local_only": total_prepared,
            "images_prepared_breakdown": {
                "exploded_views": exploded_prepared,
                "technical_detail_drawings": prepared_ok,
            },
            "images_published": published,
            "images_prepared_not_published": total_prepared - published,
            "unique_proven_part_numbers_linked": len(linked_part_numbers),
            "unique_models_with_linked_drawings": len(models_linked_all),
            "unique_models_with_prepared_drawings": len(models_prepared),
            "unique_machine_groups_linked": len([g for g in machine_groups_linked if g]),
            "documents_failed_to_open": sum(1 for st in doc_stats if st.get("error")),
            "documents_successfully_scanned": len(docs) - sum(1 for st in doc_stats if st.get("error")),
            "hotspots_total": sum(d.get("hotspot_count", 0) for d in all_drawings),
            "ipl_part_bindings_total": sum(d.get("part_binding_count", 0) for d in all_drawings),
            "ipl_variant_only_rows": sum(d.get("variant_only_row_count", 0) for d in all_drawings),
            "extraction_kinds": {f"{cls}:{kind}": count for (cls, kind), count in sorted(figs_by_kind.items(), key=lambda kv: str(kv[0]))},
        },
        "model_coverage": model_report,
        "drawings": candidate_drawings,
        "recovery_notes": [
            "All candidate artwork is real extracted content from local STIHL/service PDFs; no generic pictograms were substituted.",
            "EXPLODED_VIEW drawings come from three local STIHL illustrated parts lists (MS 210/230/250, MS 341, MS 180) with numbered callouts and part tables.",
            "Raster IPL callouts (MS 341, MS 180) use OCR-confirmed digits; vector IPL callouts (MS 210/230/250) use PDF text callout positions.",
            "Technical detail drawings are linked to model and proven catalog part numbers found on the same page; no hotspot positions are invented for them.",
            "Archive variant rows marked for MS 341-Z are recorded but not bound to the base MS 341 model.",
        ],
    }

    CANDIDATES_PATH.write_text(json.dumps(register, ensure_ascii=False, indent=2), encoding="utf-8")

    report = {
        "generated_at": register["generated_at"],
        "duration_seconds": round(time.time() - t0, 1),
        "metrics": register["metrics"],
        "documents": {k: v for k, v in register["documents"].items() if k != "document_index"},
        "prepared_assets": {
            "exploded": [
                {"drawing_id": d["drawing_id"], "file": d["extraction"].get("asset_file"), "vector_file": d["extraction"].get("vector_asset_file"), "width": d["extraction"].get("width"), "height": d["extraction"].get("height"), "hotspots": d.get("hotspot_count", 0)}
                for d in all_drawings
            ],
            "technical": [
                {"drawing_id": f["drawing_id"], "file": f.get("extraction", {}).get("asset_file"), "vector_file": f.get("extraction", {}).get("vector_asset_file"), "models": [m["model_name"] for m in f.get("models", [])], "parts": f.get("proven_part_count", 0)}
                for f in all_figures_technical_general if f.get("prepared")
            ],
        },
        "document_scan_stats": doc_stats,
        "errors": [s for s in doc_stats if s.get("error")],
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("[ux3b] DONE", json.dumps(register["metrics"], ensure_ascii=False), flush=True)
    print(f"[ux3b] wrote {CANDIDATES_PATH} and {REPORT_PATH} in {time.time() - t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
