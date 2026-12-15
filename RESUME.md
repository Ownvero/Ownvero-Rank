# SIGNAL V2.1 resume ledger

**Branch:** `completion/signal-v2.1`, mirrored to `claude/brave-maxwell-e5uan4`. Do not modify `main`.
**Updated:** 15 December 2026
**Decision:** [READY_FOR_INTERNAL_TESTING](RELEASE_DECISION.md) · [Requirements register](REQUIREMENTS-REGISTER.md)

## Milestones

| # | Milestone | Status | Commits |
| --- | --- | --- | --- |
| 1 | Workforce OS delegation fixed against the real `Ownvero/ai-workforce-operating-system` contract. OVELIO and PROSPECTRA contracts verified. PROSPECTRA CSV export. Replay-safe callbacks. | DONE | `d5261fc` |
| 2 | UI for every V2.1 API, with loading, empty, error, permission and suspended states, deep links, dark mode, responsive layouts and keyboard support | DONE | `d927379`, `3c6ae5a` |
| 3 | Non-blocking page snapshots (202 building, stale within bounds, exact parity) and validation at 100k URLs / 1M observations | DONE | `cd39648` |
| 4 | Security: sibling SSRF, project scope on resource-ID routes, MCP scope test | DONE | `a34e848`, `5f85f49`, `75d4594` |
| 5 | Supply chain: hardened non-root Alpine images, Trivy, Syft, gitleaks, audits, Vitest update, licence register | DONE | `1dac8ec` |
| 6 | Restore defect fixed (migration 0018). Install, crash recovery, upgrade, restore, failed restore and rollback rehearsed. | DONE | `97c214f` |
| 7 | ARM64 under emulation; browser acceptance re-run | DONE | `837a2de` |
| 8 | Release documents and install-tested kit built from `6aa7447` ([checksums](docs/v2/release/SHA256SUMS)) | DONE. The GitHub release was refused for this session (403). A founder must create a draft from `scripts/build-release-kit.sh`. | `6aa7447`, this commit |

## Reproducing the environment

The verification host had no services running at the start. To rebuild it:

```bash
# PostgreSQL 16 for the test suite (disposable)
docker run -d --rm --name signal-pg16 -e POSTGRES_USER=signal -e POSTGRES_HOST_AUTH_METHOD=trust \
  -p 127.0.0.1:5544:5432 postgres:16-alpine

pnpm install --frozen-lockfile
pnpm typecheck
SIGNAL_TEST_PG_ADMIN_URL=postgres://signal@127.0.0.1:5544/postgres \
SIGNAL_TEST_PG_MIGRATION_URL=postgres://signal@127.0.0.1:5544/<new empty database> \
SIGNAL_ALLOW_LOOPBACK_INTEGRATIONS_FOR_TESTS=1 pnpm exec vitest run
```

`SIGNAL_TEST_PG_MIGRATION_URL` must name a **new, empty** database, because the migration test applies every migration from scratch.

Images and rehearsal:

```bash
docker build --target runtime -t signal-runtime:amd64 .
docker build --target web -t signal-web:amd64 .
OLD_TAG=<V2 image tag> NEW_TAG=amd64 OLD_SRC=<checkout of 06bad11> bash scripts/release-rehearsal.sh /tmp/rehearsal
```

Notes for this cloud environment:

* Docker Hub may rate-limit anonymous pulls. `mirror.gcr.io/library/<image>` serves the same official images.
* Builds need `--secret id=build_ca,src=/root/.ccr/ca-bundle.crt` because the egress proxy inspects TLS.
* ARM64 emulation needs `mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc` and then `docker run --privileged --rm tonistiigi/binfmt --install arm64`.

Browser journeys run in sequence against one API, because e2e bootstraps the QA owner that the others sign in as: `e2e_browser_check.py`, `v2_browser_check.py`, `v21-ui-check.py`, `pages-check.py`. Use an API with `SIGNAL_SEED_DEMO=true` and `SIGNAL_PGLITE_PATH=memory://`, behind `vite preview` with `SIGNAL_API_URL`.

## Next actions (outside this environment)

1. Founder: build the kit with `scripts/build-release-kit.sh` and attach it to a **draft** GitHub pre-release ([how](docs/v2/release/README.md)). Then install from it and work through [FOUNDER-TESTING-GUIDE.md](docs/v2/FOUNDER-TESTING-GUIDE.md).
2. Operations: run `scripts/release-rehearsal.sh` on native ARM64 hardware.
3. Product: decide whether to retire legacy v1 licence keys.
4. Legal: SIGNAL licence, notices file, GPL source offer.
5. Engineering: rebuild the web image once `nginx:1.30-alpine` ships the BusyBox and zlib fixes.
