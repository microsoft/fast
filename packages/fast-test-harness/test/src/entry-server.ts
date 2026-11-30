import { createSSRRenderer } from "@microsoft/fast-test-harness/ssr/render.js";
import "../native-addon.mjs";

const { render } = createSSRRenderer({
    tagPrefix: "test",
    components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
    themeStylesheet: "/test-theme.css",
});

export { render };
