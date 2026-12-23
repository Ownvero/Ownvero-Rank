# Ownvero Rank V1.0 — Deployment, Self-Hosting, Migration & Operations Guide

## 1. Required Production Environment Variables

Never commit `.env` files or production secrets to Git. Production (`NODE_ENV=production`) fails closed without PostgreSQL `DATABASE_URL` and `OWNVERO_RANK_MASTER_KEY`.

| Variable | Required | Description |
| :--- | :--- | :--- |
| `DATABASE_URL` | **Yes** | Pooled PostgreSQL 16 connection string (`postgres://...` or `postgresql://...`). Ephemeral PGlite is forbidden in production. |
| `DATABASE_URL_UNPOOLED` | Recommended (Neon) | Direct non-pooled PostgreSQL URL used exclusively for advisory-locked migrations (`0001`–`0005`). |
| `OWNVERO_RANK_MASTER_KEY` | **Yes** | 32+ char secret (`openssl rand -base64 48`) for AES-256-GCM BYOK credential vault encryption. |
| `OWNVERO_RANK_BOOTSTRAP_TOKEN` | **Yes (initial setup)** | One-time token required to claim the first workspace owner account via `/api/auth/bootstrap`. |
| `CRON_SECRET` | Recommended | Shared bearer secret authorizing `GET /api/cron/tick` (Vercel Cron sends this automatically). |
| `OWNVERO_RANK_ALLOWED_ORIGINS` | Optional | Comma-separated CORS origins (leave empty for same-origin only). |
| `OWNVERO_RANK_LICENSE_PUBLIC_KEY` | Optional (v2 Ed25519) | PEM-encoded Ed25519 SPKI public key used to verify `SIG-PERP-V2-*` perpetual license keys offline. |
| `OWNVERO_RANK_PG_POOL_MAX` | Optional | PostgreSQL connection pool max (defaults to `3` on Vercel serverless, `10` on Docker server). |

---

## 2. Hosted Deployment (Vercel + Neon PostgreSQL)

Ownvero Rank uses Vercel Build Output API v3 (`vercel.json` + `scripts/build-vercel.mjs`).

1. **Connect Repository & Neon Database**:
   - Link GitHub repo `Ownvero/Ownvero-Rank` (`main` branch) to the Ownvero Rank Vercel project.
   - Attach the Neon PostgreSQL integration in Vercel (automatically provisions `DATABASE_URL` and `DATABASE_URL_UNPOOLED`).
2. **Configure Environment Variables in Vercel Project Settings**:
   - Set `OWNVERO_RANK_MASTER_KEY`, `OWNVERO_RANK_BOOTSTRAP_TOKEN`, `CRON_SECRET`, and (if using v2 signed keys) `OWNVERO_RANK_LICENSE_PUBLIC_KEY`.
   - Ensure `NODE_ENV=production` and `OWNVERO_RANK_SEED_DEMO` is unset or `false`.
3. **Build & Migration Behaviour**:
   - `node scripts/build-vercel.mjs` runs `pnpm --filter @ownvero-rank/api exec tsx src/migrate.ts` against `DATABASE_URL_UNPOOLED` (protected by PostgreSQL advisory lock, safe under concurrent builds), builds `@ownvero-rank/web`, bundles `@ownvero-rank/api/dist/vercel.mjs` (Node.js 22 runtime, `maxDuration: 60s`), and emits `.vercel/output/config.json` with strict security headers (`X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `HSTS`, `Permissions-Policy`) and Vercel Cron (`/api/cron/tick`).
4. **Long-Running Crawls & High-Frequency Schedules**:
   - Vercel Serverless Functions are request-bound (`maxDuration: 60s`) and Vercel Hobby Cron is capped at daily (`0 5 * * *`).
   - For high-frequency schedules (every 15 minutes) or large crawls, run one or more persistent `worker` containers (`node apps/api/dist/worker.mjs`) on Railway, Fly.io, Render, or your own Docker host pointing to the same Neon `DATABASE_URL`. Multiple replicas coordinate safely via PostgreSQL `FOR UPDATE SKIP LOCKED`.
5. **Post-Deploy Smoke Verification**:
   - `GET https://<domain>/api/health` → `200 { "status": "ok" }`
   - Claim owner account in UI with `OWNVERO_RANK_BOOTSTRAP_TOKEN` → add website URL → confirm discovery → verify audit, opportunities, report PDF download, and reload persistence.

---

## 3. Commercial Self-Hosted Deployment (Docker Compose)

1. **Prepare Environment**:
   ```bash
   cp .env.example .env
   echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
   echo "OWNVERO_RANK_MASTER_KEY=$(openssl rand -base64 48)" >> .env
   echo "OWNVERO_RANK_BOOTSTRAP_TOKEN=$(openssl rand -hex 24)" >> .env
   ```
2. **Start Stack**:
   ```bash
   docker compose up -d --build
   docker compose ps
   ```
   - `postgres`: PostgreSQL 16 (`127.0.0.1:5432`, persistent `ownvero_rank_pgdata` volume, `pg_isready` healthcheck).
   - `api`: Non-root Node.js 22 Fastify API (`127.0.0.1:4000`, `/api/health` healthcheck). Runs pending migrations on startup.
   - `worker`: Persistent durable background worker (`node apps/api/dist/worker.mjs`). Scale horizontally with `docker compose up -d --scale worker=2`.
   - `web`: Hardened Nginx serving built static UI and reverse-proxying `/api/` to `api:4000` (`127.0.0.1:5173`, `/healthz` healthcheck).
   - `python-research`: On-demand research utility (`docker compose --profile research run --rm python-research`).
3. **HTTPS Reverse Proxy (Caddy example)**:
   ```caddyfile
   signal.yourdomain.com {
     reverse_proxy 127.0.0.1:5173
   }
   ```
   Never expose port `5432` or `4000` directly to the public internet.

---

## 4. Backups, Restoration, Upgrades & Rollback

### Database Backups (PostgreSQL)
```bash
./scripts/pg-backup.sh ./backups
# Writes ./backups/ownvero-rank-pg-YYYYMMDDTHHMMSSZ.sql.gz + .sha256 checksum
```

### Database Restoration
```bash
./scripts/pg-restore.sh ./backups/ownvero-rank-pg-YYYYMMDDTHHMMSSZ.sql.gz
```

### Tenant-Level Portable Export & Restore
Workspace owners can export a SHA-256 checksummed JSON snapshot of all tenant-scoped tables via **Settings → Workspace → Export verified JSON backup** (`GET /api/admin/backup`) and restore into the same tenant via `POST /api/admin/restore`.

### Upgrades & Rollback
1. Run `./scripts/pg-backup.sh ./backups` before every upgrade.
2. Pull the target release tag (`git checkout v1.0.0`) and run `docker compose up -d --build`. Migrations (`0001`–`0005`) are additive and checksum-verified; tampered or conflicting migrations abort cleanly.
3. To roll back, restore the pre-upgrade snapshot via `./scripts/pg-restore.sh` and redeploy the previous image/tag.

---

## 5. Offline Perpetual Licensing & Cost Separation

- **Zero External License Server**: Ownvero Rank verifies perpetual license keys completely offline (`SIG-PERP-V2-*` Ed25519 cryptographic signatures or `SIG-PERP-*` offline keys). There is no vendor phone-home or remote kill switch.
- **Activate in UI or API**: Navigate to **Settings → Workspace → Perpetual license** or call `POST /api/admin/license` with `{ "licenseKey": "..." }`.
- **Cost Separation**:
  - **Perpetual License**: Grants software usage rights and workspace quotas (`starter`: 3 projects / 5 members; `agency`: 25 projects / 50 members + white-label; `enterprise`: 500 projects / 500 members + white-label).
  - **Operating & Data Costs**: Infrastructure hosting (Docker/VPS or Vercel+Neon), third-party search data (DataForSEO), and AI provider inference (OpenAI, Perplexity, Gemini, Anthropic, xAI) are customer-owned BYOK accounts protected by Ownvero Rank's atomic per-project monthly budget caps.
