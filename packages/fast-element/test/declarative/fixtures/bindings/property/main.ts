import { attr } from "@microsoft/fast-element/attr.js";
import { declarativeTemplate } from "@microsoft/fast-element/declarative.js";
import { FASTElement } from "@microsoft/fast-element/fast-element.js";
import { enableHydration } from "@microsoft/fast-element/hydration.js";
import { observable } from "@microsoft/fast-element/observable.js";

const hydration = enableHydration();

export class PropertyElement extends FASTElement {
    @observable name = "Ada";
    @observable suffix = "welcome";
    @observable profile: {
        name?: string;
        address?: { city: string } | null;
        visible?: boolean;
        items?: ({ name: string } | null)[];
    } | null = null;
    @observable city: string | undefined;

    record(city: string | undefined): void {
        this.city = city;
    }
}
class PropertyChild extends FASTElement {
    @attr text = "default";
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
