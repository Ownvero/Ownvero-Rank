# Ownvero Rank V2.1 resume ledger

**Branch:** `completion/ownvero-rank-v2.1`, mirrored to `claude/brave-maxwell-e5uan4`. Do not modify `main`.
**Updated:** 15 December 2026
**Decision:** [READY_FOR_INTERNAL_TESTING](RELEASE_DECISION.md) · [Requirements register](REQUIREMENTS-REGISTER.md)

## Milestones

| # | Milestone | Status | Commits |
| --- | --- | --- | --- |
| 1 | Ownvero Automate delegation fixed against the real `Ownvero/ai-workforce-operating-system` contract. Ownvero CRM and Ownvero Leads contracts verified. Ownvero Leads CSV export. Replay-safe callbacks. | DONE | `d5261fc` |
| 2 | UI for every V2.1 API, with loading, empty, error, permission and suspended states, deep links, dark mode, responsive layouts and keyboard support | DONE | `d927379`, `3c6ae5a` |
| 3 | Non-blocking page snapshots (202 building, stale within bounds, exact parity) and validation at 100k URLs / 1M observations | DONE | `cd39648` |
| 4 | Security: sibling SSRF, project scope on resource-ID routes, MCP scope test | DONE | `a34e848`, `5f85f49`, `75d4594` |
| 5 | Supply chain: hardened non-root Alpine images, Trivy, Syft, gitleaks, audits, Vitest update, licence register | DONE | `1dac8ec` |
| 6 | Restore defect fixed (migration 0018). Install, crash recovery, upgrade, restore, failed restore and rollback rehearsed. | DONE | `97c214f` |
| 7 | ARM64 under emulation; browser acceptance re-run | DONE | `837a2de` |
| 8 | Release documents and install-tested RC1 kit built from `6aa7447` | Superseded by milestone 9 | `6aa7447`, `4da9743` |
| 9 | Secure handover: patched web image (0 CVEs), RC2 kit install-tested as delivered, licence transition prepared, legal pack drafted, private storage ([handover](docs/v2/release/README.md)) | DONE. The kit is in private [Ownvero/Seo-Signal-Releases](https://github.com/Ownvero/Seo-Signal-Releases), verified after upload ([STORAGE.md](docs/v2/release/STORAGE.md)). | `e985bbf`, this commit |

## Reproducing the environment

The verification host had no services running at the start. To rebuild it:

```bash
# PostgreSQL 16 for the test suite (disposable)
docker run -d --rm --name ownvero-rank-pg16 -e POSTGRES_USER=ownvero_rank -e POSTGRES_HOST_AUTH_METHOD=trust \
  -p 127.0.0.1:5544:5432 postgres:16-alpine

pnpm install --frozen-lockfile
pnpm typecheck
OWNVERO_RANK_TEST_PG_ADMIN_URL=postgres://ownvero_rank@127.0.0.1:5544/postgres \
OWNVERO_RANK_TEST_PG_MIGRATION_URL=postgres://ownvero_rank@127.0.0.1:5544/<new empty database> \
OWNVERO_RANK_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS=1 pnpm exec vitest run
```

`OWNVERO_RANK_TEST_PG_MIGRATION_URL` must name a **new, empty** database, because the migration test applies every migration from scratch.

Images and rehearsal:

```bash
docker build --target runtime -t ownvero-rank-runtime:amd64 .
docker build --target web -t ownvero-rank-web:amd64 .
OLD_TAG=<V2 image tag> NEW_TAG=amd64 OLD_SRC=<checkout of 06bad11> bash scripts/release-rehearsal.sh /tmp/rehearsal
```

Notes for this cloud environment:

* Docker Hub may rate-limit anonymous pulls. `mirror.gcr.io/library/<image>` serves the same official images.
* Builds need `--secret id=build_ca,src=/root/.ccr/ca-bundle.crt` because the egress proxy inspects TLS.
* ARM64 emulation needs `mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc` and then `docker run --privileged --rm tonistiigi/binfmt --install arm64`.

Browser journeys run in sequence against one API, because e2e bootstraps the QA owner that the others sign in as: `e2e_browser_check.py`, `v2_browser_check.py`, `v21-ui-check.py`, `pages-check.py`. Use an API with `OWNVERO_RANK_SEED_DEMO=true` and `OWNVERO_RANK_PGLITE_PATH=memory://`, behind `vite preview` with `OWNVERO_RANK_API_URL`.

## Next actions (outside this environment)

1. Founder: download the RC2 kit from private storage ([STORAGE.md](docs/v2/release/STORAGE.md)), check it against [SHA256SUMS](docs/v2/release/SHA256SUMS), install it, and work through [FOUNDER-TESTING-GUIDE.md](docs/v2/FOUNDER-TESTING-GUIDE.md) and [FOUNDER-ACCEPTANCE.md](docs/v2/FOUNDER-ACCEPTANCE.md).
2. Operations: run `scripts/release-rehearsal.sh` on native ARM64 hardware.
3. Founders: take the four licence decisions in [LICENSE-TRANSITION.md](docs/v2/LICENSE-TRANSITION.md).
4. Legal: Ownvero Rank licence; review the [notices and source-offer pack](docs/legal/README.md); assemble the source bundle.
5. Engineering: rescan the images before any wider distribution.
