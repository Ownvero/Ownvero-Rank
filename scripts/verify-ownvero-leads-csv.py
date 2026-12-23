#!/usr/bin/env python3
"""Verify an Ownvero Rank Ownvero Leads export with Ownvero Leads's own CSV importer.

Usage: python3 -I scripts/verify-ownvero-leads-csv.py <ownvero-rank-export.csv> <path-to-Ownvero-Leads-checkout>

Loads `contact_data.csv_rows` from a read-only Ownvero Leads checkout (Ownvero/Ownvero-Leads) and
prints the parsed rows as JSON. Exits non-zero if Ownvero Leads rejects the file.
"""
import importlib.util
import json
import sys


def main() -> int:
    csv_path, repo = sys.argv[1], sys.argv[2]
    spec = importlib.util.spec_from_file_location("ownvero_leads_contact_data", f"{repo}/contact_data.py")
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, repo)  # contact_data imports sibling Ownvero Leads modules
    spec.loader.exec_module(module)
    with open(csv_path, encoding="utf-8") as handle:
        rows = module.csv_rows(handle.read())
    keep = ("company", "website", "source_url", "relationship", "relationship_status", "permitted_use", "observed", "source_ids")
    print(json.dumps({"accepted_rows": len(rows), "rows": [{k: r.get(k) for k in keep} for r in rows]}, indent=2, default=str))
    return 0 if rows else 1


if __name__ == "__main__":
    sys.exit(main())
