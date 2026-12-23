# Ownvero Rank V2.1 legal review pack

**Draft for legal review. Nothing here has been reviewed by a lawyer, and nothing here is a licensing decision.**

Generated on 15 December 2026 by `scripts/legal-inventory.py` from the four release images, after the web-image security rebuild:
- `ownvero-rank-runtime` (amd64, arm64): Alpine 3.25.0, Node.js 22.24.0
- `ownvero-rank-web` (amd64, arm64): Alpine 3.24.4, nginx 1.30.9

| File | What it is |
| --- | --- |
| [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) | Notices file, in three parts. Part 1: the 270 npm production package versions, each with its declared licence and the licence/notice files it ships. Part 2: the Node.js licence, including Node's bundled components; taken from the official v22.24.0 build, checksum-verified. Part 3: every OS package in the images, with licence and upstream. |
| [dependency-inventory.csv](dependency-inventory.csv) | One row per shipped component: 270 npm package versions, Node.js, and 89 Alpine package builds. Columns: ecosystem, version, licence, image, upstream URL, and for Alpine packages the aports commit it was built from. |
| [corresponding-source.csv](corresponding-source.csv) | The 34 copyleft package builds (GPL, LGPL, MPL), with the exact Alpine source package, aports repository and commit, and a link to the build recipe. This is the scope of any source offer. |
| [SOURCE-OFFER-DRAFT.md](SOURCE-OFFER-DRAFT.md) | A draft written offer, and the steps to assemble the corresponding source. |

The npm licence register with counts per licence is [docs/v2/LICENSE-REGISTER.md](../v2/LICENSE-REGISTER.md).

## Points for legal

1. **Ownvero Rank's own licence is missing.** There is no LICENSE file for Ownvero Rank, and the repository is public. Decide the licence, or keep the repository private, before any distribution.
2. **Copyleft components are OS packages only.** They are BusyBox, the musl utilities, the GCC runtime libraries, apk-tools, GeoIP, libidn2, xz and others, all unmodified Alpine builds. Ownvero Rank's own code does not link against GPL code. The production npm dependencies are permissive: MIT, ISC, Apache-2.0, BSD and BlueOak.
3. **Eight npm packages ship no licence file.** Their licence is declared only in `package.json`: `@astryxdesign/core`, `@stylexjs/stylex`, `abstract-logging`, `boolbase`, `drizzle-orm`, `pg-types`, `pgpass`, `victory-vendor`. The notices file says so for each. Decide whether to add the standard text of the declared licence.
4. **Apache-2.0 NOTICE files** are included where the packages ship them (Part 1).
5. **The web bundle** delivers React and the other front-end packages to browsers. Decide whether the web app needs an "Open-source notices" link to this file.
6. **The images keep apk-tools**, which is GPL-2.0, and could keep shipping it. Removing it is an engineering option that would shrink the source-offer scope. It is not done in V2.1.

## Regenerating

Run after any image or dependency change. Dependencies must be installed, and the network must reach `dl-cdn.alpinelinux.org` and `nodejs.org`.

```bash
pnpm -r licenses list --prod --json --long > /tmp/pnpm-licenses.json
curl -sSfO https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.xz   # then extract */LICENSE to /tmp/node-LICENSE.txt
python3 -I scripts/legal-inventory.py --out docs/legal --pnpm /tmp/pnpm-licenses.json \
  --node-license /tmp/node-LICENSE.txt --node-version 22.24.0 \
  --image runtime-amd64=ownvero-rank-runtime:amd64 --image runtime-arm64=ownvero-rank-runtime:arm64 \
  --image web-amd64=ownvero-rank-web:amd64 --image web-arm64=ownvero-rank-web:arm64
```
