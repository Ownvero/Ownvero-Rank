# Ownvero Rank V2.1 release decision

15 December 2026 · Branch `completion/ownvero-rank-v2.1` · [Requirements register](REQUIREMENTS-REGISTER.md) · [Operations guide](docs/v2/OPERATIONS-V2.1.md) · [Founder testing guide](docs/v2/FOUNDER-TESTING-GUIDE.md)

## Decision: READY_FOR_INTERNAL_TESTING

Ownvero Rank V2.1 may be installed by the founder and internal testers on Linux amd64, with fictional or approved data, following the [founder testing guide](docs/v2/FOUNDER-TESTING-GUIDE.md).

| Not approved | Why |
| --- | --- |
| Commercial release or distribution outside Ownvero | No Ownvero Rank licence. The [notices and source-offer pack](docs/legal/README.md) is drafted but not yet reviewed by legal. Legacy v1 licence keys can be forged until the [transition](docs/v2/LICENSE-TRANSITION.md) completes. Legal clearance has not been given. |
| Production use with customer data | No penetration test, production egress policy, live provider qualification, or production-scale multi-user load test. |
| ARM64 as a supported platform | Verified under QEMU emulation only. Internal testers may try it on ARM hardware and report results. |

The decision rests on local verification on one x86-64 host. It is not a founder signature. The founder records acceptance in the [checklist](docs/v2/FOUNDER-ACCEPTANCE.md).

## Why internal testing is justified

* Every in-scope software requirement is **VERIFIED** or has a narrow, stated **PARTIAL** ([register](REQUIREMENTS-REGISTER.md)). Nothing in scope is **MISSING** apart from Ownvero Rank's own licence file, which affects distribution, not internal testing.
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
| Web image: BusyBox CVE-2026-140044 (HIGH) and zlib CVE-2026-4738 (MEDIUM) | Closed | Engineering | **VERIFIED** fixed in RC2 (`e985bbf`): busybox 1.37.0-r32, zlib 1.4-r0. Trivy finds 0 vulnerabilities in all four release images. |
| Legacy v1 licence keys can be forged from the source | Blocks commercial release | Founders | **PARTIAL**: the backward-compatible [transition](docs/v2/LICENSE-TRANSITION.md) is prepared and rehearsed, and v1 keys still work. Four founder decisions are listed there, including whether and when to retire v1. |
| Ownvero Rank licence, third-party notices, GPL source offer | Blocks distribution | Legal | Ownvero Rank licence **MISSING**. Notices, inventory and source manifest **PARTIAL**: [drafted for review](docs/legal/README.md). Source bundle **EXTERNALLY BLOCKED**: it needs a host that can reach Alpine's git and the upstream sources. |
| Native ARM64 rehearsal | Blocks ARM64 support | Operations | **EXTERNALLY BLOCKED**: run `scripts/release-rehearsal.sh` on ARM hardware |
| Screen-reader review | Accessibility sign-off | Founder or accessibility reviewer | **EXTERNALLY BLOCKED** |
| Live provider accounts, customer properties, deployed Ownvero CRM, Ownvero Leads and Ownvero Automate, OAuth with real providers | Product qualification | Founder | **EXTERNALLY BLOCKED** |
| Penetration test, production egress, sustained multi-tenant load | Production readiness | Security and operations | **EXTERNALLY BLOCKED** |
| Saved-filter presets inside the V2.1 panels | Convenience | Product | **PARTIAL**: URL state and V2 saved views work |

## Release kit

The delivered kit is **RC2**, built from commit `e985bbf4bff87454932c64d53b662a9334b2842e`. Its checksums are in [docs/v2/release/SHA256SUMS](docs/v2/release/SHA256SUMS), and the founders' handover page is [docs/v2/release/README.md](docs/v2/release/README.md). The kit was tested as delivered:
- amd64, native:
  - installed from the kit with 13/13 smoke checks and 18 migrations;
  - web container restarted healthy after a SIGKILL, with 5/5 data checks;
  - a rerun and a tampered kit were both refused.
- arm64, under emulation: 13/13 smoke checks.
- Trivy: 0 vulnerabilities in all four images.

Evidence is in [docs/v2/evidence/v21/install/kit-rc2](docs/v2/evidence/v21/install/kit-rc2/). RC1 (`6aa7447`) is superseded because of the web-image vulnerabilities, and must not be distributed.

**Storage:** the private repository [Ownvero/Seo-Signal-Releases](https://github.com/Ownvero/Seo-Signal-Releases) holds the kit in `v2.1.0-rc2/`. A fresh clone matched `SHA256SUMS` byte for byte. Download steps are in [docs/v2/release/STORAGE.md](docs/v2/release/STORAGE.md). The kit is never published in a public release.
