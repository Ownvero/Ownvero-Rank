#!/usr/bin/env python3
"""Build the third-party licence pack for legal review from the release images.

    python3 -I scripts/legal-inventory.py --out docs/legal \
        --pnpm pnpm-licenses-prod.json --node-license node-LICENSE.txt \
        --image runtime-amd64=ownvero-rank-runtime:amd64 --image web-amd64=ownvero-rank-web:amd64 ...

--pnpm is the output of `pnpm -r licenses list --prod --json --long`, run in a
checkout with dependencies installed: licence texts are read from the package
directories it lists. Each --image is read with `docker run --entrypoint cat
<image> /lib/apk/db/installed`, which records every Alpine package's version,
licence, upstream URL and the aports commit it was built from. Alpine indexes
(main, community) are fetched from dl-cdn.alpinelinux.org to say which aports
repository each package lives in.

Writes dependency-inventory.csv, THIRD-PARTY-NOTICES.txt and
corresponding-source.csv into --out. It reports and does not decide licence
questions: those are for legal review.
"""
import argparse
import csv
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import urllib.request

COPYLEFT = re.compile(r"\b(A?GPL|LGPL|MPL|EPL|CDDL)", re.I)
LICENSE_FILE = re.compile(r"^(licen[cs]e|copying|notice)([.-].*)?$", re.I)


def apk_db(image):
    out = subprocess.run(
        ["docker", "run", "--rm", "--network", "none", "--entrypoint", "cat", image, "/lib/apk/db/installed"],
        check=True, capture_output=True, text=True,
    ).stdout
    meta = subprocess.run(
        ["docker", "run", "--rm", "--network", "none", "--entrypoint", "cat", image, "/etc/alpine-release"],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    pkgs = []
    for block in out.strip().split("\n\n"):
        fields = {}
        for line in block.splitlines():
            if len(line) > 2 and line[1] == ":" and line[0] not in fields:
                fields[line[0]] = line[2:]
        if "P" in fields:
            pkgs.append(fields)
    return meta, pkgs


def alpine_branch(release):
    major, minor = release.split(".")[:2]
    return f"v{major}.{minor}"


_index_cache = {}


def aports_repo(branch, arch, name):
    """Return 'main' or 'community' if the Alpine index for branch/arch has this package."""
    for repo in ("main", "community"):
        key = (branch, repo, arch)
        if key not in _index_cache:
            url = f"https://dl-cdn.alpinelinux.org/alpine/{branch}/{repo}/{arch}/APKINDEX.tar.gz"
            with urllib.request.urlopen(url, timeout=60) as resp:
                data = resp.read()
            with tarfile.open(fileobj=io.BytesIO(data)) as tar:
                text = tar.extractfile("APKINDEX").read().decode()
            names = set(re.findall(r"^P:(.+)$", text, re.M))
            _index_cache[key] = names
        if name in _index_cache[key]:
            return repo
    return None


def license_texts(path):
    texts = []
    try:
        entries = sorted(os.listdir(path))
    except OSError:
        return texts
    for entry in entries:
        full = os.path.join(path, entry)
        if LICENSE_FILE.match(entry) and os.path.isfile(full):
            with open(full, encoding="utf-8", errors="replace") as fh:
                texts.append((entry, fh.read().strip()))
    return texts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--pnpm", required=True)
    ap.add_argument("--node-license", required=True)
    ap.add_argument("--node-version", default="")
    ap.add_argument("--image", action="append", default=[], help="label=image")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    # npm production dependencies
    with open(args.pnpm) as fh:
        by_licence = json.load(fh)
    npm = []
    for licence, entries in by_licence.items():
        for e in entries:
            for version, path in zip(e["versions"], e.get("paths") or [None] * len(e["versions"])):
                npm.append({"name": e["name"], "version": version, "license": licence,
                            "homepage": e.get("homepage") or "", "path": path})
    npm.sort(key=lambda p: (p["name"], p["version"]))

    # OS packages per image
    images = {}
    for spec in args.image:
        label, image = spec.split("=", 1)
        release, pkgs = apk_db(image)
        images[label] = (image, release, pkgs)

    os_rows = {}
    for label, (image, release, pkgs) in images.items():
        for p in pkgs:
            key = (p["P"], p["V"], p.get("c", ""))
            row = os_rows.setdefault(key, {"pkg": p, "release": release, "arch": p.get("A", ""), "images": []})
            row["images"].append(label)

    with open(os.path.join(args.out, "dependency-inventory.csv"), "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["ecosystem", "component", "version", "license", "shipped_in", "upstream", "aports_commit"])
        for p in npm:
            w.writerow(["npm", p["name"], p["version"], p["license"],
                        "runtime image (API, worker, MCP) and/or web bundle", p["homepage"], ""])
        if args.node_version:
            w.writerow(["binary", "node", args.node_version, "MIT (with bundled components, see notices)",
                        ",".join(l for l in images if l.startswith("runtime")), "https://nodejs.org/", ""])
        for (name, version, commit), row in sorted(os_rows.items()):
            p = row["pkg"]
            w.writerow(["alpine", name, version, p.get("L", ""), " ".join(sorted(row["images"])),
                        p.get("U", ""), commit])

    with open(os.path.join(args.out, "corresponding-source.csv"), "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["package", "version", "license", "images", "alpine_release", "source_package",
                    "aports_repository", "aports_commit", "build_recipe"])
        for (name, version, commit), row in sorted(os_rows.items()):
            p = row["pkg"]
            if not COPYLEFT.search(p.get("L", "")):
                continue
            origin = p.get("o", name)
            branch = alpine_branch(row["release"])
            repo = aports_repo(branch, row["arch"], name)
            recipe = (f"https://gitlab.alpinelinux.org/alpine/aports/-/tree/{commit}/{repo}/{origin}"
                      if repo and commit else "not an Alpine package: see its upstream")
            w.writerow([name, version, p.get("L", ""), " ".join(sorted(row["images"])), row["release"],
                        origin, repo or "", commit, recipe])

    missing = []
    with open(os.path.join(args.out, "THIRD-PARTY-NOTICES.txt"), "w") as fh:
        fh.write("Ownvero Rank V2.1 - third-party notices\n")
        fh.write("DRAFT FOR LEGAL REVIEW. Generated by scripts/legal-inventory.py; see docs/legal/README.md.\n\n")
        fh.write("Part 1. npm packages shipped in the runtime image and the web bundle\n")
        fh.write("=" * 72 + "\n\n")
        for p in npm:
            fh.write(f"{p['name']} {p['version']}\nLicense: {p['license']}\n")
            if p["homepage"]:
                fh.write(f"Homepage: {p['homepage']}\n")
            texts = license_texts(p["path"]) if p["path"] else []
            if not texts:
                missing.append(f"{p['name']}@{p['version']}")
                fh.write("No licence file ships in this package; the licence is declared in its package.json.\n")
            for entry, text in texts:
                fh.write(f"\n--- {entry} ---\n{text}\n")
            fh.write("\n" + "-" * 72 + "\n\n")
        fh.write("Part 2. Node.js runtime\n" + "=" * 72 + "\n\n")
        with open(args.node_license, encoding="utf-8") as nl:
            fh.write(nl.read().strip() + "\n\n")
        fh.write("Part 3. Operating-system packages in the container images\n" + "=" * 72 + "\n\n")
        fh.write("Licence texts for these packages are in their source, listed with the build recipe in\n"
                 "corresponding-source.csv (copyleft packages) and dependency-inventory.csv (all packages).\n\n")
        for (name, version, commit), row in sorted(os_rows.items()):
            p = row["pkg"]
            fh.write(f"{name} {version}  [{p.get('L', '')}]  {p.get('U', '')}  ({' '.join(sorted(row['images']))})\n")

    copyleft = sum(1 for r in os_rows.values() if COPYLEFT.search(r["pkg"].get("L", "")))
    print(json.dumps({
        "npm_packages": len(npm),
        "npm_without_licence_file": missing,
        "os_package_builds": len(os_rows),
        "os_copyleft_package_builds": copyleft,
        "images": {label: {"image": image, "alpine": release, "packages": len(pkgs)}
                   for label, (image, release, pkgs) in images.items()},
    }, indent=2))


if __name__ == "__main__":
    sys.exit(main())
