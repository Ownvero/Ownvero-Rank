# SIGNAL V2.1 release decision

15 December 2026 · Branch `completion/signal-v2.1` · [Requirements register](REQUIREMENTS-REGISTER.md) · [Operations guide](docs/v2/OPERATIONS-V2.1.md) · [Founder testing guide](docs/v2/FOUNDER-TESTING-GUIDE.md)

## Decision: READY_FOR_INTERNAL_TESTING

SIGNAL V2.1 may be installed by the founder and internal testers on Linux amd64, with fictional or approved data, following the [founder testing guide](docs/v2/FOUNDER-TESTING-GUIDE.md).

| Not approved | Why |
| --- | --- |
| Commercial release or distribution outside Ownvero | No SIGNAL licence or notices file. GPL source offers for the image packages are needed. Legacy v1 licence keys can be forged. Legal clearance has not been given. |
| Production use with customer data | No penetration test, production egress policy, live provider qualification, or production-scale multi-user load test. |
| ARM64 as a supported platform | Verified under QEMU emulation only. Internal testers may try it on ARM hardware and report results. |

The decision rests on local verification on one x86-64 host. It is not a founder signature. The founder records acceptance in the [checklist](docs/v2/FOUNDER-ACCEPTANCE.md).

## Why internal testing is justified

* Every in-scope software requirement is **VERIFIED** or has a narrow, stated **PARTIAL** ([register](REQUIREMENTS-REGISTER.md)). Nothing in scope is **MISSING** apart from the licence-file and notices items, which affect distribution, not internal testing.
* This pass found and fixed four defects that would have hurt testers:
  * SSRF through sibling integration endpoints;
  * cross-project actions through routes keyed by resource ID;
  * backups of any V2.1 database that could not be restored;
  * container images with 311 known vulnerabilities and a root web server.

  Each fix has a test that fails without it.
* Install, crash recovery, upgrade from V2, backup, restore, failed-restore recovery and rollback were all rehearsed end to end. They passed natively on amd64 and under emulation on arm64.
* The full test suite passes on PostgreSQL 16. All four browser journeys pass with 0 console errors, axe finds 0 violations, and Astryx Doctor reports 0 warnings. Performance targets are met at 100k URLs and 1M observations on the test host.

## Open items

| Item | Severity | Owner | Status |
| --- | --- | --- | --- |
| Web image: BusyBox CVE-2026-140044 (HIGH) and zlib CVE-2026-4738 (MEDIUM), both fixed upstream | Low in practice: BusyBox serves only the loopback health check. | Engineering | Rebuild on the next `nginx:1.30-alpine`, or on a host that can reach the Alpine mirror |
| Legacy v1 licence keys can be forged from the source | Blocks commercial release | Product | Decide whether to retire v1 keys after migrating any issued keys to signed V2 keys |
| SIGNAL licence, third-party notices, GPL source offer | Blocks distribution | Legal | **MISSING** / **EXTERNALLY BLOCKED** |
| Native ARM64 rehearsal | Blocks ARM64 support | Operations | **EXTERNALLY BLOCKED**: run `scripts/release-rehearsal.sh` on ARM hardware |
| Screen-reader review | Accessibility sign-off | Founder or accessibility reviewer | **EXTERNALLY BLOCKED** |
| Live provider accounts, customer properties, deployed OVELIO, PROSPECTRA and Workforce OS, OAuth with real providers | Product qualification | Founder | **EXTERNALLY BLOCKED** |
| Penetration test, production egress, sustained multi-tenant load | Production readiness | Security and operations | **EXTERNALLY BLOCKED** |
| Saved-filter presets inside the V2.1 panels | Convenience | Product | **PARTIAL**: URL state and V2 saved views work |

## Release kit

The kit was built from commit `6aa744762ba6cfca5fd573abc9c96afd6cf4ac88`. On a clean host its installer verified the checksums, loaded the images, came up healthy and passed 13/13 smoke checks with 18 migrations. Re-running into an existing directory, and installing a kit with one byte altered, were both refused ([evidence](docs/v2/evidence/v21/install/kit/)). The checksums are in [docs/v2/release/SHA256SUMS](docs/v2/release/SHA256SUMS).

| File | Contents | SHA-256 |
| --- | --- | --- |
| `install.sh` | One-command installer | `f2050c4d775b…df85c` |
| `signal-v2.1-source.tar.gz` | `git archive` of the release commit | `18de423aaa5c…50b9` |
| `signal-v2.1-linux-amd64.tar.gz` | `signal-runtime:amd64`, `signal-web:amd64` (native) | `1d47f14554d1…5982` |
| `signal-v2.1-linux-arm64.tar.gz` | `signal-runtime:arm64`, `signal-web:arm64` (emulation-verified) | `b71ed3792534…6267` |

**Download location: not yet durable.** This session is not permitted to create GitHub releases (HTTP 403). It would also not have published one: the repository is public, and distribution is not cleared. The kit therefore exists only on the verification host. Anyone with repository access can rebuild it from the commit with `scripts/build-release-kit.sh` and attach it to a **draft** pre-release, as described in [docs/v2/release/README.md](docs/v2/release/README.md). The source archive and installer rebuild byte for byte. The image archives rebuild to equivalent images with different checksums, so publish a rebuilt kit with its own `SHA256SUMS`.
