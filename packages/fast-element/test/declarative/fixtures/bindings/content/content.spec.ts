import { expect, test } from "@playwright/test";

test.describe("f-template", async () => {
    test("updates raw HTML in hydrated and client-created instances", async ({
        page,
    }) => {
        await page.goto("/fixtures/bindings/content/");
        await page.waitForFunction(() => (window as any).hydrationCompleted === true);
        const hydrated = page.locator("test-element-unescaped");
        expect(
            await hydrated.evaluate(
                element => element.shadowRoot!.querySelector("div")?.innerHTML,
            ),
        ).toBe("<p>Hello world</p>");
        expect(
            await page.evaluate(() => (window as any).htmlPolicyCalls),
        ).toBeGreaterThan(0);
        await page.evaluate(() => {
            document.body.append(document.createElement("test-element-unescaped"));
        });
        const instances = page.locator("test-element-unescaped");
        await expect(instances).toHaveCount(2);
        await instances.evaluateAll(elements => {
            for (const element of elements) {
                (element as HTMLElement & { html: string }).html = "<p>Updated HTML</p>";
            }
        });
        for (const instance of await instances.all()) {
            await expect(instance.locator("div > p")).toHaveText("Updated HTML");
        }
    });

    test("renders the raw HTML property target without JavaScript", async ({
        browser,
        baseURL,
    }) => {
        const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
        try {
            await page.goto("/fixtures/bindings/content/");
            await expect(
                page.locator("test-element-unescaped").locator("div > p"),
            ).toHaveText("Hello world");
        } finally {
            await page.close();
        }
    });

    test("preserves server binding targets through hydration and escapes reactive text", async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        let release!: () => void;
        const registration = new Promise<void>(resolve => {
            release = resolve;
        });
        await page.route("**/bindings/content/main.ts", async route => {
            await registration;
            await route.continue();
        });
        let serverNodes;
        try {
            await page.goto("/fixtures/bindings/content/", { waitUntil: "commit" });
            await page.waitForFunction(
                () =>
                    document.querySelector("test-element")?.shadowRoot &&
                    document.querySelector("test-element-unescaped")?.shadowRoot,
            );
            serverNodes = await page.evaluateHandle(() => {
                const host = document.querySelector("test-element")!;
                const root = host.shadowRoot!;
                const paragraph = document
                    .querySelector("test-element-unescaped")!
                    .shadowRoot!.querySelector("p")!;
                return {
                    host,
                    root,
                    text: Array.from(root.childNodes).find(
                        node => node.nodeType === Node.TEXT_NODE,
                    ),
                    paragraph,
                    rawTarget: paragraph.parentElement,
                };
            });
            expect(
                await serverNodes.evaluate(({ host, root, paragraph }) => ({
                    attribute: host.getAttribute("text"),
                    text: root.textContent,
                    rawText: paragraph.textContent,
                    registered: customElements.get("test-element") !== undefined,
                })),
            ).toEqual({
                attribute: "Hello world",
                text: "Hello world",
                rawText: "Hello world",
                registered: false,
            });
        } finally {
            release();
        }
        await page.waitForFunction(() => (window as any).hydrationCompleted === true);
        expect(
            await serverNodes.evaluate(({ host, root, text, rawTarget }) => ({
                root: host.shadowRoot === root,
                text: text?.parentNode === root && text.textContent === "Hello world",
                rawTarget:
                    rawTarget ===
                    document
                        .querySelector("test-element-unescaped")!
                        .shadowRoot!.querySelector("div"),
            })),
        ).toEqual({ root: true, text: true, rawTarget: true });

        const text = "caf\u00e9 \u{1f600} &<>\"'\n  spaced";
        await page.locator("test-element").evaluate((element, value) => {
            element.setAttribute("text", value);
        }, text);
        await expect
            .poll(() =>
                page
                    .locator("test-element")
                    .evaluate(element => element.shadowRoot!.textContent),
            )
            .toBe(text);
        expect(await serverNodes.evaluate(({ root }) => root.children.length)).toBe(0);
        expect(errors).toEqual([]);
        await serverNodes.dispose();
    });

    test("create a binding", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/content/");
        await hydrationCompleted;

        const customElement = page.locator("test-element");

        await expect(await customElement.getAttribute("text")).toEqual("Hello world");
        await expect(customElement).toHaveText("Hello world");

        await page.evaluate(() => {
            const customElement = document.getElementsByTagName("test-element");
            customElement.item(0)?.setAttribute("text", "Hello pluto");
        });

        await expect(await customElement.getAttribute("text")).toEqual("Hello pluto");
        await expect(customElement).toHaveText("Hello pluto");
    });
    test("create an unescaped binding", async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/content/");
        await hydrationCompleted;

        const customElement = page.locator("test-element-unescaped");

        expect(await customElement.locator("p").count()).toEqual(1);
        await expect(customElement).toHaveText("Hello world");

        await page.evaluate(() => {
            document.body.append(document.createElement("test-element-unescaped"));
        });
        const clientElement = page.locator("test-element-unescaped").nth(1);
        await expect(clientElement.locator("p")).toHaveCount(1);
        await expect(clientElement).toHaveText("Hello world");
        expect(errors).toEqual([]);
    });
});
