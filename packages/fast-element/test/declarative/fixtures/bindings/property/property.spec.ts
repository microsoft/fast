import { expect, test } from "@playwright/test";
import type { PropertyElement } from "./main.js";

test("does not seed child server state from client-only property bindings", async ({
    browser,
    baseURL,
}) => {
    const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
    try {
        await page.goto("/fixtures/bindings/property/");
        await expect(page.locator(".client span")).toHaveText("default");
        await expect(page.locator(".server span")).toHaveText("Ada");
        await expect(page.locator(".composite")).toHaveAttribute(
            "text",
            "Hello Ada / welcome!",
        );
        await expect(page.locator(".composite span")).toHaveText("Hello Ada / welcome!");
        await expect(page.locator("input")).not.toHaveAttribute("value");
        await expect(page.locator(".client")).not.toHaveAttribute(":text");
    } finally {
        await page.close();
    }
});

test("hydrates, updates, and creates client-only property bindings", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/fixtures/bindings/property/");
    await page.waitForFunction(() => (window as any).hydrationCompleted === true);
    const element = page.locator("property-element");
    await expect(element.locator("input")).toHaveValue("Ada");
    await expect(element.locator("property-child span")).toHaveText([
        "Ada",
        "Ada",
        "Hello Ada / welcome!",
    ]);
    await element.evaluate((node: PropertyElement) => {
        node.name = "Grace";
    });
    await expect(element.locator("input")).toHaveValue("Grace");
    await expect(element.locator("property-child span")).toHaveText([
        "Grace",
        "Grace",
        "Hello Grace / welcome!",
    ]);
    await element.evaluate((node: PropertyElement) => {
        node.name = '<&"';
        node.suffix = "ready";
    });
    await expect(element.locator(".composite span")).toHaveText('Hello <&" / ready!');
    await page.evaluate(() =>
        document.body.append(document.createElement("property-element")),
    );
    await expect(page.locator("property-element").nth(1).locator("input")).toHaveValue(
        "Ada",
    );
    await expect(
        page.locator("property-element").nth(1).locator(".composite span"),
    ).toHaveText("Hello Ada / welcome!");
    expect(errors).toEqual([]);
});
