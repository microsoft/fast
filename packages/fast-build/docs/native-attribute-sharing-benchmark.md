# Native attribute-variant sharing

## Decision

Retain one decoded attribute list when an operation's plain/hydrated tag variants
or entry/ordinary host variants have identical wire values. An absent alternate
borrows the primary list. Differing variants remain independently decoded.
Synthesized public component hosts use the same representation.

The production benefit is **smaller retained plans**, not a demonstrated general
rendering speedup. Authored-host and component-registry fixtures retain
14.8-15.5% fewer allocator-requested bytes. Warm Node delivery remains close to
baseline, with small observed regressions disclosed below. This is useful for
workers holding many independently loaded page/component artifacts; it is not a
reason to replace reusable component templates with expanded markup.

No artifact schema, public API, CPU target, output buffering, request-state cache
or global string interner changes. Lists acquire no additional reference counts.
The primary is fully decoded before equality is considered. Equal malformed
lists still fail; differing alternatives and unreachable bodies remain fully
validated. Logical step/output/metadata budgets are unchanged.

## Controlled comparison

Measured November 30, 2026 on a shared Apple M3 Pro, macOS 27.2.1 ARM64,
Rust 1.93.1 / LLVM 21.1.8 and Node 22.22.1.

- Baseline: main `05e57fe02fe1c75d901c8bd26246b2955ea0f641`.
  The separate composite-literal optimization in #7868 is excluded.
- Default locked release builds, isolated target directories,
  `CARGO_BUILD_JOBS=2`, `CARGO_INCREMENTAL=0`, no Rust/profile/CPU overrides.
  Addons use `--features node-host --lib`; Rust examples do not enable `node-host`.
- The extended `native-shadow-benchmark` example is identical on both sides.
  The Node lifecycle runner is unchanged.
- Builds and tests finish before sequential timing passes. Baseline/candidate
  process order alternates by round. Ten paired final rounds follow three-round
  screens and three-round same-binary A/A controls.
- Allocation tracking runs separately: three rounds, fresh-JSON and prepared
  requests. These are allocator-requested bytes, not RSS, copied bytes or
  allocator overhead. Post-result retention excludes the already resident plan
  and prepared state.
- Every Rust result is compared as complete owned HTML outside its timer.
  Node workers verify three changing states on one handle; Buffer and complete
  string delivery use independent fresh processes and warmups. Complex Node
  expectations are frozen baseline outputs, not an independent correctness
  oracle; small/static controls also have independently authored expectations.
  Existing correctness suites remain the independent behavioral coverage.

### Fixture meaning

`static-authored-hosts-N` has N separately authored card hosts with static
class/style/id/data attributes, image/link URLs, light DOM and bound labels.
`registry-definitions-N` keeps N public definitions selectable while rendering
a small entry. Counts 100 and 1000 distinguish moderate plans from stress cases.
These are synthetic production-shaped workloads, not captured production traffic.

`reusable-component-1000` renders 1000 cards through one repeat body. Its small
plan is an important counterexample: output size does not establish a large
retained-plan saving. Controls cover binding-heavy plans with different variants,
legacy/v2 markers, small/static pages and excluded DSD hosts.

## Retained plan and allocation diagnostics

Three diagnostic rounds produced identical values on every repetition and both
Rust request boundaries.

| Rust fixture | Baseline retained bytes | Shared retained bytes | Change | Load peak change |
| --- | ---: | ---: | ---: | ---: |
| Authored hosts 100 | 368,660 | 313,942 | -14.84% | -1.95% |
| Authored hosts 1000, either marker mode | 3,686,060 | 3,135,442 | -14.94% | -1.96% |
| Registry definitions 100 | 455,994 | 385,596 | -15.44% | -2.27% |
| Registry definitions 1000 | 4,584,594 | 3,875,196 | -15.47% | -2.29% |
| Reusable component 1000, either marker mode | 6,001 | 5,184 | -13.61% | -2.01% |
| Small page | 1,328 | 1,191 | -10.32% | 0.00% |
| Mostly static | 110,151 | 108,342 | -1.64% | -0.51% |
| Binding heavy | 1,693,783 | 1,691,410 | -0.14% | -0.01% |
| Repeat components 1000 | 7,869 | 7,595 | -3.48% | -0.46% |

Authored/registry load allocation calls fall 1.5-2.7%; total requested load bytes
fall less than retained bytes because transient wire JSON dominates construction.
Peak excess over end-of-construction retained bytes is unchanged except for the
small-page control: its unchanged peak minus smaller retained plan increases this
difference by 137 bytes. This does not remove transient JSON or shrink artifacts.

All 22 fresh/prepared request-memory rows have exactly unchanged allocation calls,
reallocations, requested bytes and peak live bytes. Every row returns to zero
request-retained bytes after dropping its owned result.

The 1000-authored-host saving is 550,618 bytes per independently loaded plan;
the 1000-definition saving is 709,398 bytes. Clones sharing the same existing
`CompiledArtifact` allocation do not multiply that benefit. The reusable
1000-card plan saves only 817 bytes, not a per-render or per-output-card amount.

## Constructor and warmed Rust execution

The `load` pass warms 20 independent constructors, then times 50 independent
`CompiledArtifact::load` calls per process on resident artifact bytes. Rendering,
verification and artifact destruction are outside each constructor timer.
The initial diagnostic plan/prepared state stay resident. This is neither cold
process startup nor filesystem I/O.

Request timing retains the existing fresh-JSON/prepared boundaries: 20 warmups,
100 measured owned results per process, verification/destruction outside the
render timer. Values below compare medians of per-process medians across ten
rounds; negative changes are faster.

| Fixture | Constructor baseline -> shared, ms | Constructor change | Fresh JSON change | Prepared change |
| --- | ---: | ---: | ---: | ---: |
| Authored hosts 100 | 1.2677 -> 1.2497 | -1.42% | +0.91% | +0.77% |
| Authored hosts 1000 | 13.0820 -> 12.8914 | -1.46% | +0.76% | -1.35% |
| Authored hosts 1000 v2 | 13.0924 -> 12.8234 | -2.05% | -0.15% | +0.47% |
| Registry 100 | 1.4765 -> 1.4781 | +0.11% | 0.00% | +14.04% |
| Registry 1000 | 16.1941 -> 15.6286 | -3.49% | +0.12% | 0.00% |
| Reusable component 1000 | 0.0210 -> 0.0207 | -1.49% | +1.01% | -9.27% |
| Reusable component 1000 v2 | 0.0209 -> 0.0205 | -1.60% | -0.62% | +0.20% |
| Small page | 0.0056 -> 0.0056 | -0.37% | 0.00% | 0.00% |
| Mostly static | 0.0943 -> 0.0933 | -1.08% | -0.45% | +0.15% |
| Binding heavy | 12.2597 -> 12.3333 | +0.60% | +1.54% | +2.15% |
| Repeat components 1000 | 0.0338 -> 0.0341 | +0.68% | -0.53% | -0.47% |

The registry-100 prepared change is 0.292 -> 0.333 microseconds, only 41 ns;
percentage comparisons of these sub-microsecond controls are timer-quantized.
Binding-heavy requests show the largest nontrivial observed Rust regression,
about 6-8 microseconds. The reusable prepared-state improvement is specific to
that boundary, not evidence of faster changing-state Node requests.

## Fresh-worker Node lifecycles

Ten final rounds produce 240 measured lifecycle CLI reports and 504 fresh render
workers including calibration. Each mode gets one constructor, first request,
three-state verification, 10 warmup cycles and independently timed warm requests.
Calibration targets 50 ms; iterations count complete three-state cycles, not
individual requests. All final workers exceed the 20 ms minimum duration.

The table gives **median paired candidate/baseline percentage changes**, not
ratios of independently aggregated medians. Negative changes are faster.

| Fixture | Buffer load | String load | Buffer warm | String warm |
| --- | ---: | ---: | ---: | ---: |
| Authored hosts 100 | -1.78% | -1.17% | -2.65% | -0.94% |
| Authored hosts 1000 | -1.40% | +0.58% | -0.89% | -0.77% |
| Authored hosts 1000 v2 | -1.19% | -2.84% | +0.17% | -1.21% |
| Registry 100 | -0.77% | -0.73% | -1.24% | +0.50% |
| Registry 1000 | -0.72% | -1.02% | +0.56% | +0.28% |
| Mixed bound hosts 1000 | +1.62% | +1.39% | -3.90% | -0.59% |
| Mixed bound hosts 1000 v2 | +2.90% | +1.97% | -1.09% | -1.62% |
| Reusable component 1000 | -5.45% | -1.40% | +0.47% | +0.00% |
| Reusable component 1000 v2 | -1.91% | +2.57% | -0.18% | +0.30% |
| Small page | -3.19% | -6.54% | +0.74% | +0.33% |
| Static page | -5.02% | -5.54% | +2.15% | -0.07% |
| DSD selection fallback | -1.28% | -1.73% | +0.18% | +0.72% |

First-render paired changes for authored/reusable/mixed/fallback cases are
approximately -5.3% to +0.1%. Small/static pages instead increase about 10-11%
(2.4-2.6 microseconds); registry-100 first use increases 17-21%
(4.5-6.0 microseconds). These costs occur once per handle and are small compared
with their constructor costs. Do not hide them behind a warm-render average.

Mixed-bound v2 constructor medians are about 26.7 -> 27.4 ms for Buffer and
26.9 -> 27.6 ms for strings: a modest cold-load trade-off where variants differ.
That workload's warm requests do not show a corresponding regression.

### Variability and production interpretation

Same-binary three-round A/A comparisons at the same Node duration target show
larger-workload warm paired changes up to roughly +/-6%, and around -10% to +12%
for approximately one-microsecond pages. First-use A/A variation reaches 25%.
The Rust A/A load comparisons vary by up to 4.1%. These controls do not establish
statistical significance for the small latency changes.

Ship for the deterministic retained-plan reduction and absence of a material
observed production warm-request regression, not for the best latency percentage.
Cold loads of different-variant plans and tiny first requests can be slower.
Long-lived workers with tiny reusable plans receive little absolute benefit;
workers retaining many substantial independent artifacts receive the strongest
benefit. No HTTP throughput, whole-process RSS, cold-cache or Linux/Windows
performance claim follows from these local measurements.

## Reproduce the Rust boundaries

Use the same extended example on baseline and candidate source trees. Build and
test both before measuring; do not time concurrently with builds, tests or
allocation diagnostics:

```sh
CARGO_BUILD_JOBS=2 CARGO_INCREMENTAL=0 cargo build --release --locked \
  --manifest-path crates/microsoft-fast-build/Cargo.toml \
  --target-dir measurements/candidate --example native-shadow-benchmark

measurements/candidate/release/examples/native-shadow-benchmark \
  static-authored-hosts-1000 fresh-json load 50 measurements/load.html
measurements/candidate/release/examples/native-shadow-benchmark \
  static-authored-hosts-1000 fresh-json timing 100 measurements/fresh.html
measurements/candidate/release/examples/native-shadow-benchmark \
  static-authored-hosts-1000 prepared timing 100 measurements/prepared.html
measurements/candidate/release/examples/native-shadow-benchmark \
  static-authored-hosts-1000 prepared memory 5 measurements/memory.html
```

Repeat with the other table fixture names, alternating baseline/candidate order
for ten rounds. Give each process a distinct output path and compare full files.
Use the same binary on both sides for an A/A control. The `load`
pass reports `medianLoadNs`, not a render metric. Allocation reports expose
`retainedRequestedBytes`, `peakLiveRequestedBytes` and
`transientPeakRequestedBytes` (peak minus retained), separately for artifact load,
prepared state and requests.

For Node source preparation, manifest shape and runtime commands, follow the
[unchanged lifecycle workflow](./native-profiling.md#measure-reusable-handle-lifecycles).
Keep artifacts, original state bytes, expected outputs, policy and iteration
counts identical on both sides. Use one sample per mode per paired process and
ten alternating rounds, verifying outputs outside timers.

### Node authored-host reproduction

The following creates the exact authored-100 sources and three states, prepares
them outside runtime measurement, and freezes **baseline-equivalence** goldens.
These are not independent correctness expectations. Set `BASELINE_ADDON` and
`CANDIDATE_ADDON` to the isolated absolute addon paths first:

```js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadNativeHost } from "./packages/fast-build/native-host.mjs";

const dir = resolve(process.env.REPRO_DIRECTORY || "plan-sharing-repro");
mkdirSync(dir);
const json = value => JSON.stringify(value, null, 2) + "\n";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const write = (name, value) =>
    writeFileSync(`${dir}/${name}`, value, { flag: "wx" });
const card = i =>
    `<sharing-card id="card-${i}" class="card featured" style="display:grid;grid-template-columns:48px 1fr;gap:12px;padding:16px;border:1px solid #ddd" data-category="catalog" aria-label="Product ${i}" title="Catalog card ${i}"><a class="card-link" href="https://example.test/catalog/${i}?view=card&amp;source=bench" title="{{label}}"><img src="https://example.test/images/${i}.png" alt="Product ${i}" width="48" height="48"></a></sharing-card>`;
const templates = {
    "sharing-card":
        '<article class="card-body" style="display:block;padding:8px" data-kind="product"><h2>{{label}}</h2><slot></slot></article>',
    "sharing-root": Array.from({ length: 100 }, (_, i) => card(i)).join(""),
};
const states = [
    { label: "Catalog & details" },
    { label: "Changed <catalog> caf\u00e9 \u{1f600}" },
    { label: 'Catalog "revisited"' },
];
write("entry.html", "<sharing-root></sharing-root>");
write("templates.json", json(templates));
states.forEach((state, i) => write(`state-${i}.json`, json(state)));
execFileSync(process.execPath, [
    "packages/fast-build/test/performance/prepare-native-lifecycle.mjs",
    `--entry=${dir}/entry.html`, `--templates=${dir}/templates.json`,
    `--artifact=${dir}/artifact.json`, `--output=${dir}/preparation.json`,
]);
const artifact = readFileSync(`${dir}/artifact.json`);
assert.equal(hash(artifact),
    "046ce6959f78e72adeaa6b4db5bc26b13f06260ca83effefd5315d7ac8756b26");
const Program = loadNativeHost({ addonPath: resolve(process.env.BASELINE_ADDON) });
const program = new Program(artifact, { markersV2: false });
const hashes = [
    "4978d318ae47964f26b7dd845174c0010825e5c9628cf1e403d3e3db71b65567",
    "adcc5a9fad3c6f58957a18fdefbd041adca98e69336acdafa683aaff43213da2",
    "7b955c2765794cba941b36bb339a6c5f0743b6bfc9633c98fa82f4c5d1f6e794",
];
const requests = states.map((_, i) => {
    const output = program.renderEntryJson(readFileSync(`${dir}/state-${i}.json`));
    assert.equal(hash(output), hashes[i]);
    write(`expected-${i}.html`, output);
    return { state: `state-${i}.json`, expected: `expected-${i}.html` };
});
write("manifest.json", json({
    version: 1, artifact: "artifact.json", requests,
    renderOptions: { markersV2: false },
}));
```

Run this module from the repository root with `node --input-type=module` on stdin.
Then run the existing lifecycle CLI once per side/round:

```sh
node packages/fast-build/test/performance/native-lifecycle.mjs \
  --manifest=plan-sharing-repro/manifest.json --native-addon="$BASELINE_ADDON" \
  --samples=1 --iterations=269 --warmup=10 \
  --output=plan-sharing-repro/baseline-round-1.json
```

Alternate addon order for ten rounds and use a new report path each time.
The recorded final cycle counts are 269/28/24 for authored 100/1000/1000-v2,
9992/10435 for registry 100/1000, 20/19 for mixed legacy/v2,
29/26 for reusable legacy/v2, 11595/13188 for small/static and 824 for fallback.
Minimum measured worker durations are 38.979 ms final and 37.180 ms A/A.

For registry variants, replace the root with `<p>{{label}}</p>` and add
`sharing-definition-i: card(i)` for every index. Reusable variants set the root
to `<f-repeat value="{{row in rows}}">` + `card(0)` + `</f-repeat>` and add
`rows: Array(1000).fill(true)` to each state. V2 twins only change render policy.
The fallback case uses authored-100 with `dsd: ["sharing-root"]`.

Mixed-1000 replaces static host class with `class="card {{label}}"`, static
host title with `title="{{label}}"`, and link URLs with `href="{{url}}"`.
State URLs are `https://example.test/search?q=0&view=card`, `null` and
`https://example.test/search?q=2&view=card`. All 2000 tag and 1000 element wire
variant pairs differ, deliberately qualifying the non-sharing path.

### Evidence identities

| Item | SHA-256 |
| --- | --- |
| Shared Rust example source | `bb6349ee4fd706d9f4cff2300f25ac85eab96c47a78a89ecebe89e10ff8ae83e` |
| Unchanged lifecycle runner | `3b4743f6497ffc9a961833938f60f4b6fc79105363aaa6a2bb5cde27e5e93edd` |
| Baseline Rust executable | `b469b542b011f5e716c0dd78e0db4ba6ce2311155defbd2c32d7c7abec24326a` |
| Shared Rust executable | `1d29eda22e46dc13cb0649ef7775d6cccbfaab43655aa7787290a7e9e7ce68b8` |
| Baseline Node addon | `fea795081e8d294578b774404ac2bb7d6ceb3dbe55c2f527da233b6c5a712400` |
| Shared Node addon | `14c88b87f3c5b24593c5f0920195a1614a317af64a8e76ea388059013f535dc2` |

Raw per-process reports, exact output comparisons, source/build receipts,
three-state manifests and paired comparison drivers are retained with the
experiment's `plan-sharing-*` session artifacts. The Rust fixtures and their
untimed contract test live in the committed example; benchmark results are
observations, not portable performance guarantees.
