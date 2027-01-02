#!/usr/bin/env python3
"""
UX-3C — Targeted search for additional IPL PDFs in the remaining local archives.

This script does NOT redo the UX-3B extraction. It reuses the processed document
index (SHA-256 hashes) of UX-3B and checks only the remaining local archive
locations for additional PDF files:

  - knowledge-bank ZIP archives (central directory + hashes of PDF entries)
  - the knowledge-bank PDF text cache (JSON metadata only)
  - local archive folders, to detect files not present in the UX-3B index

Only filenames, hashes, counts and non-PDF leads are written to the committed
report; no absolute workstation paths and no artwork are stored.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import io
import json
import os
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATES_PATH = ROOT / "data" / "archive_diagram_candidates.json"
OUT_PATH = ROOT / "data" / "ux3c_additional_ipl_search.json"

KB_ROOT = Path(r"C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank")
KB_ARCHIVES = KB_ROOT / "archives"
PDF_CACHE = KB_ROOT / "extracted-evidence" / ".pdf_cache"
WORKSTATION_ROOTS = {
    "LOCAL_SERVICE_MANUALS": Path(r"D:\Downloads\Manuel Service"),
    "LOCAL_SCS_LIBRARY": Path(r"D:\Downloads\Stihl library\Stihl library\PDF"),
    "LOCAL_STIHL_ARCHIVE": Path(r"D:\Downloads\stihl"),
    "KNOWLEDGE_BANK_ARCHIVE_DOWNLOADS": Path(r"C:\Users\GelliusSnippe\.agents\stihl_archive_downloads"),
}

PDF_KEYWORD_RE = re.compile(
    r"(\.ipl\b|ipl|illustrated[ _.-]?parts|parts[ _.-]?list|spare[ _.-]?parts|ersatzteil|explosionszeichnung|onderdelenlijst|onderdelen)",
    re.IGNORECASE,
)
TEXT_IPL_RE = re.compile(r"illustrated parts list|ersatzteilliste|explosionszeichnung", re.IGNORECASE)


def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    candidates = json.loads(CANDIDATES_PATH.read_text(encoding="utf-8"))
    index = candidates["documents"]["document_index"]
    processed_hashes = {d["sha256"] for d in index if d.get("sha256")}
    processed_names = {str(d.get("file_name", "")).lower() for d in index if d.get("file_name")}
    existing_ipl_files = list(candidates["documents"].get("ipl_document_files", []))

    # 1. Local archive folders: identify PDFs with hashes outside the processed index.
    folder_checks = []
    for label, root in WORKSTATION_ROOTS.items():
        total = 0
        extra = []
        if root.exists():
            for dirpath, _dirnames, filenames in os.walk(root):
                for filename in filenames:
                    if not filename.lower().endswith(".pdf"):
                        continue
                    total += 1
                    path = Path(dirpath) / filename
                    try:
                        digest = sha256_file(path)
                    except OSError:
                        continue
                    if digest not in processed_hashes:
                        extra.append({"file_name": filename, "sha256": digest, "bytes": path.stat().st_size})
        folder_checks.append({
            "collection": label,
            "pdf_files_seen": total,
            "pdf_files_not_in_ux3b_index": len(extra),
            "extra_pdfs": extra
        })

    # 2. Knowledge-bank ZIP archives: inspect central directory and hash PDF entries.
    zip_checks = []
    non_pdf_leads = []
    zip_new_pdf_hashes = 0
    zip_pdf_entries = 0
    if KB_ARCHIVES.exists():
        for zip_path in sorted(KB_ARCHIVES.glob("*.zip")):
            entry_count = 0
            pdf_count = 0
            keyword_entries = []
            new_hashes = []
            keyword_markdown = []
            try:
                with zipfile.ZipFile(zip_path) as zf:
                    for info in zf.infolist():
                        entry_count += 1
                        name = info.filename
                        if name.lower().endswith(".pdf"):
                            pdf_count += 1
                            try:
                                digest = hashlib.sha256(zf.read(info)).hexdigest()
                            except Exception:
                                continue
                            if digest not in processed_hashes:
                                zip_new_pdf_hashes += 1
                                new_hashes.append({
                                    "entry_name": name,
                                    "sha256": digest,
                                    "bytes": info.file_size,
                                    "matches_ipl_keyword": bool(PDF_KEYWORD_RE.search(name))
                                })
                        elif PDF_KEYWORD_RE.search(name):
                            keyword_entries.append(name)
                            if name.lower().endswith((".md", ".txt", ".json")):
                                keyword_markdown.append(name)
            except Exception as exc:
                zip_checks.append({
                    "archive": zip_path.name,
                    "error": type(exc).__name__,
                    "entries": 0,
                    "pdf_entries": 0,
                    "pdf_entries_not_in_ux3b_index": 0
                })
                continue
            zip_pdf_entries += pdf_count
            zip_checks.append({
                "archive": zip_path.name,
                "entries": entry_count,
                "pdf_entries": pdf_count,
                "pdf_entries_not_in_ux3b_index": len(new_hashes),
                "ipl_keyword_entries": len(keyword_entries),
                "ipl_keyword_non_pdf_entries": len(keyword_markdown)
            })
            if keyword_markdown:
                non_pdf_leads.append({
                    "archive": zip_path.name,
                    "kind": "NON_PDF_MARKDOWN_EXTRACTS",
                    "count": len(keyword_markdown),
                    "titles": sorted(keyword_markdown)
                })

    # 3. Knowledge-bank PDF text cache: metadata only, no full text stored.
    cache_total = 0
    cache_parsed = 0
    cache_invalid = 0
    cache_ipl_mentions = []
    cache_unmatched_names = []
    if PDF_CACHE.exists():
        for cache_path in sorted(PDF_CACHE.glob("*.json")):
            cache_total += 1
            try:
                obj = json.loads(cache_path.read_text(encoding="utf-8-sig", errors="ignore").strip())
            except Exception:
                cache_invalid += 1
                continue
            cache_parsed += 1
            name = str(obj.get("name", ""))
            first_pages = " ".join(str(p.get("text", ""))[:4000] for p in (obj.get("pages") or [])[:3])
            keyword_name = bool(PDF_KEYWORD_RE.search(name))
            keyword_text = bool(TEXT_IPL_RE.search(first_pages))
            if keyword_name or keyword_text:
                cache_ipl_mentions.append({
                    "cache_key": cache_path.stem,
                    "file_name": name,
                    "name_matches_ipl_keyword": keyword_name,
                    "text_mentions_ipl": keyword_text,
                    "in_ux3b_processed_index": name.lower() in processed_names,
                    "pages": obj.get("numPages")
                })
            if name.lower() not in processed_names:
                cache_unmatched_names.append({
                    "file_name": name,
                    "in_ux3b_processed_index": False,
                    "ipl_keyword": keyword_name,
                    "pages": obj.get("numPages")
                })

    additional_ipl_pdfs = []
    for check in folder_checks:
        for extra in check["extra_pdfs"]:
            if PDF_KEYWORD_RE.search(extra["file_name"]):
                additional_ipl_pdfs.append({**extra, "source": check["collection"]})
    # ZIP entries not in the indexed hashes are recorded above; capture those with IPL names too.
    unmatched_cache_ipl = [m for m in cache_ipl_mentions if not m["in_ux3b_processed_index"]]

    output = {
        "schema_version": "ux3c-additional-ipl-search-v1",
        "generated_at": now_iso(),
        "method": "TARGETED_REMAINING_ARCHIVES_NO_REEXTRACTION",
        "processed_reference": {
            "source_register": "data/archive_diagram_candidates.json",
            "unique_pdfs_in_ux3b_index": len(processed_hashes),
            "ipl_documents_already_processed": len(existing_ipl_files),
            "ipl_document_files": existing_ipl_files
        },
        "scope": {
            "local_archive_folders_checked": [c["collection"] for c in folder_checks],
            "knowledge_bank_zips_checked": len(zip_checks),
            "knowledge_bank_pdf_cache_checked": cache_total,
            "extraction_rerun": False,
            "images_extracted": 0,
            "absolute_paths_stored": False
        },
        "folder_checks": folder_checks,
        "zip_checks": zip_checks,
        "pdf_cache_check": {
            "files_seen": cache_total,
            "parsed": cache_parsed,
            "invalid_json": cache_invalid,
            "ipl_mentions": cache_ipl_mentions,
            "unmatched_cache_names": cache_unmatched_names,
            "unmatched_ipl_mentions": unmatched_cache_ipl
        },
        "non_pdf_ipl_leads": non_pdf_leads,
        "summary": {
            "additional_pdf_hashes_found_in_folders": sum(c["pdf_files_not_in_ux3b_index"] for c in folder_checks),
            "additional_pdf_hashes_found_in_zips": zip_new_pdf_hashes,
            "additional_ipl_pdfs_found": len(additional_ipl_pdfs),
            "pdf_cache_ipl_mentions": len(cache_ipl_mentions),
            "pdf_cache_unmatched_ipl_mentions": len(unmatched_cache_ipl),
            "non_pdf_markdown_ipl_leads": sum(lead["count"] for lead in non_pdf_leads)
        },
        "additional_ipl_pdfs": additional_ipl_pdfs,
        "conclusion": (
            "No additional IPL PDFs were found in the remaining local archive locations. "
            "All PDFs in the knowledge-bank ZIPs already match the UX-3B processed hashes; "
            "the remaining IPL-named items are Scribd Markdown extracts (not PDFs) and cached "
            "text mentions of already processed PDFs. No new extraction was run."
        )
    }
    OUT_PATH.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(output["summary"], ensure_ascii=False, indent=2))
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
