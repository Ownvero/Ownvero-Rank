# Ownvero Rank V2.1 release kit: founder handover

Classification: **READY_FOR_INTERNAL_TESTING** on Linux amd64 ([release decision](../../../RELEASE_DECISION.md)). ARM64 is verified under emulation only. Not for commercial distribution, customer data or public publication.

## The delivered kit (RC2)

Built from commit `e985bbf4bff87454932c64d53b662a9334b2842e` with `scripts/build-release-kit.sh` (version label `2.1.0-rc2`). The checksums are in [`SHA256SUMS`](SHA256SUMS):

| File | Size | SHA-256 |
| --- | --- | --- |
| `install.sh` | 4 KB | `f2050c4d775b098df722b1a648171cf4f946325f9dcd402e07d5066cd23df85c` |
| `ownvero-rank-v2.1-source.tar.gz` | 21.1 MB | `794cf78ce8b6c5d74149769a7c118a1acaec50561d9935ea6a841994057c7131` |
| `ownvero-rank-v2.1-linux-amd64.tar.gz` | 102.4 MB | `b90a02e9779dd7c1ab14b5e70696c46d7f7d4c929c5cfd0d74c0517be2da7938` |
| `ownvero-rank-v2.1-linux-arm64.tar.gz` | 102.2 MB | `d734636fea2e51997f649cc30120a45d436954e2182d5f7f2803ab5d96643b60` |

### What was verified on this exact kit

Evidence is in [evidence/v21/install/kit-rc2](../evidence/v21/install/kit-rc2/).

* **amd64, native.**
  * The local images were deleted first. `bash install.sh` then verified the checksums, loaded the images and wrote `.env` with mode 600. All four services came up healthy, and the smoke journey passed 13/13 with 18 migrations.
  * Every service runs the images labelled with revision `e985bbf`. The API and worker run as `node` and the web server as `nginx`.
  * After a SIGKILL, the web container restarted healthy, and the data checks passed 5/5.
  * Running the installer again into the same directory was refused, and so was a kit with one byte changed.
* **arm64, under QEMU emulation.** The same installer, with its CPU check pointed at arm64, loaded the arm64 images. All four containers ran as aarch64, and smoke passed 13/13. This is not a native-hardware result.
* **Vulnerability scans.** Trivy found 0 vulnerabilities in all four images, scanned after loading them from the kit ([reports](../evidence/v21/supply-chain/)). The legal pack ([docs/legal](../../legal/README.md)) was regenerated from these images and matches the committed copy byte for byte.

### Superseded: RC1

RC1 was the kit built from `6aa7447`. Its web image carries BusyBox CVE-2026-140044 (HIGH) and zlib CVE-2026-4738 (MEDIUM). **Do not distribute or install it.** Its checksums are kept only for traceability, in [`SHA256SUMS.rc1-superseded`](SHA256SUMS.rc1-superseded). To move an RC1 installation to RC2, follow the upgrade section of the operations guide. RC2 adds no migrations (both have 18), so the database is unchanged. This path was not rehearsed on its own; the V2 → V2.1 upgrade rehearsal covers the same steps.

## Where the kit is stored

The kit is in the private repository [Ownvero/Seo-Signal-Releases](https://github.com/Ownvero/Seo-Signal-Releases/tree/main/v2.1.0-rc2), and it was checked byte for byte after upload. It is **not** published as a public GitHub release, because the Ownvero Rank repository is public. Download steps are in [STORAGE.md](STORAGE.md).

## Install

The full guide is [OPERATIONS-V2.1.md](../OPERATIONS-V2.1.md). In short, on a Linux host with Docker Engine, Compose v2, OpenSSL and coreutils:

```bash
mkdir ownvero-rank-kit && cd ownvero-rank-kit           # put the four kit files and SHA256SUMS here
sha256sum -c SHA256SUMS --ignore-missing    # every line must say OK
bash install.sh                             # or: bash install.sh --dir ownvero-rank-v2.1 --project signal
```

The installer prints the address, `http://127.0.0.1:5173` (loopback only), and how to create the owner account with the bootstrap token from `.env`.

## Acceptance

1. Work through the [founder testing guide](../FOUNDER-TESTING-GUIDE.md).
2. Record results in the [internal acceptance checklist](../FOUNDER-ACCEPTANCE.md).
3. Report anything that fails, with the screen, the time and the output of `docker compose logs --since 30m`.

## Before any wider distribution

* Legal: Ownvero Rank licence, [notices and source offer](../../legal/README.md).
* Product: the [licence transition](../LICENSE-TRANSITION.md).
* Operations: a native ARM64 rehearsal (`scripts/release-rehearsal.sh`).
* Rescan the images, because advisories change daily.

## Rebuilding

```bash
bash scripts/build-release-kit.sh ../ownvero-rank-kit e985bbf4bff87454932c64d53b662a9334b2842e
```

This needs Docker with arm64 emulation. Behind a TLS-inspecting proxy, also pass `BUILD_CA=<bundle>` and `EXTRA_BUILD_ARGS="--network host --build-arg HTTPS_PROXY=…"`. The source archive and installer rebuild byte for byte. The image archives do not, because Docker builds are not bit-reproducible, and the Alpine updates applied at build time move on. Treat a rebuilt kit as a new kit: give it its own `SHA256SUMS`, and install-test and scan it again.
