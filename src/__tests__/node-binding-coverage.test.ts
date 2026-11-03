import { describe, expect, it, vi } from "vitest";
import { html } from "../elur/template";
import { raw } from "../elur/template/raw";
import { signal } from "../elur/reactivity";
import { defineComponent, slot } from "../elur/component-kernel";
import { liveList } from "../elur/template/keyed-diff";

function mountTemplate(template: ReturnType<typeof html>): HTMLElement {
    const el = document.createElement("div");
    const handle = template.mount(el);
    (el as any).__unmount = handle.unmount;
    return el;
}

describe("node binding coverage — static branches", () => {
    it("renders a direct Signal value and updates it", () => {
        const s = signal("a");
        const el = mountTemplate(html`<p>${s}</p>`);
        expect(el.textContent).toBe("a");
        s.value = "b";
        expect(el.textContent).toBe("b");
    });

    it("renders a static Slot under its owner", () => {
        const content = slot(() => html`<b data-slot>slot</b>`);
        const el = mountTemplate(html`<div>${content}</div>`);
        expect(el.querySelector("[data-slot]")?.textContent).toBe("slot");
    });

    it("renders a static ComponentInvocation", () => {
        const Item = defineComponent<{ n: number }>((props) => html`<span class="item">${props?.n}</span>`);
        const el = mountTemplate(html`<div>${Item({ n: 7 })}</div>`);
        expect(el.querySelector(".item")?.textContent).toBe("7");
    });

    it("renders static keyed and live lists", async () => {
        const list = liveList<{ id: number; name: string }, number>({
            key: (item) => item.id,
            render: (getItem) => html`<li>${() => getItem().name}</li>`,
        });
        const el = mountTemplate(html`<ul>${list}</ul>`);
        list.push({ id: 1, name: "a" });
        list.push({ id: 2, name: "b" });
        await Promise.resolve();
        expect(el.querySelectorAll("li").length).toBe(2);
        expect(el.textContent).toBe("ab");
        list.set(1, { id: 1, name: "A" });
        await Promise.resolve();
        expect(el.textContent).toBe("Ab");
        list.move(2, 0);
        await Promise.resolve();
        expect(el.textContent).toBe("bA");
        list.remove(1);
        await Promise.resolve();
        expect(el.textContent).toBe("b");
        list.clear();
        await Promise.resolve();
        expect(el.querySelectorAll("li").length).toBe(0);
        (el as any).__unmount();
    });

    it("renders arrays with slots, invocations, protocols and text", () => {
        const Item = defineComponent<{ n: number }>((props) => html`<i data-item>${props?.n}</i>`);
        const values = [
            slot(() => html`<b data-arr-slot>s</b>`),
            Item({ n: 3 }),
            raw("<em data-raw>r</em>"),
            "text",
        ];
        const el = mountTemplate(html`<div>${values}</div>`);
        expect(el.querySelector("[data-arr-slot]")).not.toBeNull();
        expect(el.querySelector("[data-item]")?.textContent).toBe("3");
        expect(el.querySelector("[data-raw]")).not.toBeNull();
        expect(el.textContent).toContain("text");
        (el as any).__unmount();
    });

    it("falls back to text for protocol objects without mountDom and unknown objects", async () => {
        const protocolOnly = { [Symbol.for("@elurjs/core/render-protocol")]: {} };
        const value = signal<unknown>(protocolOnly);
        const el = mountTemplate(html`<div>${() => value.value}</div>`);
        await Promise.resolve();
        expect(el.textContent).toBe("[object Object]");
        value.value = { plain: true };
        await Promise.resolve();
        expect(el.textContent).toBe("[object Object]");
        (el as any).__unmount();
    });

    it("warns on duplicate keys in a reactive repeat list", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const list = signal<any>([
            { id: 1, label: "a" },
            { id: 1, label: "b" },
        ]);
        const el = mountTemplate(html`<ul>${() => list.value}</ul>`);
        // Force the keyed branch with a repeat-shaped object.
        const { repeat } = await import("../elur/template/keyed");
        list.value = repeat(
            [{ id: 1, label: "a" }, { id: 1, label: "b" }],
            (item) => item.id,
            (item) => html`<li>${item.label}</li>`,
        );
        await Promise.resolve();
        expect(warn).toHaveBeenCalled();
        (el as any).__unmount();
        warn.mockRestore();
    });

    it("throws when mutating an unmounted liveList", () => {
        const list = liveList<{ id: number }, number>({
            key: (item) => item.id,
            render: (getItem) => html`<li>${() => getItem().id}</li>`,
        });
        expect(() => list.push({ id: 1 })).toThrow(/no está montada/);
    });

    it("warns on duplicate liveList keys", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const list = liveList<{ id: number }, number>({
            key: (item) => item.id,
            render: (getItem) => html`<li>${() => getItem().id}</li>`,
        });
        const el = mountTemplate(html`<ul>${list}</ul>`);
        expect(list.push({ id: 1 })).toBe(0);
        expect(list.insert(1, { id: 1 })).toBeUndefined();
        expect(warn).toHaveBeenCalled();
        expect(el.querySelectorAll("li").length).toBe(1);
        warn.mockRestore();
    });
});

describe("node binding coverage — reactive branches", () => {
    it("reconciles ComponentInvocation by definition+key and remounts on key change", async () => {
        let setups = 0;
        const Counter = defineComponent<{ n: number; key?: string }>((props) => {
            setups++;
            return html`<span class="counter">${() => props?.n}</span>`;
        });
        const value = signal(Counter({ n: 1, key: "a" }));
        const el = mountTemplate(html`<div>${() => value.value}</div>`);
        await Promise.resolve();
        expect(el.querySelector(".counter")?.textContent).toBe("1");
        expect(setups).toBe(1);

        value.value = Counter({ n: 2, key: "a" });
        await Promise.resolve();
        expect(el.querySelector(".counter")?.textContent).toBe("2");
        expect(setups).toBe(1);

        value.value = Counter({ n: 3, key: "b" });
        await Promise.resolve();
        expect(el.querySelector(".counter")?.textContent).toBe("3");
        expect(setups).toBe(2);
    });

    it("renders reactive arrays with slots, invocations, protocols and text", async () => {
        const Item = defineComponent<{ n: number }>((props) => html`<i data-item>${props?.n}</i>`);
        const value = signal<unknown[]>([
            slot(() => html`<b data-arr-slot>s</b>`),
            Item({ n: 4 }),
            raw("<em data-raw>r</em>"),
            "text",
        ]);
        const el = mountTemplate(html`<div>${() => value.value}</div>`);
        expect(el.querySelector("[data-arr-slot]")).not.toBeNull();
        expect(el.querySelector("[data-item]")?.textContent).toBe("4");
        expect(el.querySelector("[data-raw]")).not.toBeNull();
        expect(el.textContent).toContain("text");

        value.value = ["next", null, false];
        await Promise.resolve();
        expect(el.textContent).toBe("next");
        (el as any).__unmount();
    });

});
