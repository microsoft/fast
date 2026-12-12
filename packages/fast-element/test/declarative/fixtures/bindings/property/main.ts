import { declarativeTemplate } from "@microsoft/fast-element/declarative.js";
import { FASTElement } from "@microsoft/fast-element/fast-element.js";
import { enableHydration } from "@microsoft/fast-element/hydration.js";
import { observable } from "@microsoft/fast-element/observable.js";

const hydration = enableHydration();

export class PropertyElement extends FASTElement {
    @observable name = "Ada";
}
class PropertyChild extends FASTElement {
    @observable text = "default";
}

void PropertyChild.define({
    name: "property-child",
    template: declarativeTemplate(),
});
void PropertyElement.define({
    name: "property-element",
    template: declarativeTemplate(),
});
void hydration.whenHydrated().then(() => {
    (window as any).hydrationCompleted = true;
});
