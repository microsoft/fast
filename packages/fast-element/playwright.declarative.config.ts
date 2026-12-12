import { defineConfig, devices } from "@playwright/test";
import { convertedFixtures } from "./scripts/declarative/build-fixtures.utilities.js";

export default defineConfig({
    testDir: "./test/declarative/fixtures",
    testMatch: "**/*.spec.ts",
    retries: 3,
    projects: [
        ["chromium", "Desktop Chrome"],
        ["firefox", "Desktop Firefox"],
        ["webkit", "Desktop Safari"],
    ].flatMap(([name, device]) => [
        {
            name,
            use: { ...devices[device], baseURL: "http://localhost:5174" },
        },
        {
            name: `${name}-converted`,
            testMatch: convertedFixtures.map(fixture => `**/${fixture}/*.spec.ts`),
            use: { ...devices[device], baseURL: "http://localhost:5175" },
        },
    ]),
    webServer: [
        {
            command: "npm run test-server:declarative",
            port: 5174,
            reuseExistingServer: !process.env.CI,
        },
        {
            command: "npm run test-server:declarative -- --port 5175",
            port: 5175,
            env: { FAST_TEMPLATE_MODE: "converted" },
            reuseExistingServer: !process.env.CI,
        },
    ],
});
