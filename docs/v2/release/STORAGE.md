# Where the Ownvero Rank V2.1 kit is stored

**Location: the private repository [Ownvero/Seo-Signal-Releases](https://github.com/Ownvero/Seo-Signal-Releases), folder [`v2.1.0-rc2/`](https://github.com/Ownvero/Seo-Signal-Releases/tree/main/v2.1.0-rc2).** Only accounts with access to that repository can open these links. Do not make it public.

| Stored as | Commit in Seo-Signal-Releases |
| --- | --- |
| `README.md`, `install.sh`, `SHA256SUMS`, `PARTS.sha256`, `ownvero-rank-v2.1-source.tar.gz` | `3d84e08` |
| `ownvero-rank-v2.1-linux-amd64.tar.gz.part-00` … `part-02` | `29812a0` |
| `ownvero-rank-v2.1-linux-arm64.tar.gz.part-00` … `part-02` | `800bc84` |

GitHub refuses files over 100 MB, so each image archive is stored as 45 MB parts. `PARTS.sha256` covers the parts as stored, and the kit's own `SHA256SUMS` covers the joined archives.

**Verified after upload.** A fresh clone of the private repository on 15 December 2026 gave these results:
- all 9 stored files matched `PARTS.sha256`;
- the joined archives and the other kit files matched `SHA256SUMS`;
- that `SHA256SUMS` is byte-identical to [this repository's copy](SHA256SUMS).

The stored kit is therefore the exact kit that was install-tested and scanned.

## Download and install

```bash
git clone --depth 1 https://github.com/Ownvero/Seo-Signal-Releases.git
cd Seo-Signal-Releases/v2.1.0-rc2
sha256sum -c PARTS.sha256
cat ownvero-rank-v2.1-linux-amd64.tar.gz.part-* > ownvero-rank-v2.1-linux-amd64.tar.gz
cat ownvero-rank-v2.1-linux-arm64.tar.gz.part-* > ownvero-rank-v2.1-linux-arm64.tar.gz
sha256sum -c SHA256SUMS
bash install.sh
```

Then follow the [handover](README.md), the [founder testing guide](../FOUNDER-TESTING-GUIDE.md) and the [acceptance checklist](../FOUNDER-ACCEPTANCE.md).

## Why not a GitHub release

This session cannot create GitHub releases: the API answers HTTP 403, "not permitted for this session type". The Ownvero Rank repository is public, and distribution of the kit is not cleared, so the kit is not published there in any form. The private repository was created by a founder for this purpose.
