# Licence register

15 December 2026 · [Security record](SECURITY-COMPLETION.md) · [Release decision](../../RELEASE_DECISION.md)

This register lists the third-party licences in what a SIGNAL V2.1 release kit ships. It records facts from the lockfile and the image SBOMs. It is not legal advice and grants no distribution right. **Commercial distribution remains EXTERNALLY BLOCKED** until a legal owner reviews it.

SIGNAL's own source carries no licence file. Every workspace package is marked `private`. Before distributing to anyone outside Ownvero, add an explicit licence or terms of use.

## Sources

| Evidence | What it covers |
| --- | --- |
| [`pnpm-licenses-prod.json`](evidence/v21/supply-chain/pnpm-licenses-prod.json) | 261 production npm packages from `pnpm licenses list -r --prod`. These are bundled into the API bundle and the web assets. |
| [`sbom-source.spdx.json`](evidence/v21/supply-chain/sbom-source.spdx.json) / [`.cdx.json`](evidence/v21/supply-chain/sbom-source.cdx.json) | Syft 1.57.2 SBOM of the source tree, covering development tooling and production dependencies. |
| `sbom-ownvero-rank-{runtime,web}-{amd64,arm64}.{spdx,cdx}.json` in [supply-chain evidence](evidence/v21/supply-chain/) | Syft SBOMs of the four shipped images. |

The runtime image holds an esbuild bundle, so its SBOM lists only Node.js and the Alpine packages. The npm code inside the bundle is covered by the production inventory and the source SBOM.

## Production npm dependencies (261 packages)

| Licence | Packages | Obligations in practice |
| --- | ---: | --- |
| MIT | 202 | Keep the copyright and permission notice with redistributed copies. |
| ISC | 24 | Same as MIT. Includes the d3 modules, `lucide-react` and `semver`. |
| Apache-2.0 | 14 | Keep the licence and any NOTICE file, and state significant changes. Includes `@electric-sql/pglite`, `drizzle-orm`, `crc-32` and `schema-dts`. |
| BSD-2-Clause | 9 | Keep the notice. These are the `css-select` / `domutils` family used by the HTML parser. |
| BSD-3-Clause | 9 | Keep the notice; no endorsement using contributors' names. Includes `qs`, `diff`, `fast-uri` and `intl-messageformat`. |
| BlueOak-1.0.0 | 2 | Permissive. `minimatch` and `@isaacs/nonrecursive-glob-match`. |
| MIT AND ISC | 1 | `victory-vendor`. |

No production npm dependency carries a copyleft or source-available licence. The Astryx design system (`@astryxdesign/core` 0.7.17) is MIT.

**Notices.** [docs/legal/THIRD-PARTY-NOTICES.txt](../legal/THIRD-PARTY-NOTICES.txt) collects the licence texts of every production npm package, the Node.js licence, and the OS package list. It is a draft for legal review and is in the source archive. It is not yet shipped inside the images or the web app; that waits on the legal decision ([pack README](../legal/README.md)).

## Container images

| Image | Base | Notable licences |
| --- | --- | --- |
| `ownvero-rank-runtime` | `node:22-alpine` (Alpine 3.25) | Node.js 22.24.0 (MIT, plus the bundled third-party notices in its distribution). OpenSSL 3.5 (Apache-2.0), musl (MIT), zlib (Zlib). GPL-2.0-only for BusyBox, apk-tools, alpine-baselayout and scanelf. GPL/LGPL with the GCC runtime exception for libgcc, libstdc++ and libatomic. |
| `ownvero-rank-web` | `nginx:1.30-alpine` (Alpine 3.24) | nginx 1.30.9 and njs (BSD-2-Clause style), PCRE2 (BSD-3-Clause), OpenSSL (Apache-2.0). GPL-2.0-only for BusyBox and apk-tools. LGPL for libintl, geoip and libidn2 (dual GPL/LGPL). gettext-envsubst (GPL-3.0-or-later). FreeType (FTL or GPL-2.0-or-later). |

Syft reports Node.js as `NOASSERTION` because the official image installs Node from a tarball rather than as an Alpine package. Node.js is MIT-licensed, and its distribution includes the licences of its vendored dependencies.

**Obligation.** Distributing these images redistributes GPL and LGPL binaries from Alpine Linux. A distributor must offer the corresponding source for those packages, for example by pointing to the exact Alpine package versions in the SBOMs and keeping a mirror of their sources. SIGNAL does not link its own code against any of them. The application runs as a separate Node.js or nginx process.

## Not shipped

These run only on a developer or CI machine and are not part of any release artifact: Vitest, TypeScript, Vite, esbuild, Playwright, axe-core, Trivy, Syft and gitleaks. The optional Python research profile pulls the official `python:3.12-slim` image at run time.

## Decision required

| Item | Owner | Status |
| --- | --- | --- |
| Choose and add a SIGNAL licence or terms of use | Legal | **MISSING** |
| Ship a third-party notices file with the bundles | Legal review, then engineering | **PARTIAL**: [draft notices and inventory](../legal/README.md) prepared; not yet in the images |
| GPL/LGPL source offer for redistributed Alpine packages | Legal and operations | **EXTERNALLY BLOCKED**: [manifest of the 34 copyleft builds and draft offer](../legal/SOURCE-OFFER-DRAFT.md) prepared; legal must choose an option, and the source bundle must be assembled on a host that can reach Alpine's git and the upstream hosts |
| Clear Astryx, provider terms and white-label use for commercial distribution | Legal | **EXTERNALLY BLOCKED** |
