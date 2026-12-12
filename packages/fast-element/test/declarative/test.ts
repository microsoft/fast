import { test as base, expect } from "@playwright/test";

export { expect };

export const test = base.extend<{ convertedTemplates: void }>({
    convertedTemplates: [
        async ({ page }, use, testInfo) => {
            await use();
            if (
                testInfo.project.name.endsWith("-converted") &&
                page.url() !== "about:blank"
            ) {
                const names = await page.evaluate(
                    () => (window as any).convertedTemplateNames ?? [],
                );
                expect(names.length).toBeGreaterThan(0);
            }
        },
        { auto: true },
    ],
});
