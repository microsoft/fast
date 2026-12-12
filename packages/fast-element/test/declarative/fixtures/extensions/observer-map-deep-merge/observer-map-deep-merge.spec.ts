import { expect, test } from "@playwright/test";

test.describe("Deep Merge Test Fixture", () => {
    test.beforeEach(() => {
        test.skip(
            test.info().project.name.startsWith("declarative-fast-convert"),
            "Host bindings inside repeats are enabled in #7893.",
        );
    });
    test("should render initial state correctly", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        // Check stats
        await expect(page.locator(".stats")).toContainText("Total Orders: 3");
        await expect(page.locator(".stats")).toContainText("Total Revenue: $425.5");
        await expect(page.locator(".stats")).toContainText("Active Users: 2");

        // Check users count
        await expect(page.locator(".users h2")).toContainText("Users (2 total)");

        // Check first user details
        await expect(page.locator(".user-card").first()).toContainText(
            "Alice Johnson (ID: 1)",
        );
        await expect(page.locator(".user-card").first()).toContainText(
            "alice@example.com",
        );
        await expect(page.locator(".user-card").first()).toContainText("Age: 28");
        await expect(page.locator(".user-card").first()).toContainText("New York, USA");
        await expect(page.locator(".user-card").first()).toContainText("Theme: dark");
    });

    test("should update user profile via deepMerge", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        await page.click('button:has-text("Update User Profile")');

        // Check that nested properties were updated
        await expect(page.locator(".user-card").first()).toContainText("Age: 29");
        await expect(page.locator(".user-card").first()).toContainText(
            "San Francisco, USA",
        );
        await expect(page.locator(".user-card").first()).toContainText("Theme: light");

        // Verify country wasn't changed (partial merge)
        await expect(page.locator(".user-card").first()).toContainText("USA");
    });

    test("should replace orders array via deepMerge", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        // Initially has 2 orders
        await expect(page.locator(".user-card").first()).toContainText("Orders (2)");

        await page.click('button:has-text("Replace Orders")');

        // Now has 1 order with new content
        await expect(page.locator(".user-card").first()).toContainText("Orders (1)");
        await expect(page.locator(".user-card").first()).toContainText("Order #103");
        await expect(page.locator(".user-card").first()).toContainText("Monitor");
    });

    test("should remove array items via deepMerge", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        // First order initially has 2 items
        const firstOrder = page.locator(".order").first();
        const itemsCount = await firstOrder.locator(".item").count();
        expect(itemsCount).toBe(2);

        await page.click('button:has-text("Remove Order Items")');

        await page.waitForTimeout(100);

        // Now should have only 1 item
        const updatedItemsCount = await firstOrder.locator(".item").count();
        expect(updatedItemsCount).toBe(1);

        // Verify the remaining item is correct
        await expect(firstOrder).toContainText("Laptop");
        await expect(firstOrder).not.toContainText("Mouse");
    });

    test("should update nested array tags via deepMerge", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        const firstItem = page.locator(".item").first();

        // Check initial tags
        await expect(firstItem).toContainText("electronics");
        await expect(firstItem).toContainText("computers");

        await page.click('button:has-text("Update Product Tags")');

        // Check updated tags
        await expect(firstItem).toContainText("tech");
        await expect(firstItem).toContainText("premium");
        await expect(firstItem).toContainText("sale");
        await expect(firstItem).not.toContainText("electronics");

        // Check updated metadata
        await expect(firstItem).toContainText("Views: 300");
    });

    test("should add new user to array", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        await expect(page.locator(".users h2")).toContainText("Users (2 total)");

        await page.click('button:has-text("Add New User")');

        await expect(page.locator(".users h2")).toContainText("Users (3 total)");
        await expect(page.locator(".user-card").nth(2)).toContainText("Charlie Davis");
        await expect(page.locator(".user-card").nth(2)).toContainText("Tokyo, Japan");
    });

    test("should toggle conditional rendering", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        // Details should be visible initially
        await expect(page.locator(".profile").first()).toBeVisible();
        await expect(page.locator(".metadata").first()).toBeVisible();

        await page.click('button:has-text("Toggle Details")');

        // Details should be hidden
        await expect(page.locator(".profile").first()).not.toBeVisible();
        await expect(page.locator(".metadata").first()).not.toBeVisible();

        await page.click('button:has-text("Toggle Details")');

        // Details should be visible again
        await expect(page.locator(".profile").first()).toBeVisible();
        await expect(page.locator(".metadata").first()).toBeVisible();
    });

    test("should increment age directly", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        await expect(page.locator(".user-card").first()).toContainText("Age: 28");

        await page.click('button:has-text("Increment Age")');

        await expect(page.locator(".user-card").first()).toContainText("Age: 29");

        await page.click('button:has-text("Increment Age")');

        await expect(page.locator(".user-card").first()).toContainText("Age: 30");
    });

    test("should update stats via deepMerge", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        await expect(page.locator(".stats")).toContainText("Total Orders: 3");
        await expect(page.locator(".stats")).toContainText("Total Revenue: $425.5");

        await page.click('button:has-text("Update Stats")');

        await expect(page.locator(".stats")).toContainText("Total Orders: 4");
        await expect(page.locator(".stats")).toContainText("Total Revenue: $525.49");

        // activeUsers should remain unchanged
        await expect(page.locator(".stats")).toContainText("Active Users: 2");
    });

    test("should handle undefined values in deepMerge", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        await expect(page.locator(".user-card").first()).toContainText("Age: 28");
        await expect(page.locator(".user-card").first()).toContainText("New York");

        await page.click('button:has-text("Test Undefined Merge")');

        // Age should remain unchanged (undefined skipped)
        await expect(page.locator(".user-card").first()).toContainText("Age: 28");

        // City should be updated
        await expect(page.locator(".user-card").first()).toContainText("Boston");
    });

    test("should display nested repeats correctly", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        // Check nested structure: users -> orders -> items -> tags
        const firstUser = page.locator(".user-card").first();
        const firstOrder = firstUser.locator(".order").first();
        const firstItem = firstOrder.locator(".item").first();

        await expect(firstItem).toContainText("Laptop");

        const tags = firstItem.locator(".tag");
        const tagCount = await tags.count();
        expect(tagCount).toBe(2);

        await expect(tags.first()).toContainText("electronics");
    });

    test("should handle conditional with comparison operators", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        const secondUser = page.locator(".user-card").nth(1);

        // Bob has 1 order
        await expect(secondUser).toContainText("Orders (1)");

        // The "Orders (1)" heading should be visible (length > 0 condition)
        const ordersList = secondUser.locator(".order");
        await expect(ordersList).toBeVisible();
    });

    test("should display in-stock and out-of-stock items correctly", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        const items = page.locator(".item");

        // First two items should be in stock
        await expect(items.first()).toContainText("✓ In Stock");

        // After updating, second item should be out of stock
        await page.click('button:has-text("Update Product Tags")');

        await expect(items.nth(1)).toContainText("✗ Out of Stock");
    });

    test("should handle empty orders array", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;
        await page.click('button:has-text("Add New User")');

        const newUser = page.locator(".user-card").nth(2);
        await expect(newUser).toContainText("Charlie Davis");
        await expect(newUser).toContainText("No orders yet");
    });

    test("should replace observable arrays when using deepMerge", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.testArrayReplacement());

        expect(result.sameOrders).toBe(false);
        expect(result.orderCount).toBe(1);
        await expect(page.locator(".user-card").first()).toContainText("Order #103");
    });

    test("should observe nested object properties after replacing arrays with deepMerge", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.replaceOrdersAndMutateNestedData());

        const firstOrder = page.locator(".order").first();
        await expect(firstOrder).toContainText("Total: $123.45");
        await expect(firstOrder.locator(".item").first()).toContainText("Views: 401");
    });

    test("should observe nested array mutations after replacing arrays with deepMerge", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.replaceOrdersAndPushNestedItem());

        const firstOrder = page.locator(".order").first();
        await expect(firstOrder.locator(".item")).toHaveCount(2);
        await expect(firstOrder).toContainText("Stand");
    });

    test("should not duplicate observerMap array item accessors", async ({ page }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.countAccessorsForInitialOrdersPush());

        expect(result.orderCount).toBe(3);
        expect(result.duplicateAccessors).toEqual([]);
    });

    test("should not duplicate observerMap accessors for initial array items", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.countAccessorsForInitialOrder());

        expect(result.duplicateAccessors).toEqual([]);
    });

    test("should ignore stale array mutations after replacing arrays with deepMerge", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.mutateStaleOrdersAfterDeepMerge());

        expect(result.notifications).toBe(0);
        expect(result.currentOrderCount).toBe(1);
        expect(result.staleOrderCount).toBe(3);
    });

    test("should ignore stale nested array mutations after replacing arrays with deepMerge", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) =>
                element.mutateStaleNestedItemsAfterSecondDeepMerge(),
            );

        expect(result.notifications).toBe(0);
        expect(result.currentItemCount).toBe(1);
        expect(result.staleItemCount).toBe(2);
    });

    test("should ignore stale root array mutations after direct property assignment", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.mutateStaleUsersAfterDirectAssignment());

        expect(result.notifications).toBe(0);
        expect(result.currentUserCount).toBe(1);
        expect(result.staleUserCount).toBe(3);
    });

    test("should ignore stale array mutations after proxy assignment replacement", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.mutateStaleOrdersAfterProxyAssignment());

        expect(result.notifications).toBe(0);
        expect(result.currentOrderCount).toBe(1);
        expect(result.staleOrderCount).toBe(3);
    });

    test("should keep shared arrays notifying owners that still reference them", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.testSharedArrayOwnerReplacement());

        expect(result.ownerANotifications).toBe(0);
        expect(result.ownerBNotifications).toBe(1);
        expect(result.ownerAItems).toEqual(["replacement"]);
        expect(result.ownerBItems).toEqual(["shared", "still owned by B"]);
        expect(result.sharedItems).toEqual(["shared", "still owned by B"]);
    });

    test("should keep shared primitive array aliases notifying after another alias is replaced", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) =>
                element.testSharedPrimitiveArrayAliasReplacement(),
            );

        expect(result.notifications).toBe(1);
        expect(result.itemATags).toEqual(["shared", "still owned by A"]);
        expect(result.itemBTags).toEqual(["replacement"]);
        expect(result.sharedTags).toEqual(["shared", "still owned by A"]);
    });

    test("should reuse primitive array proxies assigned through observed aliases", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.testPrimitiveArrayProxyAliasReuse());

        expect(result.notifications).toBe(1);
        expect(result.itemATags).toEqual(["shared", "via B"]);
        expect(result.itemBTags).toEqual(["shared", "via B"]);
        expect(result.sameTagsReference).toBe(true);
        expect(result.spliceRecords).toEqual([{ addedCount: 1, index: 1 }]);
    });

    test("should avoid reentrant observerMap deepMerge array changes during notification", async ({
        page,
    }) => {
        const hydrationCompleted = page.waitForFunction(
            () => (window as any).hydrationCompleted === true,
        );
        await page.goto("/fixtures/extensions/observer-map-deep-merge/");
        await hydrationCompleted;

        const result = await page
            .locator("deep-merge-test-element")
            .evaluate((element: any) => element.testDeepMergeObserverMapReentry());

        expect(result.maxDepth).toBe(1);
        expect(result.firstCalls).toBe(1);
        expect(result.sameArray).toBe(false);
        expect(result.currentItemCount).toBe(1);
        expect(result.oldItemCount).toBe(3);
    });
});
