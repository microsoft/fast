import { expect, test } from "../../../test.js";

test.describe("f-template", async () => {
    test("renders observed children without JavaScript", async ({ browser, baseURL }) => {
        const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
        try {
            await page.goto("/fixtures/directives/children/");
            const element = page.locator("test-element");
            await expect(element.locator("[data-testid='list-items'] li")).toHaveText([
                "Foo",
                "Bar",
            ]);
            await expect(element.locator("[f-children]")).toHaveCount(0);
        } finally {
            await page.close();
        }
    });

    test("create a children directive", async ({ page }) => {
        test.slow();

        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/directives/children/");
        await hydrationCompleted;

        const element = page.locator("test-element");
        const listItems = element.locator("[data-testid='list-items'] li");

        await expect(listItems).toHaveCount(2);

        await expect(listItems).toHaveText(["Foo", "Bar"]);

        const filteredNodeNames = await element.evaluate(
            (
                node: HTMLElement & {
                    allChildren: Node[];
                    filteredChildren: Node[];
                },
            ) => ({
                allChildren: node.allChildren.map(child => child.nodeName),
                filteredChildren: node.filteredChildren.map(child => child.nodeName),
            }),
        );

        expect(filteredNodeNames).toEqual({
            allChildren: ["LI", "LI"],
            filteredChildren: ["SPAN"],
        });

        await element.evaluate((node: HTMLElement & { list: Array<string> }) => {
            node.list = ["A", "B", "C"];
        });

        await expect(listItems).toHaveCount(3);

        await expect(listItems).toHaveText(["A", "B", "C"]);
        await expect(element).toHaveJSProperty("allChildren.length", 3);
    });
});
