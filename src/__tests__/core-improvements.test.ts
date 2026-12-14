import { describe, it, expect, vi, afterEach } from "vitest";
import {
    Signal,
    signal,
    constSignal,
    computed,
    effect,
    watch,
    createRoot,
    ReactiveCycleError,
    html,
    svg,
    liveList,
    portal,
    transition,
    createErrorBoundary,
    mount,
    defineComponent,
    provide,
    inject,
    createInjectionKey,
    createStore,
    persistPlugin,
    createRouter,
    RouterView,
    Link,
    suspend,
    lazy,
    invalidateSuspenseCache,
    createForm,
    elurFieldArray,
    required,
} from "../index.js";
import { _bindSignal, _bindDerived, _bindText } from "../elur/reactivity.js";
import { renderToString } from "../elur/server/index.js";
import { hydrate } from "../elur/hydrate/index.js";
import { _resetRouter } from "../elur/router.js";
import { enableDevTools, disableDevTools } from "../elur/devtools.js";

afterEach(() => {
    _resetRouter();
    invalidateSuspenseCache();
    disableDevTools();
});

// =============================================================================
// Phase 1 — Reactivity, Store, Plugins
// =============================================================================

describe("Phase 1: Reactivity, Store & Plugins", () => {
    it("Computed.peek() evaluates cold and dirty computeds without subscribing", () => {
        const a = signal(2);
        const doubled = computed(() => a.value * 2);

        // Cold computed
        expect(doubled.peek()).toBe(4);

        // Dirty computed without tracking in an effect
        a.value = 5;
        let runs = 0;
        const stop = effect(() => {
            runs++;
            expect(doubled.peek()).toBe(10);
        });
        expect(runs).toBe(1);
        a.value = 6;
        // Effect must NOT have subscribed via peek()
        expect(runs).toBe(1);
        expect(doubled.peek()).toBe(12);
        stop();
    });

    it("ReadonlySignal (store getter / $stateSignal) proxies peek() and T1 _bindSignal", () => {
        const store = createStore(
            { count: 1 },
            { getters: (s) => ({ doubled: computed(() => s.count.value * 2) }) },
        );

        expect(store.doubled.peek()).toBe(2);

        const text = document.createTextNode("");
        const dispose = _bindSignal(store.doubled as unknown as Signal<number>, (v) => {
            text.data = String(v);
        });
        expect(text.data).toBe("2");

        store.count.value = 7;
        expect(store.doubled.peek()).toBe(14);
        expect(text.data).toBe("14");
        dispose();
        store.$dispose();
    });

    it("T1/T2 binding disposal drains release queue and uses Object.is for NaN", () => {
        const a = signal<number>(NaN);
        let evalCount = 0;
        const c = computed(() => {
            evalCount++;
            return a.value;
        });

        let writes = 0;
        const disposeT1 = _bindSignal(c, () => { writes++; });
        expect(writes).toBe(1);
        expect(evalCount).toBe(1);

        // Writing NaN again should NOT re-write due to Object.is
        a.value = NaN;
        expect(writes).toBe(1);

        // Disposing T1 binding must drop upstream computed liveness immediately
        disposeT1();
        a.value = 42;
        // Because `c` is no longer live, writing `a` must not eagerly evaluate `c`
        expect(evalCount).toBe(1);

        const disposeT2 = _bindDerived(c, () => c.value + 1, () => { writes++; });
        expect(evalCount).toBe(2);
        disposeT2();
        a.value = 99;
        expect(evalCount).toBe(2);
    });

    it("TextBindingNode recovers after throwing and does not stick in RUNNING", () => {
        const fail = signal(false);
        const text = document.createTextNode("");

        createRoot((dispose) => {
            const disposeBinding = _bindText(text, () => {
                if (fail.value) throw new Error("boom");
                return "recovered";
            });
            expect(text.data).toBe("recovered");
            expect(() => { fail.value = true; }).toThrow("boom");
            // Subsequent update must still run cleanly instead of staying stuck in RUNNING
            expect(() => { fail.value = false; }).not.toThrow();
            expect(text.data).toBe("recovered");
            disposeBinding();
            dispose();
        });
    });

    it("watch(sig, cb, { immediate: true, once: true }) stops after initial invocation", () => {
        const count = signal(1);
        const calls: number[] = [];
        watch(count, (v) => calls.push(v), { immediate: true, once: true });

        expect(calls).toEqual([1]);
        count.value = 2;
        count.value = 3;
        expect(calls).toEqual([1]);
    });

    it("EffectNode does not double-invoke previous cleanup when _fn throws", () => {
        const s = signal(0);
        let cleanups = 0;
        const stop = effect(() => {
            const v = s.value;
            if (v === 1) throw new Error("fail-on-1");
            return () => { cleanups++; };
        });

        expect(() => { s.value = 1; }).toThrow("fail-on-1");
        expect(cleanups).toBe(1);

        stop();
        // Cleanup from run 0 must NOT fire a second time on dispose
        expect(cleanups).toBe(1);
    });

    it("link() cursor scales cleanly with many dependencies and branch changes", () => {
        const sigs = Array.from({ length: 120 }, (_, i) => signal(i));
        const toggle = signal(true);
        const sum = computed(() => {
            let total = 0;
            const start = toggle.value ? 0 : 60;
            for (let i = start; i < start + 60; i++) total += sigs[i].value;
            return total;
        });

        expect(sum.value).toBe((59 * 60) / 2);
        sigs[0].value = 100;
        expect(sum.value).toBe((59 * 60) / 2 + 100);
        toggle.value = false;
        expect(sum.value).toBe(sigs.slice(60).reduce((a, s) => a + s.value, 0));
    });

    it("store.$reset() clones baseline references and $dispose() disposes getters", () => {
        const store = createStore(
            { nested: { items: ["a"] } },
            { getters: (s) => ({ len: computed(() => s.nested.value.items.length) }) },
        );

        store.nested.value.items.push("b");
        store.$reset();
        expect(store.nested.value.items).toEqual(["a"]);

        // Mutating after first reset must NOT corrupt the cached baseline
        store.nested.value.items.push("c");
        store.$reset();
        expect(store.nested.value.items).toEqual(["a"]);

        store.$dispose();
    });

    it("persistPlugin cancels pending debounced writes on $dispose()", () => {
        vi.useFakeTimers();
        const writes: string[] = [];
        const memStorage = {
            getItem: () => null,
            setItem: (_k: string, v: string) => { writes.push(v); },
            removeItem: () => {},
            clear: () => {},
            key: () => null,
            length: 0,
        } as Storage;

        const store = createStore(
            { count: 0 },
            { plugins: [persistPlugin("debounced-test", { storage: memStorage, debounce: 200 })] },
        );
        store.count.value = 42;
        store.$dispose();
        vi.advanceTimersByTime(500);
        expect(writes.length).toBe(0);
        vi.useRealTimers();
    });
});

// =============================================================================
// Phase 2 — Templates, XSS, DOM Writes, Events, SVG, .prop=, liveList
// =============================================================================

describe("Phase 2: Templates, Security, Events, SVG & .prop=", () => {
    it("props= blocks SRCDOC (case-insensitive) and string on* attributes in client & SSR", async () => {
        const badProps = {
            SRCDOC: "<script>alert(1)</script>",
            srcDoc: "<img onerror=alert(1)>",
            onclick: "alert(1)",
            ONMOUSEOVER: "alert(2)",
            href: "javascript:alert(3)",
            title: "safe",
            "aria-expanded": false,
            "data-active": true,
            style: { color: "red", background: null },
        };

        const tpl = html`<iframe props=${badProps}></iframe>`;
        const host = document.createElement("div");
        const h = tpl.mount(host);
        const el = host.querySelector("iframe")!;
        expect(el.getAttribute("srcdoc")).toBeNull();
        expect(el.getAttribute("SRCDOC")).toBeNull();
        expect(el.getAttribute("onclick")).toBeNull();
        expect(el.getAttribute("ONMOUSEOVER")).toBeNull();
        expect(el.getAttribute("href")).toBe("");
        expect(el.getAttribute("title")).toBe("safe");
        expect(el.getAttribute("aria-expanded")).toBe("false");
        expect(el.getAttribute("data-active")).toBe("true");
        h.unmount();

        const ssr = await renderToString(tpl);
        expect(ssr).not.toMatch(/srcdoc/i);
        expect(ssr).not.toMatch(/onclick/i);
        expect(ssr).not.toMatch(/onmouseover/i);
        expect(ssr).not.toMatch(/javascript:/i);
        expect(ssr).toContain('title="safe"');
        expect(ssr).toContain('aria-expanded="false"');
        expect(ssr).toContain('data-active="true"');
        expect(ssr).toContain("color:red");
        expect(ssr).not.toContain("null");
    });

    it("queueDomWrite cancels stale text writes when switching to a template in the same tick", async () => {
        const mode = signal<"text" | "tpl">("text");
        const host = document.createElement("div");
        const h = html`<div>${() => (mode.value === "text" ? "hello" : html`<span class="live">tpl</span>`)}</div>`.mount(host);

        expect(host.textContent).toBe("hello");
        // Queue a text update then immediately switch to template before microtask flushes
        mode.value = "tpl";
        await Promise.resolve();
        expect(host.querySelector("span.live")?.textContent).toBe("tpl");
        h.unmount();
    });

    it("event modifiers check keyMatch and .self BEFORE preventDefault / stopPropagation", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        let enters = 0;
        let selfClicks = 0;
        let outerClicks = 0;

        const h = html`
            <div @click=${() => outerClicks++}>
                <input @keydown.enter.prevent=${() => enters++} />
                <div class="box" @click.self.stop=${() => selfClicks++}>
                    <span class="child">inner</span>
                </div>
            </div>
        `.mount(host);

        const input = host.querySelector("input")!;
        const keyA = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
        input.dispatchEvent(keyA);
        expect(keyA.defaultPrevented).toBe(false);
        expect(enters).toBe(0);

        const keyEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
        input.dispatchEvent(keyEnter);
        expect(keyEnter.defaultPrevented).toBe(true);
        expect(enters).toBe(1);

        // Clicking child inside .self.stop must NOT stop propagation to outer div
        host.querySelector(".child")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(selfClicks).toBe(0);
        expect(outerClicks).toBe(1);

        // Clicking box itself triggers handler and stops propagation
        host.querySelector(".box")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(selfClicks).toBe(1);
        expect(outerClicks).toBe(1);

        h.unmount();
        host.remove();
    });

    it("non-delegated events (.once) honor key modifiers", () => {
        const host = document.createElement("div");
        let count = 0;
        const h = html`<input @keydown.enter.once=${() => count++} />`.mount(host);
        const input = host.querySelector("input")!;

        input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
        expect(count).toBe(0);

        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(count).toBe(1);

        // .once must have detached after the matching Enter
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(count).toBe(1);
        h.unmount();
    });

    it("detectContext handles > and = inside quoted attributes", () => {
        const host = document.createElement("div");
        const label = signal("ok");
        const h = html`<div title="a > b = c" data-v=${() => label.value}>body</div>`.mount(host);
        const div = host.querySelector("div")!;
        expect(div.getAttribute("title")).toBe("a > b = c");
        expect(div.getAttribute("data-v")).toBe("ok");
        h.unmount();
    });

    it("svg`` creates SVG-namespaced elements on client and renders cleanly in SSR", async () => {
        const r = signal(10);
        const icon = svg`<g><circle cx="12" cy="12" r=${() => String(r.value)}></circle></g>`;
        const host = document.createElement("div");
        const h = html`<svg viewBox="0 0 24 24">${icon}</svg>`.mount(host);

        const circle = host.querySelector("circle")!;
        expect(circle.namespaceURI).toBe("http://www.w3.org/2000/svg");
        expect(circle.getAttribute("r")).toBe("10");
        r.value = 16;
        await Promise.resolve();
        expect(circle.getAttribute("r")).toBe("16");
        h.unmount();

        const ssr = await renderToString(html`<svg>${icon}</svg>`);
        expect(ssr).toContain('<circle cx="12" cy="12" r="16"></circle>');
    });

    it(".prop= binds DOM properties directly without leaking .prop attributes", async () => {
        const ind = signal(true);
        const host = document.createElement("div");
        const h = html`<input type="checkbox" .indeterminate=${() => ind.value} />`.mount(host);
        const input = host.querySelector("input") as HTMLInputElement;

        expect(input.indeterminate).toBe(true);
        expect(input.getAttribute(".indeterminate")).toBeNull();
        ind.value = false;
        await Promise.resolve();
        expect(input.indeterminate).toBe(false);
        h.unmount();
    });

    it("liveList batches index signal updates during insert/remove/move", async () => {
        const list = liveList<{ id: string; name: string }, string>({
            key: (item) => item.id,
            render: (getItem, getIndex) => html`<li>${() => `${getIndex()}:${getItem().name}`}</li>`,
        });

        const host = document.createElement("ul");
        const h = html`${list}`.mount(host);
        list.push({ id: "a", name: "A" });
        list.push({ id: "b", name: "B" });
        list.push({ id: "c", name: "C" });
        list.move("c", 0);
        await Promise.resolve();
        expect(Array.from(host.querySelectorAll("li")).map((el) => el.textContent)).toEqual([
            "0:C",
            "1:A",
            "2:B",
        ]);
        h.unmount();
    });
});

// =============================================================================
// Phase 3 — Components, SSR/Hydration Protocol & DevTools
// =============================================================================

describe("Phase 3: Components, SSR/Hydration & DevTools", () => {
    it("portal, transition, and createErrorBoundary support defineComponent and SSR", async () => {
        const Badge = defineComponent<{ text: string }>((props) => {
            return html`<span class="badge">${() => props?.text}</span>`;
        });

        const target = document.createElement("div");
        const host = document.createElement("div");

        const p = portal(Badge({ text: "in-portal" }), target);
        const pHandle = mount(html`<div>${p}</div>`, host);
        expect(target.querySelector(".badge")?.textContent).toBe("in-portal");
        pHandle.unmount();

        const pSsr = await renderToString(html`<div>${portal(Badge({ text: "ssr" }), target)}</div>`);
        expect(pSsr).toContain("<div>");

        const show = signal(true);
        const tSsr = await renderToString(html`<div>${transition(() => (show.value ? Badge({ text: "vis" }) : null))}</div>`);
        expect(tSsr).toContain('<span class="badge">vis</span>');

        const ebSsr = await renderToString(
            html`<div>${createErrorBoundary(Badge({ text: "safe" }), () => html`<p>err</p>`)}</div>`,
        );
        expect(ebSsr).toContain('<span class="badge">safe</span>');
    });

    it("SSR provide() in defineComponent setup is visible to child inject()", async () => {
        const ThemeKey = createInjectionKey<string>("theme");
        const Child = defineComponent(() => {
            const theme = inject(ThemeKey);
            return html`<span>${theme ?? "none"}</span>`;
        });
        const Parent = defineComponent(() => {
            provide(ThemeKey, "dark");
            return html`<div>${Child({})}</div>`;
        });

        const ssr = await renderToString(Parent({}));
        expect(ssr).toContain("<span>dark</span>");
    });

    it("hydrate mismatch remount clears SSR DOM and disposes fresh owner on unmount", () => {
        let cleaned = 0;
        const count = signal(1);
        const Widget = defineComponent((_props, ctx) => {
            ctx.onMount(() => () => { cleaned++; });
            return html`<p class="w">${() => count.value}</p>`;
        });

        const host = document.createElement("div");
        host.innerHTML = `<section class="stale">wrong</section>`;
        const handle = hydrate(Widget({}), host, { mismatch: "remount" });

        expect(host.querySelector(".stale")).toBeNull();
        expect(host.querySelectorAll(".w").length).toBe(1);
        expect(host.querySelector(".w")?.textContent).toBe("1");

        handle.unmount();
        expect(cleaned).toBe(1);
    });

    it("enableDevTools reports live v4 signal subscribers without throwing", () => {
        const s = signal(10);
        const stop = effect(() => { s.value; });
        enableDevTools();
        expect(document.querySelector("[data-elur-devtools-root]")).not.toBeNull();
        disableDevTools();
        stop();
    });
});

// =============================================================================
// Phase 4 — Router, Async, Forms
// =============================================================================

describe("Phase 4: Router, Async & Forms", () => {
    it("Router inherits parent beforeEnter guards, merges meta, batches state, catches async guard errors, and supports memory mode", async () => {
        const guardOrder: string[] = [];
        const errors: unknown[] = [];
        const router = createRouter(
            [
                { path: "/", component: () => html`<p>home</p>` },
                {
                    path: "/admin",
                    meta: { requiresAuth: true, role: "base" },
                    beforeEnter: () => { guardOrder.push("parent"); },
                    children: [
                        {
                            path: "/users/:id",
                            meta: { role: "admin" },
                            beforeEnter: () => { guardOrder.push("child"); },
                            component: () => html`<p>users</p>`,
                        },
                        {
                            path: "/boom",
                            beforeEnter: async () => { throw new Error("guard-boom"); },
                            component: () => html`<p>boom</p>`,
                        },
                    ],
                },
            ],
            {
                mode: "memory",
                initialPath: "/",
                onError: (err) => errors.push(err),
            },
        );

        const resolved = router.resolve("/admin/users/7");
        expect(resolved.matched).toBe(true);
        expect(resolved.meta).toEqual({ requiresAuth: true, role: "admin" });

        let effectRuns = 0;
        const stop = effect(() => {
            router.current.value;
            router.params.value;
            router.query.value;
            router.intent.value;
            router.canGoBack.value;
            effectRuns++;
        });
        expect(effectRuns).toBe(1);

        router.navigate("/admin/users/7?tab=profile");
        expect(guardOrder).toEqual(["parent", "child"]);
        expect(router.current.value).toBe("/admin/users/7");
        expect(router.params.value.id).toBe("7");
        expect(router.query.value.tab).toBe("profile");
        expect(router.canGoBack.value).toBe(true);
        // All 5 signals committed inside a single batch()
        expect(effectRuns).toBe(2);

        router.back();
        expect(router.current.value).toBe("/");
        expect(router.canGoBack.value).toBe(false);

        router.forward();
        expect(router.current.value).toBe("/admin/users/7");

        router.navigate("/admin/boom");
        await Promise.resolve();
        await Promise.resolve();
        expect(errors.length).toBe(1);
        expect(router.current.value).toBe("/admin/users/7");

        stop();
        router.dispose();
    });

    it("RouterView preserves parent layout instance across child navigations", () => {
        let layoutMounts = 0;
        const Layout = defineComponent((_p, ctx) => {
            ctx.onMount(() => { layoutMounts++; });
            return html`<section class="layout">${new RouterView(1)}</section>`;
        });

        const router = createRouter(
            [
                {
                    path: "/dash",
                    component: () => Layout({}),
                    children: [
                        { path: "/a", component: () => html`<span class="page">A</span>` },
                        { path: "/b", component: () => html`<span class="page">B</span>` },
                    ],
                },
            ],
            { mode: "memory", initialPath: "/dash/a" },
        );

        const host = document.createElement("div");
        const h = mount(new RouterView(0, router), host, { router });
        expect(layoutMounts).toBe(1);
        expect(host.querySelector(".page")?.textContent).toBe("A");

        router.navigate("/dash/b");
        expect(host.querySelector(".page")?.textContent).toBe("B");
        // Layout must NOT have remounted!
        expect(layoutMounts).toBe(1);

        h.unmount();
        router.dispose();
    });

    it("Link supports LinkOptions (class/activeClass) and ignores modifier clicks", async () => {
        const router = createRouter(
            [
                { path: "/", component: () => html`<span>home</span>` },
                { path: "/about", name: "about", component: () => html`<span>about</span>` },
            ],
            { mode: "memory", initialPath: "/" },
        );

        const host = document.createElement("div");
        document.body.appendChild(host);
        const h = mount(
            new Link({ name: "about" }, "About", { router, class: "nav", activeClass: "is-active" }),
            host,
            { router },
        );
        const a = host.querySelector("a")!;
        expect(a.getAttribute("href")).toBe("/about");
        expect(a.getAttribute("class")).toBe("nav");

        // Ctrl+click must NOT trigger SPA navigation
        const ctrlClick = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
        a.dispatchEvent(ctrlClick);
        expect(router.current.value).toBe("/");
        expect(ctrlClick.defaultPrevented).toBe(false);

        // Normal click navigates and adds activeClass
        a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
        expect(router.current.value).toBe("/about");
        await Promise.resolve();
        expect(a.getAttribute("class")).toBe("nav is-active");

        h.unmount();
        host.remove();
        router.dispose();
    });

    it("suspend() guards stale races via AbortSignal, resolves in SSR, and lazy() supports functional components", async () => {
        const refresh = signal(0);
        const signals: AbortSignal[] = [];
        const resolvers: Array<(v: string) => void> = [];

        const comp = suspend(
            (ctx) => {
                if (ctx?.signal) signals.push(ctx.signal);
                return new Promise<string>((resolve) => { resolvers.push(resolve); });
            },
            (data) => html`<p class="data">${data}</p>`,
            { invalidate: refresh },
        );

        const host = document.createElement("div");
        const h = mount(comp, host);
        await Promise.resolve();
        expect(resolvers.length).toBe(1);

        // Trigger a second fetch before the first resolves
        refresh.value = 1;
        await Promise.resolve();
        expect(resolvers.length).toBe(2);
        expect(signals[0].aborted).toBe(true);

        // Resolve second (newer) first, then first (stale) later
        resolvers[1]("fresh");
        await Promise.resolve();
        await Promise.resolve();
        expect(host.querySelector(".data")?.textContent).toBe("fresh");

        resolvers[0]("stale");
        await Promise.resolve();
        await Promise.resolve();
        expect(host.querySelector(".data")?.textContent).toBe("fresh");
        h.unmount();

        // SSR await support
        const ssr = await renderToString(
            suspend(async () => "server-data", (d) => html`<b>${d}</b>`),
        );
        expect(ssr).toContain("<b>server-data</b>");

        // lazy() with defineComponent
        const LazyComp = defineComponent(() => html`<em class="lazy-fn">loaded</em>`);
        const load = lazy(async () => ({ default: LazyComp }));
        const lazyHost = document.createElement("div");
        const lh = mount(load(), lazyHost);
        await new Promise((r) => setTimeout(r, 10));
        expect(lazyHost.querySelector(".lazy-fn")?.textContent).toBe("loaded");
        lh.unmount();
    });

    it("Forms: O(1) validation, shouldValidate on blur, prototype pollution guard, double-submit guard, and fieldArray owner cleanup", async () => {
        let bRuns = 0;
        const form = createForm(
            { a: "x", b: "y" },
            {
                validators: {
                    a: [required()],
                    b: [(v) => { bRuns++; return v ? null : "req"; }],
                },
            },
        );

        // Read initial error on b
        expect(form.fields.b.rawError.value).toBeNull();
        expect(bRuns).toBe(1);

        // Editing `a` must NOT re-run `b`'s 1-arg validator!
        form.fields.a.setValue("changed");
        expect(form.fields.b.rawError.value).toBeNull();
        expect(bRuns).toBe(1);

        // shouldValidate: true shows error immediately even under default validateOn: "blur"
        form.fields.a.setValue("", { shouldValidate: true });
        expect(form.fields.a.error.value).not.toBeNull();

        // Prototype pollution guard
        const polluted = createForm(JSON.parse('{"__proto__":{"polluted":true},"ok":"yes"}'));
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        expect(polluted.values.value).toEqual({ ok: "yes" });
        polluted.dispose();

        // Double-submit prevention + onSubmitError
        let submitCalls = 0;
        let submitError: unknown = null;
        let rejectSubmit!: (e: unknown) => void;
        const asyncForm = createForm(
            { name: "Alice" },
            { onSubmitError: (e) => { submitError = e; } },
        );
        const handler = asyncForm.handleSubmit(() => {
            submitCalls++;
            return new Promise<void>((_, reject) => { rejectSubmit = reject; });
        });
        const ev = new Event("submit");
        handler(ev);
        handler(ev); // ignored while isSubmitting === true
        expect(submitCalls).toBe(1);
        rejectSubmit(new Error("submit-fail"));
        await Promise.resolve();
        await Promise.resolve();
        expect((submitError as Error)?.message).toBe("submit-fail");
        expect(asyncForm.isSubmitting.value).toBe(false);
        asyncForm.dispose();
        form.dispose();

        // elurFieldArray disposes appended items when owner disposes
        let arr!: ReturnType<typeof elurFieldArray<{ name: string }>>;
        createRoot((dispose) => {
            arr = elurFieldArray([{ name: "first" }], { name: [required()] });
            arr.append({ name: "" });
            expect(arr.length.value).toBe(2);
            dispose();
        });
        // After owner disposal, length computed was disposed cleanly
        expect(arr.fields.peek().length).toBe(2);
    });

    it("Root barrel exports constSignal, ReactiveCycleError, svg, liveList, and cache helpers", () => {
        expect(constSignal(42).value).toBe(42);
        expect(ReactiveCycleError.prototype).toBeInstanceOf(Error);
        expect(typeof svg).toBe("function");
        expect(typeof liveList).toBe("function");
        expect(typeof invalidateSuspenseCache).toBe("function");
    });
});
