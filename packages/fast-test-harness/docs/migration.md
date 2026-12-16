# Migration guidance

Migration guides cover the current publish, not a permanent history of changes.

## 0.9.0

The optional FAST Build peer requires `^0.26.0`. See the
[0.9 upgrade guide](./migration/fast-test-harness-0.9.md) when updating an existing
installation, the [usage guide](../README.md) for configuration and SSR hosting,
and FAST Build's [migration index](../../fast-build/docs/migration.md)
for artifact deployment.

## Release preparation

Review and delete guides belonging to previous publishes and remove their entries
above. Retain guidance for the publish being prepared. Keep this index even when
empty, noting that there are no migrations for the current publish, so links from
root documents remain valid. Cleanup is a release-preparation step, not automated
by the publishing pipeline.
