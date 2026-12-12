import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { ignorePatterns } = require("../../beachball.config.js");
const cli = join(dirname(require.resolve("beachball/package.json")), "bin/beachball.js");

function checkChangedFile(filename) {
    const directory = mkdtempSync(join(tmpdir(), "fast-checkchange-"));
    try {
        const git = (...args) => {
            const result = spawnSync("git", args, { cwd: directory, encoding: "utf8" });
            assert.equal(result.status, 0, result.stderr);
        };
        mkdirSync(join(directory, "packages/example/src"), { recursive: true });
        writeFileSync(
            join(directory, "package.json"),
            JSON.stringify({
                name: "fixture",
                private: true,
                workspaces: ["packages/*"],
                repository: { type: "git", url: directory },
            }),
        );
        writeFileSync(
            join(directory, "package-lock.json"),
            JSON.stringify({ name: "fixture", lockfileVersion: 3, packages: {} }),
        );
        writeFileSync(
            join(directory, "packages/example/package.json"),
            JSON.stringify({ name: "example", version: "1.0.0" }),
        );
        writeFileSync(
            join(directory, "beachball.config.js"),
            `module.exports = ${JSON.stringify({ ignorePatterns })};`,
        );
        for (const file of ["DESIGN.md", "README.md", "src/index.js"]) {
            writeFileSync(join(directory, "packages/example", file), "");
        }
        git("init", "--quiet");
        git("add", ".");
        git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--quiet",
            "-m",
            "Baseline",
        );
        git("branch", "-M", "main");
        git("remote", "add", "origin", directory);
        git("update-ref", "refs/remotes/origin/main", "HEAD");
        git("switch", "--quiet", "-c", "change");
        writeFileSync(join(directory, "packages/example", filename), "Changed\n");
        git("add", ".");
        git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--quiet",
            "-m",
            "Change",
        );
        return spawnSync(
            process.execPath,
            [cli, "check", "--branch", "origin/main", "--verbose"],
            {
                cwd: directory,
                encoding: "utf8",
            },
        );
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

test("DESIGN.md-only changes do not require a change file", () => {
    const result = checkChangedFile("DESIGN.md");
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

for (const filename of ["README.md", "src/index.js"]) {
    test(`${filename} changes still require a change file`, () => {
        const result = checkChangedFile(filename);
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stdout + result.stderr, /Change files are needed/);
    });
}
