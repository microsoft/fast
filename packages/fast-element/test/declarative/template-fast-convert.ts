import { declarativeTemplate as publisherTemplate } from "../../src/declarative/template.js";
import type { ElementViewTemplate } from "../../src/templating/template.js";

const templates = import.meta.glob<ElementViewTemplate>(
    "../../temp/converted-templates/**/*.ts",
    { eager: true, import: "template" },
);

export function declarativeTemplate(): ReturnType<typeof publisherTemplate> {
    const resolve = publisherTemplate();
    return async definition => {
        await resolve(definition);
        const fixture = location.pathname
            .replace(/^\/fixtures\//, "")
            .replace(/\/(?:index\.html)?$/, "");
        const template =
            templates[`../../temp/converted-templates/${fixture}/${definition.name}.ts`];
        if (!template) {
            throw new Error(`Missing converted template: ${fixture}/${definition.name}`);
        }
        return template;
    };
}
