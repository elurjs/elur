import { describe, expect, it } from "vitest";
import {
    createServerRenderScope,
    renderToChunks,
    renderToString,
} from "../elur/server";
import { html } from "../elur/template/html";
import {
    ELUR_RENDER_PROTOCOL,
    ELUR_TEMPLATE_DESCRIPTOR,
    type ElurTemplate,
    type SsrChunk,
} from "../elur/template/types";

function collect(chunks: AsyncIterable<SsrChunk | { type: string; value: string; index: number }>) {
    return (async () => {
        const out: Array<{ type: string; value: string; index: number }> = [];
        for await (const chunk of chunks) out.push(chunk as { type: string; value: string; index: number });
        return out;
    })();
}

describe("server coverage — scopes and streaming", () => {
    it("scope.render and scope.renderToChunks honour markers", async () => {
        const template = html`<div>${"x"}</div>`;
        const scope = createServerRenderScope();
        const rendered = await scope.render(template, { markers: false });
        expect(rendered).toContain("x");
        expect(rendered).not.toContain("<!--elur-");

        const chunks = await collect(scope.renderToChunks(template, { markers: true }));
        expect(chunks.some((c) => c.type === "boundary-start")).toBe(true);
        expect(chunks.at(-1)?.type).toBe("done");
        scope.abort();
    });

    it("streams typed error chunks and rejects the iterator", async () => {
        const failing = {
            [ELUR_RENDER_PROTOCOL]: {
                renderServer() {
                    throw new Error("stream boom");
                },
            },
        } as const;
        const template = html`<div>${failing}</div>`;
        const chunks: Array<{ type: string; value: string }> = [];
        await expect((async () => {
            for await (const chunk of renderToChunks(template)) chunks.push(chunk);
        })()).rejects.toThrow("stream boom");
        expect(chunks.some((c) => c.type === "error" && c.value === "stream boom")).toBe(true);
    });

    it("reports stream errors through the scope onError callback", async () => {
        const seen: unknown[] = [];
        const scope = createServerRenderScope({
            onError: (error) => seen.push(error),
        });
        const failing = {
            [ELUR_RENDER_PROTOCOL]: {
                renderServer() {
                    throw new Error("scope boom");
                },
            },
        } as const;
        const template = html`<div>${failing}</div>`;
        await expect(scope.render(template)).rejects.toThrow("scope boom");
        expect(seen.length).toBe(1);
    });

    it("renders the interpreter props= branch with sanitization", async () => {
        const output = await renderToString(
            html`<div props=${{
                className: "card",
                "aria-hidden": "false",
                style: { backgroundColor: "red", zIndex: 2 },
                href: "javascript:alert(1)",
                srcdoc: "<x>",
                onclick: () => undefined,
                title: "ok",
            }}></div>`,
            { markers: "hydration" },
        );
        expect(output).toContain('class="card"');
        expect(output).toContain('aria-hidden="false"');
        expect(output).toContain("background-color:red");
        expect(output).toContain("z-index:2");
        expect(output).toContain('title="ok"');
        expect(output).not.toContain("javascript:");
        expect(output).not.toContain("srcdoc=");
        expect(output).not.toContain("onclick=");
        expect(output).toContain('data-elur-a-0="props"');
    });

    it("uses the compiled descriptor.ssr emitter", async () => {
        const calls: string[] = [];
        const descriptor = {
            version: 1 as const,
            strings: ["", "", "", "", ""],
            values: ["node-value", "attr-value", "event-value", { className: "from-props", "data-ok": true }],
            contexts: [
                { type: "node" as const },
                { type: "attr" as const, attrName: "data-attr", hadOpenQuote: false },
                { type: "event" as const, eventName: "click", modifiers: [], hadOpenQuote: false },
                { type: "attr" as const, attrName: "props", hadOpenQuote: false },
            ],
            ssr: async function* (emit: any, values: readonly unknown[]) {
                calls.push("ssr");
                yield emit.m("<section>");
                yield* emit.node(0, values[0]);
                for (const chunk of await emit.attr(" ", 1, "data-attr", false, false, values[1])) yield chunk;
                yield emit.event(2, " @click=", "click");
                for (const chunk of await emit.attr(" ", 3, "props", false, false, values[3])) yield chunk;
                yield emit.m("</section>");
            },
        };
        const template = {
            __isElurTemplate: true,
            [ELUR_TEMPLATE_DESCRIPTOR]: descriptor,
            mount() { return { unmount() { } }; },
            _render() { return () => { }; },
        } as unknown as ElurTemplate;

        const output = await renderToString(template, { markers: "hydration" });
        expect(calls).toEqual(["ssr"]);
        expect(output).toContain("<section>");
        expect(output).toContain("node-value");
        expect(output).toContain('data-attr="attr-value"');
        expect(output).toContain('data-elur-e-2="click"');
        expect(output).toContain('data-elur-a-3="props"');
        expect(output).toContain('class="from-props"');
    });

    it("compiled hydrate descriptors omit data-elur markers", async () => {
        const descriptor = {
            version: 1 as const,
            strings: ["", "", ""],
            values: ["v", "a"],
            contexts: [
                { type: "attr" as const, attrName: "title", hadOpenQuote: false },
                { type: "event" as const, eventName: "click", modifiers: [], hadOpenQuote: false },
            ],
            hydrate: () => () => { },
            ssr: async function* (emit: any, values: readonly unknown[]) {
                yield emit.m("<button");
                for (const chunk of await emit.attr(" ", 0, "title", false, false, values[0])) yield chunk;
                yield emit.event(1, " @click=", "click");
                yield emit.m(">ok</button>");
            },
        };
        const template = {
            __isElurTemplate: true,
            [ELUR_TEMPLATE_DESCRIPTOR]: descriptor,
            mount() { return { unmount() { } }; },
            _render() { return () => { }; },
        } as unknown as ElurTemplate;

        const output = await renderToString(template, { markers: "hydration" });
        expect(output).toContain('title="v"');
        expect(output).not.toContain("data-elur-a-");
        expect(output).not.toContain("data-elur-e-");
    });

    it("aborts scope.renderToChunks mid-stream", async () => {
        const scope = createServerRenderScope();
        const slow = {
            [ELUR_RENDER_PROTOCOL]: {
                async renderServer() {
                    await new Promise((resolve) => setTimeout(resolve, 100));
                    return "late";
                },
            },
        };
        const template = html`<p>${slow}</p>`;
        const iterator = scope.renderToChunks(template);
        scope.abort(new Error("cancelled"));
        await expect(collect(iterator)).rejects.toThrow(/abort|cancelled/i);
    });

    it("passes markers/context/onError through scope defaults", async () => {
        const scope = createServerRenderScope({ markers: "hydration" });
        const template = html`<p>${"x"}</p>`;
        const output = await scope.render(template);
        expect(output).toContain("<!--elur-0-->");
    });
});
