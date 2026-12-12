import { declarativeTemplate } from "@microsoft/fast-element/declarative.js";
import { FASTElement } from "@microsoft/fast-element/fast-element.js";
import { enableHydration } from "@microsoft/fast-element/hydration.js";
import { observable } from "@microsoft/fast-element/observable.js";

const hydration = enableHydration();

export class ContextElement extends FASTElement {
    @observable title = "HOST";
    @observable show = true;
    @observable count = 0;
    @observable items = [{ name: "one", children: ["child"] }];

    handle(event: Event): void {
        if (event.type !== "click" || !(event.target instanceof HTMLButtonElement)) {
            throw new Error("The current event was not passed to its owner.");
        }
        this.count++;
    }
}

void ContextElement.define({
    name: "context-element",
    template: declarativeTemplate(),
});
void hydration.whenHydrated().then(() => {
    (window as any).hydrationCompleted = true;
});
