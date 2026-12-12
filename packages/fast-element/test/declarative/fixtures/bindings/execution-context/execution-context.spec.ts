import { expect, test } from "@playwright/test";
import type { ContextElement } from "./main.js";

test("resolves parent context data in server output", async ({ browser, baseURL }) => {
    const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
    try {
        await page.goto("/fixtures/bindings/execution-context/");
        const element = page.locator("context-element");
        expect(await element.locator(".parent").allTextContents()).toEqual(["HOST"]);
        expect(await element.locator(".nested").allTextContents()).toEqual(["one/HOST"]);
        await expect(element.locator(".position")).toHaveText("0/0");
        await expect(element.locator(".implicit-parent")).toHaveText("HOST");
        await expect(element.locator(".implicit-parent")).toHaveAttribute(
            "title",
            "HOST",
        );
        await expect(element.locator(".implicit-nested")).toHaveText("HOST");
        await expect(element.locator(".host-visible")).toHaveText("host shown");
        await expect(element.locator(".context-attribute")).toHaveAttribute(
            "title",
            "0/HOST",
        );
        await expect(element.locator(".visible")).toHaveText("shown");
    } finally {
        await page.close();
    }
});

test("hydrates context data and dispatches events to the owning source", async ({
    page,
}) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/fixtures/bindings/execution-context/");
    await page.waitForFunction(() => (window as any).hydrationCompleted === true);
    const element = page.locator("context-element");
    await expect(element.locator(".nested")).toHaveText("one/HOST");
    await element.locator(".root").click();
    await element.locator(".nested-event").click();
    await expect(element.locator("output")).toHaveText("2");
    await element.evaluate((node: ContextElement) => {
        node.title = "UPDATED";
        node.show = false;
        node.items = [{ name: "two", children: ["new child"] }];
    });
    await expect(element.locator(".nested")).toHaveText("two/UPDATED");
    await expect(element.locator(".implicit-parent")).toHaveText("UPDATED");
    await expect(element.locator(".implicit-parent")).toHaveAttribute("title", "UPDATED");
    await expect(element.locator(".implicit-nested")).toHaveText("UPDATED");
    await expect(element.locator(".host-visible")).toHaveCount(0);
    await expect(element.locator(".visible")).toHaveCount(0);
    await element.locator(".nested-event").click();
    await expect(element.locator("output")).toHaveText("3");
    await page.evaluate(() =>
        document.body.append(document.createElement("context-element")),
    );
    await expect(page.locator("context-element").nth(1).locator(".nested")).toHaveText(
        "one/HOST",
    );
    expect(errors).toEqual([]);
});
