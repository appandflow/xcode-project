# Releasing

CI packs the package with `npm pack` and uploads the tarball as the
`npm-package` artifact of every run. The release workflow publishes that
tarball.

## First publish

npm trusted publishing cannot create a package, so the first version of
`xcode-project` has to be published by hand. That was a placeholder, 0.0.0,
published from a separate folder, so that the package exists on npm and a
trusted publisher can be attached to it.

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
