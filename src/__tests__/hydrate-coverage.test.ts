import { describe, expect, it, vi } from "vitest";
import { html } from "../elur/template";
import { repeat } from "../elur/template/keyed";
import { signal } from "../elur/reactivity";
import { renderToString } from "../elur/server";
import { hydrate, _hydrateNodeRange } from "../elur/hydrate";
import { defineComponent } from "../elur/component-kernel";
import { ElurComponent } from "../elur/lifecycle";
import { ELUR_TEMPLATE_DESCRIPTOR } from "../elur/template/types";

function range(container: HTMLElement): { start: Comment; end: Comment } {
    const start = document.createComment("start");
    const end = document.createComment("end");
    container.append(start, document.createTextNode("old"), end);
    return { start, end };
}

describe("hydrate coverage", () => {
    it("throws for a template without descriptor", () => {
        const fake = {
            __isElurTemplate: true,
            mount: () => ({ unmount: () => { } }),
            _render: () => () => { },
        } as any;
        expect(() => hydrate(fake, document.createElement("div"), { mismatch: "throw" }))
            .toThrow(/descriptor/i);
    });

    it("remounts a top-level invocation when SSR DOM is missing", async () => {
        const Counter = defineComponent<{ n: number }>((props) => html`<p class="counter">${props?.n}</p>`);
        const container = document.createElement("div");
        const handle = hydrate(Counter({ n: 3 }), container);
        expect(container.querySelector(".counter")?.textContent).toBe("3");
        handle.unmount();
    });

    it("remounts a top-level class component on mismatch", async () => {
        class Page extends ElurComponent {
            render() {
                return html`<p class="page">${"page"}</p>`;
            }
        }
        const container = document.createElement("div");
        const handle = hydrate(new Page(), container);
        expect(container.querySelector(".page")?.textContent).toBe("page");
        handle.unmount();
    });

    it("handles onInit errors through component.onError during hydration", async () => {
        const errors: unknown[] = [];
        class Page extends ElurComponent {
            onInit() { throw new Error("init boom"); }
            onError(error: unknown) { errors.push(error); }
            render() { return html`<p>ok</p>`; }
        }
        const ssr = await renderToString(html`<p>ok</p>`, { markers: "hydration" });
        const container = document.createElement("div");
        container.innerHTML = ssr;
        const handle = hydrate(new Page(), container);
        expect(errors).toHaveLength(1);
        expect(container.textContent).toBe("ok");
        handle.unmount();
    });

    it("throws when a component render has no descriptor", () => {
        class Page extends ElurComponent {
            render() { return { __isElurTemplate: true } as any; }
        }
        const container = document.createElement("div");
        expect(() => hydrate(new Page(), container, { mismatch: "throw" })).toThrow(/descriptor/i);
    });

    it("throws for missing event markers and non-function handlers", async () => {
        const template = html`<button @click=${() => undefined}>x</button>`;
        const container = document.createElement("div");
        container.innerHTML = "<button>x</button>";
        expect(() => hydrate(template, container, { mismatch: "throw" })).toThrow(/event marker/i);

        const nonFunction = html`<button @click=${"nope" as any}>x</button>`;
        const container2 = document.createElement("div");
        container2.innerHTML = await renderToString(nonFunction, { markers: "hydration" });
        expect(() => hydrate(nonFunction, container2, { mismatch: "throw" })).toThrow(TypeError);
    });

    it("throws on an orphan keyed end marker", () => {
        const container = document.createElement("div");
        container.innerHTML = "<!--elur-ke-->";
        expect(() => hydrate(html`<div>x</div>`, container, { mismatch: "throw" }))
            .toThrow(/orphan keyed end marker/i);
    });

    it("transitions a hydrated binding from text to keyed and back", async () => {
        const value = signal<unknown>("text");
        const template = html`<div>${() => value.value}</div>`;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const handle = hydrate(template, container);
        value.value = repeat([1, 2], (n) => n, (n) => html`<span data-keyed>${n}</span>`);
        await Promise.resolve();
        expect(container.querySelectorAll("[data-keyed]").length).toBe(2);
        value.value = "plain";
        await Promise.resolve();
        expect(container.querySelector("[data-keyed]")).toBeNull();
        expect(container.textContent).toContain("plain");
        handle.unmount();
    });

    it("hydrates a Signal range without an existing text node", () => {
        const container = document.createElement("div");
        const r = range(container);
        const s = signal("from-signal");
        const cleanup = _hydrateNodeRange(r, s);
        expect(container.textContent).toContain("from-signal");
        s.value = "changed";
        expect(container.textContent).toContain("changed");
        cleanup?.();
    });

    it("keeps descriptors with compiled hydrate functions on the fast path", async () => {
        const descriptor = {
            version: 1 as const,
            strings: ["<p>", "</p>"],
            values: ["compiled"],
            contexts: [{ type: "node" as const }],
            hydrate: (root: ParentNode, values: readonly unknown[], _options: unknown, bounds?: { start: Comment; end: Comment } | null) => {
                const text = document.createTextNode(String(values[0]));
                if (bounds) root.insertBefore(text, bounds.end);
                else root.appendChild(text);
                return () => text.remove();
            },
        };
        const template = {
            __isElurTemplate: true,
            [ELUR_TEMPLATE_DESCRIPTOR]: descriptor,
            mount: () => ({ unmount: () => { } }),
            _render: () => () => { },
        } as any;
        const container = document.createElement("div");
        const handle = hydrate(template, container);
        expect(container.textContent).toBe("compiled");
        handle.unmount();
    });

    it("removes hydrated attributes when the value is null", async () => {
        const template = html`<input title=${() => null} />`;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const input = container.querySelector("input")!;
        input.setAttribute("title", "server");
        const handle = hydrate(template, container);
        expect(input.hasAttribute("title")).toBe(false);
        handle.unmount();
    });

    it("applies event modifiers during hydration", async () => {
        let calls = 0;
        const template = html`<button @click.prevent.stop=${() => { calls++; }}>x</button>`;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const button = container.querySelector("button")!;
        const handle = hydrate(template, container);
        const event = new MouseEvent("click", { bubbles: true, cancelable: true });
        button.dispatchEvent(event);
        expect(calls).toBe(1);
        expect(event.defaultPrevented).toBe(true);
        handle.unmount();
    });

    it("hydrates a static keyed list through hydrateNodeValue", async () => {
        const list = repeat([{ id: 1, n: 1 }, { id: 2, n: 2 }], (item) => item.id, (item) => html`<li>${item.n}</li>`);
        const template = html`<ul>${list}</ul>`;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(template, { markers: "hydration" });
        const lis = Array.from(container.querySelectorAll("li"));
        const handle = hydrate(template, container);
        expect(container.querySelectorAll("li")).toHaveLength(2);
        expect(Array.from(container.querySelectorAll("li"))).toEqual(lis);
        handle.unmount();
    });

    it("mounts extra client array items during hydration", async () => {
        const Item = defineComponent<{ label: string }>((props) => html`<i>${props?.label}</i>`);
        const value = signal<unknown[]>([html`<b>one</b>`]);
        const reactive = html`<div>${() => value.value}</div>`;
        const container = document.createElement("div");
        container.innerHTML = await renderToString(reactive, { markers: "hydration" });
        const handle = hydrate(reactive, container);
        value.value = [html`<b>one</b>`, Item({ label: "two" }), "three", html`<u>four</u>`];
        await Promise.resolve();
        expect(container.querySelector("i")?.textContent).toBe("two");
        expect(container.textContent).toContain("three");
        expect(container.querySelector("u")?.textContent).toBe("four");
        handle.unmount();
    });

    it("warns and remounts on mismatch in default mode", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const template = html`<p>${"x"}</p>`;
        const container = document.createElement("div");
        container.innerHTML = "<p>wrong</p>";
        const handle = hydrate(template, container);
        expect(warn).toHaveBeenCalled();
        expect(container.textContent).toBe("x");
        handle.unmount();
        warn.mockRestore();
    });
});
