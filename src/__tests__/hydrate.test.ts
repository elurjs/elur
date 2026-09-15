import { describe, expect, it } from "vitest";
import { signal } from "../elur/reactivity";
import { html } from "../elur/template/html";
import { ref } from "../elur/template/types";
import { renderToString } from "../elur/server";
import { hydrate } from "../elur/hydrate";
import { defineComponent, slot } from "../elur/component-kernel";

describe("hydrate", () => {
    it("adopts server DOM and connects events without replacing nodes", async () => {
        let clicks = 0;
        const template = html`
            <button @click=${() => { clicks++; }}>${"Save"}</button>
        `;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const button = container.querySelector("button")!;

        const handle = hydrate(template, container);
        expect(container.querySelector("button")).toBe(button);
        button.click();
        expect(clicks).toBe(1);
        handle.unmount();
        button.click();
        expect(clicks).toBe(1);
    });

    it("preserves user-modified input value and focus", async () => {
        const value = signal("server");
        const inputRef = ref<HTMLInputElement>();
        const template = html`
            <input value=${() => value.value} ref=${inputRef} />
        `;
        const container = document.createElement("div");
        document.body.appendChild(container);
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const input = container.querySelector("input")!;
        input.value = "typed-before-hydration";
        input.focus();

        const handle = hydrate(template, container);
        expect(container.querySelector("input")).toBe(input);
        expect(input.value).toBe("typed-before-hydration");
        expect(document.activeElement).toBe(input);
        expect(inputRef.el).toBe(input);

        value.value = "after";
        expect(input.value).toBe("after");
        handle.unmount();
        expect(inputRef.el).toBeNull();
        container.remove();
    });

    it("updates reactive text while preserving the original text node", async () => {
        const count = signal(1);
        const template = html`
            <p>
                ${() => count.value}
            </p>
        `;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const boundText = () => Array.from(container.querySelector("p")!.childNodes)
            .find((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim() !== "");
        const text = boundText();

        hydrate(template, container);
        expect(boundText()).toBe(text);
        count.value = 2;
        expect(container.querySelector("p")!.textContent?.trim()).toBe("2");
        expect(boundText()).toBe(text);
    });

    it("activates bindings inside component slots (Slot unwrap)", async () => {
        const Card = defineComponent((_props, ctx) => html`
            <div data-elur="card"><div data-elur="card-content">${() => ctx.slot()}</div></div>
        `);
        let clicks = 0;
        let propsClicks = 0;
        const count = signal(0);
        const invocation = Card({}, {
            default: slot(() => html`
                <button @click=${() => { clicks++; }}>Inc</button>
                <button data-elur="btn" props=${() => ({ onclick: () => { propsClicks++; }, "data-x": "1" })}>Props</button>
                <span>${() => count.value}</span>
            `),
        });
        const template = html`${invocation}`;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const button = container.querySelector("button")!;
        expect(button.textContent).toBe("Inc");

        const handle = hydrate(template, container);
        button.click();
        expect(clicks).toBe(1);
        // Listeners que viajan dentro de objetos props= (patrón ui-brain)
        const propsBtn = container.querySelector<HTMLButtonElement>("[data-elur='btn']")!;
        propsBtn.click();
        expect(propsClicks).toBe(1);
        count.value = 5;
        expect(container.querySelector("span")!.textContent?.trim()).toBe("5");
        handle.unmount();
        button.click();
        expect(clicks).toBe(1);
    });

    it("re-renders component invocations on update without [object Object]", async () => {
        const Item = defineComponent<{ label: string }>((p) => html`<li>${() => p?.label}</li>`);
        const items = signal(["a", "b"]);
        const template = html`<ul>${() => items.value.map((label) => Item({ label }))}</ul>`;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });

        const handle = hydrate(template, container);
        expect(container.textContent).toBe("ab");

        items.value = ["a", "b", "c"];
        expect(container.textContent).toBe("abc");
        expect(container.textContent).not.toContain("object Object");
        handle.unmount();
    });

    it("throws on marker mismatch in strict mode", () => {
        const template = html`
            <p>
                ${"missing markers"}
            </p>
        `;
        const container = document.createElement("div");
        container.innerHTML = "<p>missing markers</p>";
        expect(() => hydrate(template, container, { mismatch: "throw" })).toThrow(/marker/i);
    });
});
