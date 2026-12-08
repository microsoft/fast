import { FASTElement } from "/runtime/components/fast-element.js";
import { enableHydration, markers_v2 } from "/runtime/hydration/exports.js";
import { observable } from "/runtime/observation/observable.js";
import { Updates } from "/runtime/observation/update-queue.js";
import { ElementStyles } from "/runtime/styles/element-styles.js";
import { html } from "/runtime/templating/html.js";

export async function start(nonce, delivery, markersV2) {
    enableHydration(markersV2 ? { markers: markers_v2 } : undefined);
    const attached = new WeakMap();
    const failures = new WeakSet();
    const css = ".styled { color: rgb(0, 0, 255); }";
    const hosts = [
        document.querySelector("nonce-parent"),
        document.querySelector("nonce-parent").shadowRoot.querySelector("nonce-child"),
    ];
    const originalNodes = hosts.map(host => host.shadowRoot.querySelector(".styled"));

    // Application-owned strategy: authorize client styles before insertion and
    // record attachment success independently of hydration.
    class RequestStyleStrategy {
        constructor(styles) {
            this.css = styles.join("\n");
        }

        addStylesTo(target) {
            const root = target.shadowRoot ?? target;
            try {
                if (delivery === "failed") throw new Error("Style attachment failed");
                if (delivery === "adopted") {
                    const sheet = new CSSStyleSheet();
                    sheet.replaceSync(this.css);
                    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
                    attached.set(root, sheet);
                } else {
                    const style = document.createElement("style");
                    style.nonce = nonce;
                    style.textContent = this.css;
                    root.append(style);
                    attached.set(root, style);
                }
            } catch {
                failures.add(root);
            }
        }

        removeStylesFrom(target) {
            const root = target.shadowRoot ?? target;
            const style = attached.get(root);
            if (style instanceof CSSStyleSheet) {
                root.adoptedStyleSheets = root.adoptedStyleSheets.filter(
                    sheet => sheet !== style,
                );
            } else {
                style?.remove();
            }
            attached.delete(root);
        }
    }

    class NonceChild extends FASTElement {}
    class NonceParent extends FASTElement {
        constructor() {
            super();
            this.label = "Server parent";
        }
    }
    observable(NonceParent.prototype, "label");
    const styles = () => new ElementStyles([css]).withStrategy(RequestStyleStrategy);
    await NonceChild.define({
        name: "nonce-child",
        template: html`<p class="styled">Server child</p>`,
        styles: styles(),
    });
    await NonceParent.define({
        name: "nonce-parent",
        template: html`<p class="styled">${x => x.label}</p><nonce-child></nonce-child>`,
        styles: styles(),
    });
    const hydrated = await Promise.all(
        hosts.map(host => host.$fastController.isHydrated),
    );
    const fallbackBeforeHandoff = hosts.map(
        host =>
            host.shadowRoot.querySelectorAll('[data-fast-ssr-style="nonce-v1"]').length,
    );
    for (const host of hosts) {
        const root = host.shadowRoot;
        if (attached.has(root)) {
            for (const fallback of root.querySelectorAll(
                '[data-fast-ssr-style="nonce-v1"]',
            )) {
                fallback.remove();
            }
        }
    }
    hosts[0].label = "Updated after hydration";
    const client = document.createElement("nonce-parent");
    document.body.append(client);
    await Updates.next();
    const clientHosts = [client, client.shadowRoot.querySelector("nonce-child")];
    window.styleTestResult = {
        hydrated,
        reused: hosts.map(
            (host, index) =>
                host.shadowRoot.querySelector(".styled") === originalNodes[index],
        ),
        fallbackBeforeHandoff,
        remainingFallbacks: hosts.map(
            host => host.shadowRoot.querySelectorAll("[data-fast-ssr-style]").length,
        ),
        attachmentFailed: hosts.map(host => failures.has(host.shadowRoot)),
        colors: hosts.map(
            host => getComputedStyle(host.shadowRoot.querySelector(".styled")).color,
        ),
        clientHydrated: await Promise.all(
            clientHosts.map(host => host.$fastController.isHydrated),
        ),
        clientColors: clientHosts.map(
            host => getComputedStyle(host.shadowRoot.querySelector(".styled")).color,
        ),
        clientNonces: clientHosts.map(
            host => host.shadowRoot.querySelector("style")?.nonce ?? null,
        ),
        updatedLabel: hosts[0].shadowRoot.querySelector(".styled").textContent,
    };
}
