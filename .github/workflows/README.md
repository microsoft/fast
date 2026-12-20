# Testing

To test workflows, use the GitHub CLI and trigger the workflow from a branch.

For more information see the [GitHub CLI documentation](https://cli.github.com/manual/gh_workflow_run).

## Draft Pull Requests

All CI workflows that run against pull requests are configured to skip draft PRs:

- **GitHub Actions** (`ci-validate-pr.yml`, `ci-validate-platforms.yml`, `ci-validate-rust.yml`): The `pull_request` trigger includes `ready_for_review` in its event types, and each job has a condition that skips execution when the PR is a draft. When a draft PR is marked as ready for review, the workflows will automatically trigger.
- **Azure Pipelines** (`azure-pipelines-bench.yml`, `azure-pipelines-ci.yml`): The `pr` trigger uses `drafts: false` to prevent pipeline runs on draft PRs.

## Rust formatting

`ci-validate-rust.yml` and `azure-pipelines-ci.yml` install `rustfmt` and check both
Rust crates before building or testing. CI fails when formatting changes are
needed; the checks do not modify files.

Run the same checks locally from the repository root:

```bash
cargo fmt --manifest-path crates/microsoft-fast-build/Cargo.toml -- --check
cargo fmt --manifest-path crates/microsoft-fast-convert/Cargo.toml -- --check
```

To apply formatting, run these commands without `-- --check` and commit the
resulting changes. Existing draft-PR exclusions remain unchanged.

## Cross-platform browser shards

`ci-validate-platforms.yml` runs four independent shards on each of Ubuntu,
Windows and macOS:

| Shard | Coverage |
| --- | --- |
| `core-chromium` | FAST Element core tests in Chromium |
| `core-firefox` | FAST Element core tests in Firefox |
| `core-webkit` | FAST Element core tests in WebKit |
| `integration` | Affected Node suites, FAST Element declarative tests and other workspaces' browser suites |

Integration browser suites still use all three browsers. Node suites run once
per OS, not once per browser. Worker counts, retries, test isolation and local
package scripts are unchanged. Each shard builds its own workspace outputs;
core shards install only their selected browser.

The planner reads `lage info test:node test:playwright` with the PR base as
`--since`, preserving Lage's affected-task and dependency selection. Empty shards
skip Rust tool installation, builds and browser installation. Pushes, scheduled
runs and manual dispatches use the full graph. Changes to this workflow or its
planner/tests also force the full graph so CI infrastructure changes exercise
their own browser paths rather than being ignored by Lage's `.github/**` rule.

The three existing `cross-platform_cross-browser (<os>)` check names are retained
as aggregate gates. They require every shard to succeed, including on failure or
cancellation; a successful integration shard cannot hide a failed core browser.
Test output streams directly instead of waiting for a whole package's combined
browser suites to finish.

Planner regression tests run in the workflow and can be run locally:

```bash
node --test .github/scripts/platform-test-shards.test.mjs
```

## Continuous Deployment

Nightly publishing is coordinated across GitHub Actions and Azure Pipelines so that npm credentials never leave the Azure environment. GitHub Releases are the source of truth, and `deployed/<tag>` git marker tags track which releases have already been published.

- **`cd-github-releases.yml`** (GitHub Actions) runs nightly via cron (`0 8 * * *` UTC, ~12am PST) and on `workflow_dispatch`. It does **not** bump versions or push source changes to `main` — version bumps land on `main` through ordinary human-authored pull requests (for example, by running `npm run bump` locally and opening a PR). The cron is scheduled ~1 hour before the Azure CD pipeline (09:00 UTC) so any GitHub releases this job creates are picked up by that same night's publish run. The workflow has two jobs:
  1. **`detect`** — checks out `main` with `fetch-depth: 0` and runs [`build/scripts/create-github-releases.mjs --check-only`](../../build/scripts/create-github-releases.mjs). The script walks the workspaces tree (no `npm ci` required), computes `${name}_v${version}` for every non-private workspace, and emits `hasMissingReleases=true` if any of those git tags do not yet exist.
  2. **`release`** runs only when missing releases exist. Installs Node, the Rust toolchain (for `cargo package`), and the npm workspace dependencies, builds the repo, then runs the script in default mode. For every missing release the script: packs the npm tarball into `publish_artifacts_npm/`, packs any paired Rust crates into `publish_artifacts_crates/`, and creates the GitHub release with all assets attached via `gh release create --target <sha>`. `@microsoft/fast-build` is a bundled release: it uses one npm package, one tag, and one GitHub release containing both `microsoft-fast-build` and `microsoft-fast-convert` crate assets. The `gh` CLI creates the git tag atomically with the release, so "tag exists" and "release exists" are always the same fact — a failed release is safely retried on the next workflow run, with no orphan tag stranded behind. The script errors if a paired crate's version does not match the npm package's version — but this is purely a safety net: the [`postbump` hook in `beachball.config.js`](../../beachball.config.js) rewrites each crate's `Cargo.toml` (and the matching entry in `Cargo.lock`) automatically whenever `npm run bump` bumps the paired npm package, so they stay in sync from the same commit.
- **`azure-pipelines-cd.yml`** (Azure Pipelines) runs every night at **1am PST (`0 9 * * *` UTC)** with `always: true` so it still runs on no-op nights (it is checking external GitHub state, not repo commits). It is split into two stages so the heavy publish work is skipped on no-op nights:
  1. **`Check`** — runs [`build/scripts/download-github-releases.mjs --check-only`](../../build/scripts/download-github-releases.mjs). The script walks the current publishable workspaces, keeps only workspaces whose current `${name}_v${version}` release tag exists, filters out tags that already have a `deployed/<tag>` counterpart, and emits Azure Pipelines output variables for the overall deployment decision, npm dist-tag, and each package-specific release tag. No network calls to GitHub, npm, or crates.io are needed.
  2. **`Package`** — depends on `Check` and runs only when `needsDeployment == 'true'`. Its `PrepareReleaseInputs` job downloads undeployed release assets through the `fast` GitHub service connection, sorts them into `publish_artifacts_npm/` (`.tgz`) and `publish_artifacts_crates/` (`.crate`), configures the detected npm dist-tag, and publishes those files as a governed pipeline artifact. The checkout-free `Deploy` release job consumes that artifact through `templateContext.inputs`, then `FAST.Release.PipelineTemplate.yml@fastPipelines` performs the actual `npm publish` / `cargo publish`. After publishing succeeds, the ordinary `MarkDeployed` job checks out the repository and pushes a `deployed/<tag>` marker for each release. The next nightly run sees those markers and skips the corresponding releases.

Both scripts are thin Node.js wrappers around existing CLI tools and repository metadata — no extra npm dependencies and no custom GitHub API client. Idempotency is enforced entirely through git tags (`${name}_v${version}` on the GitHub side, `deployed/${name}_v${version}` on the Azure side), so neither side needs to talk to npm.org or crates.io to decide whether work is required.

`MarkDeployed` requires the `Deploy` job's exact `Succeeded` result. Azure's
`succeeded()` also accepts `SucceededWithIssues`, so it is insufficient on its own:
publication failures must not produce deployment markers, even if a shared template
allows a task to continue on error. The shared release template must propagate npm
and Rust publishing failures and wait for release completion.

If a failed publish was incorrectly marked deployed, first fix the publishing failure
and verify the affected package versions in their registries. A maintainer can then
remove only the erroneous `deployed/<tag>` marker and rerun CD, preserving the release
tag and GitHub release. Check every artifact in a bundled release before retrying;
one registry may already have accepted its artifact. Do not remove markers for
successfully published releases.

### Adding a publishable package

#### FAST Build native bundle

`native-packages.yml` builds six native packages from the same checkout as
the parent release: macOS arm64/x64, Windows arm64/x64 MSVC and Linux arm64/x64
glibc. Linux binaries use an Ubuntu 22.04 build baseline, with an explicit
glibc 2.35 symbol-version ceiling. ARM64 Linux tarballs are qualified on an
ARM64 runner rather than tested through an x64 process.
Every exact tarball and binary is qualified on Node 22.18.0, Node 24 and Node 26, including
an isolated packed-package consumer. The release job additionally runs the packed
test with freshly built compiler WASM, exercising compilation and the CLI.

Platform manifests live under `packages/fast-build/native/`. They are deliberately
not npm workspaces: npm rejects unsupported-platform workspaces even when reached
through optional dependencies. Root optional `file:` dependencies permit clean
local installs without querying unpublished native package versions. The published
parent uses exact-version optional dependencies; each native manifest specifies
`os`, `cpu`, and, on Linux, `libc`. The Beachball parent postbump hook synchronizes
all native versions and exact pins in manifests and the npm lockfile.

`build-native-host.mjs --package <target> --target <rust-triple>` stages the binary
and generated identity metadata, then packs the native package and records the
tarball checksum, source revision, target, version and
Cargo-derived Node-API requirement. Nothing downloads or compiles at install time.
Binary outputs, generated metadata and tarballs are ignored by git.

`cd-github-releases.yml` downloads only its own run's qualified native artifacts.
The release helper verifies their checksums and revision before attaching all six
actual tarballs to the parent `@microsoft/fast-build_v<version>` release, alongside
the parent tarball and paired crates. Native packages have no separate release
tags or deployment markers.

Azure still downloads assets through the `fast` service connection and preserves
1ES SDL and governed release inputs. `PrepareReleaseInputs` separates native
tarballs into `fast-native-release-inputs`, requiring all six for a FAST Build
release. `NativeDeploy` invokes the existing approved
`FAST.Release.PipelineTemplate.yml@fastPipelines` with that artifact. Only its exact
`Succeeded` result permits `Deploy` to publish the parent and other packages using
the same template; `Skipped` is accepted only when no FAST Build release is due.
No npm credentials are added to GitHub. Deployment markers remain conditional on
the final publish job's exact `Succeeded` result. If parent publication fails after
native publication, retry must tolerate native versions already present in npm,
as with any partially published bundled release.

After publishing, run the [parent-only installation smoke check](../../packages/fast-build/docs/native-node-host.md#post-release-installation-smoke-check)
on supported deployment targets. Packed qualification tests deliberately install
the selected native tarball directly; this additional check verifies npm's normal
optional-dependency acquisition from the published parent without a fixture registry.

`cd-github-releases.yml` discovers publishable workspaces automatically from the root `package.json` `workspaces` list, but `azure-pipelines-cd.yml` must be updated because Azure Pipelines cannot create `DownloadGitHubRelease@0` tasks dynamically from the runtime detection output.

The `npm run checkchange` command runs `build/scripts/check-publish-pipeline.mjs` to verify that every non-private workspace has matching Azure CD variables and a conditional `DownloadGitHubRelease@0` task. This guardrail runs in PR validation and fails when a new publishable package is added without updating the publish pipeline.

When adding a new non-private workspace that should publish through CD:

1. Ensure the workspace is included in the root `package.json` `workspaces` list and has a `name` and `version`.
2. If the package has paired crate assets, place each crate at `crates/<crate-name>/Cargo.toml`. By default, `<crate-name>` is the npm package name with the leading `@` removed and `/` replaced by `-`. `@microsoft/fast-build` is the special bundled release and pairs with both `crates/microsoft-fast-build/Cargo.toml` and `crates/microsoft-fast-convert/Cargo.toml`.
3. Add package-specific output variables to the `Package` stage in `azure-pipelines-cd.yml`. The output prefix is generated from the npm package name by converting `@microsoft/<name>` to camel case. For example, `@microsoft/fast-foo` emits `fastFooNeedsDeployment` and `fastFooReleaseTag`.
4. Add a conditional `DownloadGitHubRelease@0` task to `PrepareReleaseInputs` using the `fast` GitHub service connection, `defaultVersionType: 'specificTag'`, and the package's `$(<prefix>ReleaseTag)` variable. Release jobs cannot check out source or directly acquire undeclared dependencies, so all downloaded assets must remain part of the governed `fast-release-inputs` pipeline artifact.
5. Confirm the artifact sorting step still covers the package assets. Packages should attach `.tgz` assets, and paired crates should also attach `.crate` assets.

Example Azure additions for `@microsoft/fast-foo`:

```yml
variables:
  fastFooNeedsDeployment: $[ stageDependencies.Check.CheckVersion.outputs['deploymentCheck.fastFooNeedsDeployment'] ]
  fastFooReleaseTag: $[ stageDependencies.Check.CheckVersion.outputs['deploymentCheck.fastFooReleaseTag'] ]

steps:
- task: DownloadGitHubRelease@0
  displayName: "Download @microsoft/fast-foo release assets"
  condition: and(succeeded(), eq(variables['fastFooNeedsDeployment'], 'true'))
  inputs:
    connection: fast
    userRepository: microsoft/fast
    defaultVersionType: 'specificTag'
    version: '$(fastFooReleaseTag)'
    downloadPath: '$(System.ArtifactsDirectory)'
```