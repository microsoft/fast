# Migration guidance

Migration guides cover the current publish, not a permanent history of changes.
For current APIs and behavior, see the [native artifact contract](./server-modules.md).

## Unreleased

- [Native-host loading options](./migration/native-host-options.md): replace
  positional custom addon paths with the loader options object.

## 0.23.1

No migrations are required for this publish. Native artifact schemas and public
APIs remain unchanged; see the [native hosting guide](./native-node-host.md)
for deployment requirements.

## Release preparation

Review and delete guides belonging to previous publishes and remove their entries
above. Retain guidance for the publish being prepared. Keep this index even when
empty, noting that there are no migrations for the current publish, so links from
root documents remain valid. Cleanup is a release-preparation step, not automated
by the publishing pipeline.
