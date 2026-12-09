# Releasing

CI packs the package with `npm pack` and uploads the tarball as the
`npm-package` artifact of every run. The release workflow publishes that
tarball.

## First publish (done)

0.0.0 was published by hand as a placeholder, from a separate folder, because
npm trusted publishing cannot create a package. npm staged that first publish:
the registry lists a stub version `0.0.0-stage` next to 0.0.0, and both stay
listed in the package's versions. The placeholder holds no library code.

0.1.0 was the first real release. It was published by the release workflow from
the `v0.1.0` tag (run 48368242947), through trusted publishing with provenance:
`npm view xcode-project@0.1.0 dist.attestations` lists a SLSA provenance
attestation. npm took a few minutes to list the version after the publish step
succeeded.

0.1.1 was released the same way from the `v0.1.1` tag, with provenance.

To publish by hand again, from the CI artifact of the commit being released:

```sh
gh run download <run-id> --repo appandflow/xcode-project --name npm-package --dir release
npm login
npm publish ./release/xcode-project-<version>.tgz --access public
```

The `./` matters: without it npm reads `release/...` as a GitHub repository.

## Trusted publisher

Set once on npmjs.com (package Settings, Trusted Publisher):

| Field                | Value             |
| -------------------- | ----------------- |
| Publisher            | GitHub Actions    |
| Organization or user | `appandflow`      |
| Repository           | `xcode-project`   |
| Workflow filename    | `release.yml`     |
| Environment name     | (empty)           |

## Tag-driven releases

1. Bump `version` in `package.json` and merge it to `main`.
2. Tag the merge commit `v<version>` and push the tag.

The workflow checks that the tag matches the package version and that the
version is not on npm yet; when it already is, it stops there with a notice
and succeeds. Otherwise it runs CI on the tag and publishes the CI-built
tarball with provenance through npm trusted publishing. It needs no npm
token.
