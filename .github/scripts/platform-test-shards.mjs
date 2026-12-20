import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const element = "@microsoft/fast-element";
const browsers = ["chromium", "firefox", "webkit"];

export function selectSince(baseRef, changedFiles) {
    if (
        !baseRef ||
        changedFiles.some(
            file =>
                file === ".github/workflows/ci-validate-platforms.yml" ||
                file.startsWith(".github/scripts/platform-test-shards."),
        )
    ) {
        return undefined;
    }

    return `origin/${baseRef}`;
}

export function createShardPlan(packageTasks, shard) {
    const browser = browsers.find(name => shard === `core-${name}`);
    if (!browser && shard !== "integration") {
        throw new Error(`Unknown platform test shard: ${shard}`);
    }

    const commands = [];
    for (const { package: workspace, task, workingDirectory } of packageTasks) {
        if (task !== "test:node" && task !== "test:playwright") continue;

        const core = workspace === element && task === "test:playwright";
        if (browser && !core) continue;

        const command = { workspace, task, workingDirectory };
        if (core) {
            command.config = browser
                ? "playwright.config.ts"
                : "playwright.declarative.config.ts";
            if (browser) command.browser = browser;
        }
        commands.push(command);
    }

    return commands;
}

function main() {
    const shard = process.env.TEST_SHARD;
    const planPath = join(
        process.env.RUNNER_TEMP || tmpdir(),
        `fast-platform-${shard}.json`,
    );

    if (process.argv[2] === "plan") {
        const baseRef = process.env.BASE_REF;
        const changedFiles = baseRef
            ? execFileSync(
                  "git",
                  ["diff", "--name-only", `origin/${baseRef}...HEAD`, "--"],
                  { cwd: root, encoding: "utf8" },
              ).split(/\r?\n/)
            : [];
        const since = selectSince(baseRef, changedFiles);
        const graphPath = `${planPath}.graph.json`;
        const env = { ...process.env };
        delete env.LAGE_FILTER_SINCE;
        execFileSync(
            process.execPath,
            [
                fileURLToPath(
                    new URL("../../node_modules/lage/dist/lage.js", import.meta.url),
                ),
                "info",
                "test:node",
                "test:playwright",
                "--output-file",
                graphPath,
                ...(since ? ["--since", since] : []),
            ],
            {
                cwd: root,
                env,
                stdio: "inherit",
            },
        );
        const graph = JSON.parse(readFileSync(graphPath, "utf8"));
        const plan = { since, commands: createShardPlan(graph.packageTasks, shard) };
        writeFileSync(planPath, JSON.stringify(plan));
        if (process.env.GITHUB_OUTPUT) {
            appendFileSync(
                process.env.GITHUB_OUTPUT,
                `run=${plan.commands.length > 0}\nsince=${since ?? ""}\n`,
            );
        }
        console.log(JSON.stringify(plan, null, 2));
    } else if (process.argv[2] === "run") {
        const { commands } = JSON.parse(readFileSync(planPath, "utf8"));
        for (const { workspace, task, workingDirectory, config, browser } of commands) {
            console.log(`Running ${workspace} ${config ?? task} ${browser ?? ""}`);
            if (config) {
                execFileSync(
                    process.execPath,
                    [
                        fileURLToPath(
                            new URL(
                                "../../node_modules/@playwright/test/cli.js",
                                import.meta.url,
                            ),
                        ),
                        "test",
                        "--config",
                        config,
                        ...(browser ? ["--project", browser] : []),
                    ],
                    { cwd: resolve(root, workingDirectory), stdio: "inherit" },
                );
            } else {
                execFileSync("npm", ["run", task, "--workspace", workspace], {
                    cwd: root,
                    shell: process.platform === "win32",
                    stdio: "inherit",
                });
            }
        }
    } else {
        throw new Error("Expected plan or run.");
    }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
    main();
}
