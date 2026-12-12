import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
    testDir: "./test/declarative/fixtures",
    testMatch: "**/*.spec.ts",
    retries: 3,
    projects: [
        ["", "Desktop Chrome"],
        ["-firefox", "Desktop Firefox"],
        ["-webkit", "Desktop Safari"],
    ].flatMap(([name, device]) => [
        {
            name: `declarative${name}`,
            use: { ...devices[device], baseURL: "http://localhost:5174" },
        },
        {
            name: `declarative-fast-convert${name}`,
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
            command: "npm run test-server:declarative -- --mode fast-convert --port 5175",
            port: 5175,
            reuseExistingServer: !process.env.CI,
        },
    ],
});
