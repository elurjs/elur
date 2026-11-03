import { describe, expect, it } from "vitest";
import { ComponentInstance, defineComponent } from "../elur/component-kernel";
import { html } from "../elur/template";

describe("component kernel coverage", () => {
    it("rejects mounting an instance twice and disposes through dispose()", async () => {
        const View = defineComponent(() => html`<p>x</p>`);
        const inst = new ComponentInstance(View({}));
        const host = document.createElement("div");
        inst.mount(host, null);
        expect(host.textContent).toBe("x");
        expect(() => inst.mount(host, null)).toThrow(/estado inválido/);
        inst.dispose();
        expect(host.textContent).toBe("");
    });

    it("updates, adds and removes live props in place", async () => {
        let liveProps: { a?: string; b?: string } | undefined;
        const View = defineComponent<{ a?: string; b?: string }>((props) => {
            liveProps = props;
            return html`<p>${() => props?.a ?? ""}</p>`;
        });
        const inst = new ComponentInstance(View({ a: "x" }));
        const host = document.createElement("div");
        inst.mount(host, null);
        await Promise.resolve();
        expect(host.textContent).toBe("x");

        inst.updateProps({ a: "y", b: "z" });
        await Promise.resolve();
        expect(host.textContent).toBe("y");
        expect(liveProps?.b).toBe("z");

        inst.updateProps({ a: "q" });
        await Promise.resolve();
        expect(host.textContent).toBe("q");
        expect(liveProps?.b).toBeUndefined();
        inst.unmount();
    });

    it("exposes propSignal from setup", async () => {
        let seen: unknown;
        const View = defineComponent<{ value: string }>((props, ctx) => {
            seen = ctx.propSignal("value")?.value;
            return html`<p>${() => props?.value}</p>`;
        });
        const inst = new ComponentInstance(View({ value: "live" }));
        const host = document.createElement("div");
        inst.mount(host, null);
        expect(seen).toBe("live");
        expect(host.textContent).toBe("live");
        inst.unmount();
    });
});
