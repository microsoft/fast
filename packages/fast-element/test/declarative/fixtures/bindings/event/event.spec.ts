import { expect, test } from "@playwright/test";

test.describe("f-template", async () => {
    test("preserves event identity and return semantics in hydrated and client views", async ({
        page,
    }) => {
        let resume!: () => void;
        const entryReady = new Promise<void>(resolve => {
            resume = resolve;
        });
        await page.route("**/bindings/event/main.ts*", async route => {
            await entryReady;
            await route.continue();
        });
        await page.goto("/fixtures/bindings/event/", { waitUntil: "commit" });
        const slot = page.locator("test-element").locator('slot[name="close"]');
        let originalSlot;
        try {
            await expect(slot).toHaveCount(1);
            originalSlot = await slot.elementHandle();
        } finally {
            resume();
        }
        await page.waitForFunction(
            () =>
                (window as Window & { hydrationCompleted?: boolean }).hydrationCompleted,
        );
        expect(
            await originalSlot?.evaluate(
                node =>
                    node ===
                    document
                        .querySelector("test-element")
                        ?.shadowRoot?.querySelector('slot[name="close"]'),
            ),
        ).toBe(true);

        await page.evaluate(() => {
            const client = document.createElement("test-element");
            client.id = "client";
            document.body.append(client);
        });
        await expect(page.locator("#client").locator('slot[name="close"]')).toHaveCount(
            1,
        );

        const results = await page.evaluate(() =>
            Array.from(document.querySelectorAll("test-element")).flatMap(host => {
                const component = host as HTMLElement & {
                    lastEvent: Event | null;
                    eventResult: boolean | undefined;
                };
                return [true, false, undefined].flatMap(result => {
                    component.eventResult = result;
                    const events: [string, Event][] = [
                        [
                            'slot[name="close"]',
                            new PointerEvent("click", { cancelable: true }),
                        ],
                        [
                            "#keyboard",
                            new KeyboardEvent("keydown", {
                                key: "Enter",
                                cancelable: true,
                            }),
                        ],
                        [
                            "#unknown",
                            new CustomEvent("untyped-custom", {
                                detail: { value: 42 },
                                cancelable: true,
                            }),
                        ],
                    ];
                    return events.map(([selector, event]) => {
                        const dispatched = component
                            .shadowRoot!.querySelector(selector)!
                            .dispatchEvent(event);
                        return {
                            sameEvent: component.lastEvent === event,
                            dispatched,
                            prevented: event.defaultPrevented,
                            expectedAllowed: result === true,
                        };
                    });
                });
            }),
        );
        expect(results).toHaveLength(18);
        for (const result of results) {
            expect(result.sameEvent).toBe(true);
            expect(result.dispatched).toBe(result.expectedAllowed);
            expect(result.prevented).toBe(!result.expectedAllowed);
        }
    });

    test("create an event attribute without arguments", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/event/");
        await hydrationCompleted;

        const customElement = page.locator("test-element");

        let message;
        page.on("console", msg => (message = msg.text()));

        await customElement.locator("button").nth(0).click();

        expect(message).toEqual("no args");
    });
    test("should properly bind events with `this`", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/event/");
        await hydrationCompleted;

        const customElement = page.locator("test-element");

        await expect(customElement).toHaveJSProperty("foo", "bar");

        await customElement.locator("button").nth(1).click();

        await expect(customElement).toHaveJSProperty("foo", "modified-by-click");
    });
    test("create an event attribute with $e argument", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/event/");
        await hydrationCompleted;

        const customElement = page.locator("test-element");

        let message;
        page.on("console", msg => (message = msg.text()));

        await customElement.locator("button").nth(2).click();

        expect(message).toEqual("click");
    });
    test("create an event attribute with $c (context) argument", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/event/");
        await hydrationCompleted;

        const customElement = page.locator("test-element");

        let message;
        page.on("console", msg => (message = msg.text()));

        await customElement.locator("button").nth(3).click();

        expect(message).toEqual("click");
    });
    test("create an event attribute with multiple arguments ($e, $c)", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/event/");
        await hydrationCompleted;

        const customElement = page.locator("test-element");

        let message;
        page.on("console", msg => (message = msg.text()));

        await customElement.locator("button").nth(4).click();

        expect(message).toEqual("click,click");
    });
    test("create an event attribute with $c.event argument", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/bindings/event/");
        await hydrationCompleted;

        const customElement = page.locator("test-element");

        let message;
        page.on("console", msg => (message = msg.text()));

        await customElement.locator("button").nth(5).click();

        expect(message).toEqual("click");
    });
});
