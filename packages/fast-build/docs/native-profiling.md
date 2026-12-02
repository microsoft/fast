# Profiling native rendering

These are repository development tools, not installed-package runtime APIs.
Run commands from the monorepo root. Use a source-built addon matching the source
being investigated; see the [native hosting guide](./native-node-host.md).
No renderer behavior, artifact format or request API changes are required.

## Measure reusable handle lifecycles

Use `test/performance/native-lifecycle.mjs` for native-only runtime measurements
of a precompiled artifact with changing request state. This is separate from
`bench:server` and `profile:server`: their workloads, report-version-3 timings
and profiling semantics remain unchanged.

Measure build-time preparation separately from execution. Create an authored
`measurements/entry.html` and a `measurements/templates.json` named-definition
mapping accepted by `compileServerArtifact` (`{}` for no named definitions):

```sh
node packages/fast-build/test/performance/prepare-native-lifecycle.mjs \
  --entry=measurements/entry.html --templates=measurements/templates.json \
  --artifact=measurements/server.artifact.json \
  --output=measurements/preparation.json
```

Its report separates `sourceReadMs`, `sourceDecodeMs` (source decoding and template
JSON parsing), `compilerImportMs`, `compileMs` and `artifactWriteMs`.
`compileMs` includes any lazy compiler initialization and artifact Buffer encoding;
module import alone may not initialize WASM. Preparation invokes the build-time
compiler but never renders. The runtime runner has no compiler import; do not
combine preparation with its load/first-use timings.

Provide an artifact, at least two byte-distinct UTF-8 JSON state files and an
independently checked, exact UTF-8 HTML output file for every request. For example,
save this as `measurements/manifest.json`:

```json
{
    "version": 1,
    "artifact": "server.artifact.json",
    "requests": [
        { "state": "state-a.json", "expected": "a.html" },
        { "state": "state-b.json", "expected": "b.html" }
    ]
}
```

Paths in the manifest resolve relative to its directory. Optional `renderOptions`
selects `markersV2`, `attributeNameStrategy`, `dsd`, `maxSteps` and `maxOutputBytes`
for the whole handle; expected outputs must match that policy. State files are
passed as original bytes, without JavaScript parsing or reserialization.

Run from the monorepo root:

```sh
FAST_NATIVE_ADDON="$PWD/crates/microsoft-fast-build/target/node-host/fast-build.node" \
  node packages/fast-build/test/performance/native-lifecycle.mjs \
  --manifest=measurements/manifest.json \
  --samples=3 --iterations=100 --warmup=20 \
  --output=measurements/lifecycle.json
```

Unlike npm workspace script paths, these command-line paths are relative to the
repository root. `--native-addon` can select an explicit addon instead of
`FAST_NATIVE_ADDON`; omitting both uses installed platform-package resolution.
Artifact/report writes refuse overwrite: choose new output paths for each run.
Both tools also print their reports to stdout.

Each sample runs Buffer and complete-string delivery in independent fresh
subprocesses, each constructing one program handle. First-use
rendering is measured before sequence validation and warmup. Warm requests cycle
through the ordered sequence on that same handle; `--iterations` and `--warmup`
count complete sequence cycles, not individual requests. Each boundary warms
independently; string delivery includes UTF-8 output decoding on every request.
Each measured cycle retains its results, then verifies every exact output outside
the timer. Warm timing includes result-array writes, but excludes assertions and
state-file I/O.

The version-1 runtime report separates `hostImportMs` (facade import and addon
loading, not process startup), `artifactReadMs`, `inputReadMs`, `programLoadMs`
(constructor only), `firstRenderMs`, `warmupMs` and
`warmTotalMs`/`warmMsPerRequest`. Artifact/state/expected-output/addon hashes and
handle/request counts identify what was exercised. Warm requests still include
the native fresh-JSON parsing/validation and complete owned output boundary;
handle reuse is not request-state caching.

Treat preparation, loading, first use and warm changing-state delivery as
different costs. This workflow improves lifecycle measurement; it does not
demonstrate a renderer speedup, HTTP throughput, cold filesystem-cache behavior
or leak freedom. Keep source/build identity and boundary-matched evidence when
comparing runs.

## Capture focused profiles

Build the current compiler and addon:

```sh
CARGO_BUILD_JOBS=1 CARGO_INCREMENTAL=0 npm run build -w @microsoft/fast-build
```

Capture the static workloads in fresh worker processes:

```sh
FAST_NATIVE_ADDON="$PWD/crates/microsoft-fast-build/target/node-host/fast-build.node" \
  npm run profile:server -w @microsoft/fast-build -- \
  --workloads=static,largeStaticTemplates \
  --samples=1 --instances=20 --iterations=100 --warmup=20 \
  --profile-duration-ms=1000 \
  --output=./profiles/static-report.json
```

`profile:server` defaults to all four phases and creates a unique
`packages/fast-build/profiles/fast-server-profile-*` directory. CPU profiles persist
after temporary compiler inputs are removed. Open the `.cpuprofile` files with a
compatible V8 CPU-profile viewer. Reports are written exclusively: choose a new
`--output` filename for each run, or omit it to print JSON to stdout.
Paths passed through npm workspace scripts are relative to the package directory.

| Phase | Included work |
|---|---|
| `load` | Repeated artifact reads and program validation/preparation, with the addon already loaded |
| `buffer` | JSON Buffer validation, NAPI, Rust parsing/rendering and owned Buffer output |
| `string` | The complete Buffer boundary plus UTF-8 output decoding |
| `decode` | Decoding one already-rendered Buffer, without another native render |

Use `--profile-phase=buffer` to select one phase. Each diagnostic phase runs for
approximately `--profile-duration-ms` (1–60000 ms); at least one operation completes.
Load passes explicitly collect garbage every 16 constructions to bound native
program allocations that V8 cannot otherwise size. This collection and event-loop
yields are part of diagnostic elapsed time, not an isolated loader benchmark.
Fixed-buffer decoding is a useful attribution probe, not an exact subtraction
estimate of string-delivery overhead: allocation, caching and GC differ.

The ordinary benchmark runs before profiling. Its existing report-version-3
timings still separate compilation, input setup, artifact reading, addon/program
loading, first rendering, warm Buffer rendering and complete string delivery.
The additional `profiles` records are explicitly instrumented diagnostics and must
not be treated as unprofiled benchmark comparisons. `workerProcessMs` includes
these additional passes when profiling is enabled; it is not a startup measurement.
Single-phase reports retain the existing `cpuProfile` path alongside `profiles`.

## Capture native Rust stacks

V8 CPU profiles identify JavaScript and facade overhead but do not resolve Rust
call stacks. Native stacks require an OS sampler and a symbolized addon.
For a separate diagnostic build, retain release debug information:

This creates a different diagnostic binary, not matching symbols for an arbitrary
published addon or an existing crash core. Capture a new reproduction with it and
retain that exact addon and its symbols together. See
[crash investigation and release-symbol availability](./native-node-host.md#matching-release-symbols)
before interpreting or sharing native stacks.

```sh
CARGO_BUILD_JOBS=1 CARGO_INCREMENTAL=0 \
  CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_STRIP=none \
  node packages/fast-build/build-native-host.mjs \
  crates/microsoft-fast-build/target/native-profile-symbols
```

On macOS, add `--native-profiler=sample`:

```sh
FAST_NATIVE_ADDON="$PWD/crates/microsoft-fast-build/target/native-profile-symbols/fast-build.node" \
  npm run profile:server -w @microsoft/fast-build -- \
  --workloads=static,largeStaticTemplates \
  --samples=1 --instances=20 --iterations=100 --warmup=20 \
  --profile-duration-ms=5000 --native-profiler=sample \
  --output=./profiles/native-stacks-report.json
```

Each phase retains a `.sample.txt` beside its V8 CPU profile. On Linux, use
`--native-profiler=perf` instead; this runs `perf record --call-graph dwarf` against
the current worker and produces `.perf.data` files readable with `perf report`.
`perf`, stack-unwinding support and sufficient process-profiling permissions must
already be available. The tool does not install profilers, elevate privileges,
attach to other workloads or change host security settings. Failure is explicit.
OS sampler startup and tail samples can include activity outside the hot loop.
Symbol availability and native profiling permissions depend on the platform.

## Record and interpret evidence

Reports include Node/platform/CPU identity, checkout commit and dirty status,
addon path/hash, artifact sizes/hashes, state hash, output hash and profile paths.
Each phase must reproduce the ordinary render's exact bytes. Keep the Cargo
receipt and symbols with profiles: a checkout commit or binary hash does not by
itself prove that the selected addon was built from those sources.

Start with `static` and `largeStaticTemplates` for literal-output, loading and
string-delivery costs; add `escapedBindings`, `bindings` or `largeState` for state
and escaping work. `shortCircuitConditions` is a synthetic shortcut-friendly case
with long equal-prefix string comparisons on skipped branches. `literalProperties`
is a synthetic static-object-property case whose large unused subtree exposes
literal-copy costs. Neither is representative of all applications.
`--workloads` accepts comma-separated exact names; unknown,
empty or duplicate names fail. Omitting it selects the existing full workload set.
`--markers-v2` and `--attribute-name-strategy` apply consistently to all phases.

Compare unprofiled runs with `npm run bench:server -w @microsoft/fast-build`
using the same workload controls but without `--profile-directory`. Match request
boundaries and rendered bytes, alternate fresh-process samples, and report
regressions as well as improvements. These diagnostics are not HTTP throughput,
cold OS-cache, retained-native-allocation or leak measurements. Process RSS
includes shared mappings and allocator-held pages, and shared machines can have
unrelated workloads; no exclusive-hardware or speedup claim follows from a profile.
