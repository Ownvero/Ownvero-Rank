# SIGNAL V2.1 RC1 release kit

[`SHA256SUMS`](SHA256SUMS) lists the kit built from commit `6aa744762ba6cfca5fd573abc9c96afd6cf4ac88` and install-tested on 15 December 2026 ([transcript and results](../evidence/v21/install/kit/)).

* `install.sh` and `signal-v2.1-source.tar.gz` can be reproduced byte for byte with `git archive`. `scripts/build-release-kit.sh` does this.
* The image archives cannot: Docker image builds are not bit-reproducible, so a rebuild gives different archive checksums. A kit rebuilt from the same commit with `scripts/build-release-kit.sh` also passed the installer and the 13/13 smoke journey. Publish one kit, and its own `SHA256SUMS`, as a unit.

## Publishing

This session could not create GitHub releases: the API answered *not permitted for this session type*. The repository is public, so a published release would distribute the images, including GPL/LGPL Alpine packages, to anyone. Until legal clears distribution ([licence register](../LICENSE-REGISTER.md)), create it as a **draft** from a machine with repository access:

```bash
git checkout 6aa744762ba6cfca5fd573abc9c96afd6cf4ac88   # or the commit you release
bash scripts/build-release-kit.sh ../signal-kit          # needs Docker with arm64 emulation for the arm64 images
gh release create signal-v2.1-rc1 --draft --prerelease --target 6aa744762ba6cfca5fd573abc9c96afd6cf4ac88 \
  --title "SIGNAL V2.1 RC1 (internal testing)" ../signal-kit/*
```

`scripts/build-release-kit.sh` is not in the `6aa7447` source archive, because it was added afterwards. Run it from this branch's current checkout and pass the release commit as its second argument.
