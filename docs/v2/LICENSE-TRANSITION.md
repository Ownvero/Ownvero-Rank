# Licence transition: legacy v1 keys to signed Ed25519 keys

Status: **prepared, awaiting founder decisions.** Nothing in V2.1 invalidates an issued key.

## Why

| Key | Format | How it is checked | Can a third party make one? |
| --- | --- | --- | --- |
| Legacy v1 | `SIG-PERP-<STR\|AGY\|ENT>-<CUST>-<6 hex>` | FNV-1a checksum, constant in `packages/contracts/src/licensing.ts` | **Yes.** The algorithm and constant ship in the source, so anyone can compute a valid Enterprise key. |
| V2 | `SIG-PERP-V2-<TIER>-<CUST>-<signature>` | Ed25519 signature against `OWNVERO_RANK_LICENSE_PUBLIC_KEY` | No, not without the founders' private key. |

SIGNAL is self-hosted, so the licence is a commercial control, not a security boundary: whoever runs the server can change its code. The v1 weakness does not expose customer data. It does mean that v1 keys prove nothing about what a customer bought.

## What already works (verified in V2.1)

* Verification is offline (`evaluateLicense`), with no phone-home.
* An owner activates a key under **Settings → Projects, license & backup** (`POST /api/admin/license`). The activation is recorded in the audit log with its tier and verification mode.
* The compose file passes `OWNVERO_RANK_LICENSE_PUBLIC_KEY` to the API. A quoted multi-line PEM in `.env` reaches the container intact:
  ```
  OWNVERO_RANK_LICENSE_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----
  MCowBQYDK2VwAyEA…
  -----END PUBLIC KEY-----"
  ```
* If the public key is missing or a signature is wrong, a V2 key runs Starter entitlements and the licence panel states the reason. It fails closed.
* Each tenant's entitlements report `verificationMode`: `checksum_offline` for a v1 key, `ed25519_offline` for V2. That is how to see which installations still depend on v1.

## Transition plan

**Phase 1: issue replacement keys (founders, offline, no product change).**

1. On an offline machine, generate the signing key pair once:
   ```bash
   pnpm exec tsx scripts/license-transition.ts keygen ./ownvero-rank-license-keys
   ```
   The private key is written with mode 0600, and the command refuses to overwrite an existing key. Keep it offline, with a backup the founders control. Anyone who holds it can issue licences.
2. Prepare `register.csv` from the **sales register**, not from keys customers send in, since v1 keys can be forged. The columns are `customer_code,tier,v1_key`. `v1_key` is optional, and when given it must match the register's tier and customer.
3. Issue the keys:
   ```bash
   pnpm exec tsx scripts/license-transition.ts issue ./ownvero-rank-license-keys/ownvero-rank-license-private.pem register.csv v2-keys.csv
   ```
   Each issued key is verified before anything is written. Rows are refused, with the reason given in the output, for an unknown tier, a duplicate customer, an invalid v1 key, or a v1 key whose tier or customer disagrees with the register. The output file is mode 0600, and keys are never printed.

A rehearsal with a throwaway key pair is in [evidence/v21/license-transition/transcript.txt](evidence/v21/license-transition/transcript.txt). It shows a matching v1 key carried over and three refused rows. It also shows that the issued V2 key verifies, a tampered V2 key falls back to Starter, and the replaced v1 key **is still accepted**.

**Phase 2: customers switch (no product change).**

1. Give each customer the public key for their `.env` (see above), and their V2 key, over a channel you already use for licence delivery.
2. The customer restarts the API and activates the V2 key in Settings. Activation is audited.
3. Track progress through each installation's reported `verificationMode`.

v1 keys keep working throughout, so nobody is downgraded during the switch.

**Phase 3: retire v1 (needs founder approval, then a code change and release).**

This is not implemented. Retiring v1 changes entitlements for anyone still on a v1 key. The change would be:

* A setting `OWNVERO_RANK_LICENSE_LEGACY_V1=accept|reject`, defaulting to `accept` in the first release that has it. With `reject`, `evaluateLicense` treats a v1 key like an invalid key: Starter entitlements, with a reason that names the V2 replacement.
* `POST /api/admin/license` refuses new v1 activations, even under `accept`. This is what stops someone self-upgrading by computing a key.
* A later release switches the default to `reject`, announced in its release notes.
* Optionally, the official public key is built into release images, so operators do not have to copy it into `.env`.

## Decisions for the founders

1. Approve generating the production signing key pair, and decide who holds the private key and where its backup lives.
2. Confirm that the sales register is the source of truth for tiers and customer codes.
3. Approve, or not, Phase 3 and a date for it.
4. Decide whether the public key is shipped in `.env` (works today) or built into images (needs a release).
