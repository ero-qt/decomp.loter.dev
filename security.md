# Checking the live site

Each deploy signs the SHA-256 hash of every file it uploads with GitHub's artifact attestations. You can check that the files the site sends you are the ones a version's tag built.

## Prerequisites

- [GitHub CLI](https://cli.github.com)
- [Bun](https://bun.sh) and a clone of this repo
- `checksums.txt` from the version's GitHub release. The About tab shows the site's version.

## Check

1. Check that the deploy workflow signed `checksums.txt` for the version's tag, here 1.5.0.

   ```sh
   gh attestation verify checksums.txt -R ero-qt/decomp.loter.dev --signer-workflow ero-qt/decomp.loter.dev/.github/workflows/deploy.yml --source-ref refs/tags/1.5.0
   ```

2. Compare every file of the live site with its hash.

   ```sh
   bun release/verify-live.ts https://decomp.loter.dev checksums.txt
   ```

> [!NOTE]
> Both checks only cover what the server sent you at that moment.
