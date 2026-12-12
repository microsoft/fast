import type { Locator } from "@playwright/test";
import { expect, test } from "../../../test.js";

test.describe("f-template", () => {
    let element: Locator;
    test.beforeEach(async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/directives/slotted/");
        await hydrationCompleted;
        element = page.locator("test-element");
    });

    test("create a slotted directive", async () => {
        await expect(element).toHaveJSProperty("classList.length", 2);

        await element.evaluate(node => {
            const newElement = document.createElement("button");
            newElement.slot = "foo";
            node.append(newElement);
        });

        await expect(element).toHaveJSProperty("classList.length", 3);
    });

    test("slotted nodes are filtered by elements()", async () => {
        await expect(element).toHaveJSProperty("slottedNodes.length", 1);
    });

    test("slotted nodes are filtered by elements() with query", async () => {
        await expect(element).toHaveJSProperty("slottedBarNodes.length", 1);
    });

    test("filters newly assigned nodes without recreating server slots", async () => {
        const slot = await element.locator('slot[name="bar"]').elementHandle();
        await element.evaluate(node => {
            for (const tag of ["ol", "button"]) {
                const child = document.createElement(tag);
                child.slot = "bar";
                node.append(child);
            }
        });
        await expect(element).toHaveJSProperty("slottedBarNodes.length", 2);
        expect(await slot!.evaluate(node => node.isConnected)).toBe(true);
    });
});
