import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createShardPlan, selectSince } from "./platform-test-shards.mjs";

const element = "@microsoft/fast-element";
const harness = "@microsoft/fast-test-harness";
const shards = ["core-chromium", "core-firefox", "core-webkit", "integration"];
const task = (workspace, task) => ({
    package: workspace,
    task,
    workingDirectory: `packages/${workspace.split("/")[1]}`,
});

test("splits core browsers while running Node and integration suites only once", () => {
    const tasks = [
        task(element, "build"),
        task(element, "test:node"),
        task(harness, "test:node"),
        task(element, "test:playwright"),
        task(harness, "test:playwright"),
        task("@microsoft/another-workspace", "test:playwright"),
    ];
    const plans = shards.map(shard => createShardPlan(tasks, shard));
    for (const [index, browser] of ["chromium", "firefox", "webkit"].entries()) {
        assert.deepEqual(plans[index], [
            {
                workspace: element,
                task: "test:playwright",
                workingDirectory: "packages/fast-element",
                config: "playwright.config.ts",
                browser,
            },
        ]);
    }
    assert.deepEqual(
        plans[3].map(({ workspace, task, config, browser }) => ({
            workspace,
            task,
            config,
            browser,
        })),
        [
            { workspace: element, task: "test:node" },
            { workspace: harness, task: "test:node" },
            {
                workspace: element,
                task: "test:playwright",
                config: "playwright.declarative.config.ts",
            },
            { workspace: harness, task: "test:playwright" },
            { workspace: "@microsoft/another-workspace", task: "test:playwright" },
        ].map(command => ({ config: undefined, browser: undefined, ...command })),
    );
});

test("narrow changes do not reintroduce unaffected core or Node tests", () => {
    const tasks = [task(harness, "test:playwright")];
    for (const shard of shards.slice(0, 3)) {
        assert.deepEqual(createShardPlan(tasks, shard), []);
    }
    assert.deepEqual(createShardPlan(tasks, "integration"), [
        {
            workspace: harness,
            task: "test:playwright",
            workingDirectory: "packages/fast-test-harness",
        },
    ]);
});

test("empty affected graphs skip every shard and invalid shards fail closed", () => {
    for (const shard of shards) assert.deepEqual(createShardPlan([], shard), []);
    assert.throws(
        () => createShardPlan([], "core-safari"),
        /Unknown platform test shard/,
    );
});

test("keeps PR base filtering but validates sharding changes against the full graph", () => {
    assert.equal(
        selectSince("features/example", ["packages/example/src/a.ts"]),
        "origin/features/example",
    );
    assert.equal(selectSince("main", [".github/workflows/README.md"]), "origin/main");
    for (const file of [
        ".github/workflows/ci-validate-platforms.yml",
        ".github/scripts/platform-test-shards.mjs",
        ".github/scripts/platform-test-shards.test.mjs",
    ]) {
        assert.equal(selectSince("main", [file]), undefined);
    }
    assert.equal(selectSince(undefined, []), undefined);
});

test("full-run CLI planning does not pass an empty or inherited since filter to Lage", () => {
    const directory = mkdtempSync(join(tmpdir(), "fast-platform-plan-"));
    try {
        execFileSync(
            process.execPath,
            [
                fileURLToPath(new URL("./platform-test-shards.mjs", import.meta.url)),
                "plan",
            ],
            {
                env: {
                    ...process.env,
                    BASE_REF: "",
                    TEST_SHARD: "integration",
                    RUNNER_TEMP: directory,
                    GITHUB_OUTPUT: join(directory, "outputs"),
                    LAGE_FILTER_SINCE: "origin/main",
                },
                stdio: "pipe",
            },
        );
        const plan = JSON.parse(
            readFileSync(join(directory, "fast-platform-integration.json"), "utf8"),
        );
        assert.equal(plan.since, undefined);
        assert.ok(plan.commands.some(command => command.task === "test:node"));
        assert.ok(
            plan.commands.some(
                command => command.config === "playwright.declarative.config.ts",
            ),
        );
        assert.equal(
            readFileSync(join(directory, "outputs"), "utf8"),
            "run=true\nsince=\n",
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});
