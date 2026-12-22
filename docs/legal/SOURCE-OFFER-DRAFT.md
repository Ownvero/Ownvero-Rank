# Corresponding source for copyleft components: draft

**Draft for legal review.** The options and wording below are proposals. Legal decides which applies and the final text.

## Scope

The Ownvero Rank V2.1 container images contain 34 builds of unmodified Alpine Linux packages under GPL-2.0, GPL-3.0, LGPL-2.1, LGPL-3.0 or MPL-2.0, some of them dual-licensed. [corresponding-source.csv](corresponding-source.csv) lists each one with its source package, version, aports repository and the aports commit it was built from. That commit identifies the build recipe (`APKBUILD`), the patches and the checksums of the upstream source exactly.

Ownvero Rank's own code and its npm dependencies are not copyleft and are outside this scope.

## Options

| Option | What it means | Fits |
| --- | --- | --- |
| A. Source alongside the binaries (GPL-2.0 §3(a)) | Store a source bundle for the 34 builds next to the release kit, in the same private location, available to everyone who receives the kit. | Internal testing and pilot distribution. There is no written offer to maintain. **Recommended** while distribution is limited. |
| B. Written offer (GPL-2.0 §3(b)) | Ship the offer below with the kit, and keep the source available for at least three years. | Wider commercial distribution, where shipping source with every copy is impractical. |
| C. Point to Alpine | Refer recipients to Alpine's public sources. | Weaker. GPL-2.0 §3(c) is limited to non-commercial distribution of a received offer, so this is unlikely to suffice for a commercial product. |

## Draft written offer (option B)

> Ownvero Rank includes software licensed under the GNU General Public License (version 2 or 3), the GNU Lesser General Public License (version 2.1 or 3) and the Mozilla Public License 2.0, listed in the corresponding-source manifest supplied with this release. For at least three years from the date you received this release, \[COMPANY LEGAL NAME\] will give anyone who has received it a complete machine-readable copy of the corresponding source code for those components, for no more than the cost of physically performing the transfer, on request to \[CONTACT ADDRESS\]. The request should quote the release, Ownvero Rank V2.1, and the component names.

The placeholders are for legal to fill in. Do not ship this text before then.

## Assembling the source bundle (options A and B)

Run this on a machine that can reach `gitlab.alpinelinux.org` and the upstream download hosts. It uses Alpine's own tooling, so the downloads are checked against the checksums in each recipe. **These steps have not been run, because this session's network cannot reach `gitlab.alpinelinux.org` or the upstream hosts.**

```bash
docker run --rm -it -v "$PWD/source-bundle:/out" -v "$PWD/docs/legal:/legal:ro" alpine:3.25 sh
# inside the container:
apk add alpine-sdk
git clone https://gitlab.alpinelinux.org/alpine/aports.git /aports
tail -n +2 /legal/corresponding-source.csv | cut -d, -f6-8 | sort -u | while IFS=, read -r origin repo commit; do
  git -C /aports checkout -q "$commit"
  dest="/out/$origin-$commit"; mkdir -p "$dest"
  ( cd "/aports/$repo/$origin" && SRCDEST="$dest" abuild -F fetch && SRCDEST="$dest" abuild -F verify ) \
    || echo "FAILED $origin $commit" >> /out/FAILED.txt
  cp -r "/aports/$repo/$origin/." "$dest/recipe/"
done
```

Then check that `FAILED.txt` does not exist, archive `source-bundle/`, record its SHA-256 next to the kit's `SHA256SUMS`, and store it with the kit.
