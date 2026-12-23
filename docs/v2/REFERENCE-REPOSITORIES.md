# Reference repositories

15 December 2026 · [Requirements register](../../REQUIREMENTS-REGISTER.md) · [Release decision](../../RELEASE_DECISION.md)

Ownvero Rank V2.1 read the Ownvero repositories below as references only. None was modified, imported wholesale or made a runtime dependency. Every clone was read at the pinned revision and left with a clean working tree. Ownvero Rank runs without any of them. Each integration below is optional, disabled until an operator configures an endpoint and secret, and fails closed when it is not configured.

| Repository | Revision read | Contents at that revision | How Ownvero Rank used it |
| --- | --- | --- | --- |
| `Ownvero/ai-workforce-operating-system` | `6f8caf16df06` | 158 files. Webhook ingress, task model and signing scheme. | Contract source for the optional Ownvero Automate delegation: `POST /api/webhook` with a service key, `x-ov-timestamp` and `x-ov-signature` (HMAC-SHA256 over `timestamp.body`), run body `{type:'run', id, channel, key, input, dryRun}` and task view `GET /api/tasks/:id`. The earlier Ownvero Rank payload did not match this contract and was rejected by its schema. The corrected payload is validated in [schema verification](evidence/v21/integrations/workforce-os-schema-verification.json), with the [old payload rejection](evidence/v21/integrations/workforce-os-schema-old-payload-rejected.json) kept as evidence. |
| `Ownvero/ownvero-leads` | `a483a7dfce67` | 54 files. CSV lead interchange. | Contract source for the optional Ownvero Leads hand-off. Ownvero Rank exports prospects as CSV in the column layout Ownvero Leads imports. The [export](evidence/v21/integrations/ownvero-rank-ownvero-leads-export.csv) was checked by Ownvero Leads's own parser rules in the [import verification](evidence/v21/integrations/ownvero-leads-csv-import-verification.json). Outreach stays approval-gated in Ownvero Rank. |
| `Ownvero/Ownvero-CRM` | `0e6318a64988` | 543 files. Inbound hooks and attribution models. | Contract source for the optional Ownvero CRM sync: `x-ownvero-crm-signature: sha256=<hex>` signing and the attribution models `first_touch`, `last_touch`, `linear` and `u_shaped`. Ownvero Rank reports only values Ownvero CRM supplies and never infers attribution. |
| `Ownvero/business-core` | `f5737244b4cf` | 461 files. An independent business application. | Pattern reference only, for its SBOM, backup, restore and Compose verification scripts. Ownvero Rank wrote its own equivalents (`scripts/pg-backup.sh`, `scripts/pg-restore.sh`, `scripts/release-rehearsal.sh`). No code was copied. |
| `Ownvero/agency-app` | `ecf95bf4c882` | 60 files. A separate Next.js agency operations app. | Read for agency workflow vocabulary (billing, work logs, profitability). Ownvero Rank's agency features are its own implementation. No integration exists or is required. |
| `Ownvero/docucore` | `365647f4e097` | 279 files. A document management app. | Read only. Nothing relevant to the Ownvero Rank V2.1 requirements, so nothing was used. |
| `Ownvero/financecore` | `75786a0be8b7` | 1 file (`.gitignore`). Empty. | Nothing to reference. |
| `Ownvero/workforce` | `0c0defcea507` | 1 file (`.gitignore`). Empty. Distinct from `ai-workforce-operating-system`. | Nothing to reference. |

## Corrections to earlier records

The V2.1 resume ledger before this revision said that no separate Ownvero Leads or Ownvero Automate repositories existed under Ownvero. Both exist and were used as above. The Ownvero Automate delegation defect recorded there (HTTP 400 from `POST /integrations/workforce-os/delegate`) was a contract mismatch, and it was fixed against the repository's real schema in `d5261fc`.

## What these integrations cannot show

The checks run against each repository's published contract and parser rules, using a local loopback receiver. They do not show that a deployed Ownvero CRM, Ownvero Leads or Ownvero Automate instance accepts Ownvero Rank traffic, because no such deployment or credential was available. That verification is **EXTERNALLY BLOCKED** until an operator provides a staging endpoint. Outbound requests to any of them use the guarded HTTPS client, which pins resolved addresses and rejects internal targets, plain HTTP and credentials in the URL. See the [security record](SECURITY-COMPLETION.md#v21-final-release-addendum-15-december-2026).
