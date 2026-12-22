# Releasing @compn3rd/pi-web-voice

Only **`v1/`** ships. The root is a permanently private build project and archived voice desk. Never run a root publish or include the model packs. Publishing does not install, activate or restart Pi Web.

## Before creating a package

1. Record [v1 acceptance](dictation-v1.md#validation-and-release-boundary) for the installed host, actual transcription and target devices, including cancellation, privacy and billing checks. Review the [upstream MIT notices](../THIRD_PARTY.md#v1-dictation). Obtain explicit owner clearance. Synthetic CI is not live acceptance.
2. In the approved release change only, set `v1/package.json` to the stable version and `private: false`. Update the private-candidate assertions in `scripts/build-v1.mjs` and `test/v1-package.mjs`, plus candidate wording and installation instructions in both READMEs. Keep `compn3rd.dictation` disabled by default. Do not bump the root to match: its lock pins build tools and the tested `ws` version, not the v1 release number.
3. On Node 24 run `npm run verify`, `npm run test:browser` with `VOICE_BROWSER_EXECUTABLE`, `npm run pack:v1`, and `GITHUB_REF=refs/tags/v1.0.0 node scripts/check-release.mjs` (substitute the approved version). Inspect the seven files in the new tarball. Merge to main and wait for CI before starting the time-limited npm setup.

## First publication only — owner at the keyboard

Verify [GitHub environment npm](https://github.com/CompN3rd/pi-web-voice/settings/environments): **tags `v*` only**, required reviewer **CompN3rd**, self-review allowed. Do not add a token secret.

Check whether the package already exists under your npm account. If it does, verify ownership and skip creation. Otherwise, [staging a new name](https://docs.npmjs.com/cli/v11/commands/npm-stage/) creates a **public placeholder**. Only when ready, use a current npm CLI with `npm stage` support, logged in as `compn3rd` with 2FA on your own machine. In a new empty directory outside this checkout, stage only a disposable manifest, never the real version:

```sh
npm whoami --registry=https://registry.npmjs.org/
# Stop unless the account is compn3rd.
printf '%s\n' '{"name":"@compn3rd/pi-web-voice","version":"0.0.0-bootstrap.1","description":"Name reservation only; do not approve"}' > package.json
npm stage publish --access public --ignore-scripts --registry=https://registry.npmjs.org/
```

Do **not** approve the bootstrap stage. A pending stage reserves its version. Remove that pending stage after the real release; do not unpublish the package.

On [npm package settings](https://www.npmjs.com/package/@compn3rd/pi-web-voice/access) → **Trusted publishing**, add **GitHub Actions**:

| Field | Value |
| --- | --- |
| Organization or user | `CompN3rd` |
| Repository | `pi-web-voice` |
| Workflow filename | `publish.yml` |
| Environment | `npm` |
| Allowed action | Direct `npm publish`, not stage-only |

Leave separate dist-tag management off. Require 2FA and disallow traditional tokens. A new [trusted publisher](https://docs.npmjs.com/trusted-publishers/) must successfully publish within **two days** or be recreated.

## Each release

1. With explicit authorization, push an annotated `v<version>` tag at the approved main commit. A manual dispatch must also target that tag. Branch pushes run CI only.
2. [Publish npm release](../.github/workflows/publish.yml) checks the tag and main ancestry, runs reusable CI, verifies and packs `./v1`, checks the exact file list and dry-runs in isolation. Dry-run is not proof of OIDC permission.
3. Inspect the run and its `npm-package` artifact. **Approving the GitHub `npm` deployment authorizes immediate public publication.** No second npm approval. Only this job gets `id-token: write`; it verifies the artifact hash, manifest and plugin identity and publishes with provenance without checking out source or running package scripts.
4. Check `npm view @compn3rd/pi-web-voice@1.0.0 version dist.integrity dist.attestations` against the approved tarball and verify provenance points to the tagged commit and workflow. Only then publish the GitHub release. On failure check registry state before retrying; never overwrite a release, move a tag without approval, or fall back to credentials.
