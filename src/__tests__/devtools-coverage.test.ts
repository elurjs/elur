import { afterEach, describe, expect, it, vi } from "vitest";
import { disableDevTools, enableDevTools, _listSignals } from "../elur/devtools";
import { signal } from "../elur/reactivity";
import { ElurComponent } from "../elur/lifecycle";
import { mount } from "../elur/component";
import { html } from "../elur/template";
import { createRouter, _resetRouter } from "../elur/router";

afterEach(() => {
    disableDevTools();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("devtools coverage", () => {
    it("is a no-op without a document", () => {
        vi.stubGlobal("document", undefined);
        const handle = enableDevTools();
        expect(() => handle.disable()).not.toThrow();
    });

    it("toggles the panel open and closed", () => {
        const handle = enableDevTools();
        const button = document.querySelector("[data-elur-devtools-root] > button") as HTMLButtonElement;
        const panel = document.querySelector("[data-elur-devtools-panel]") as HTMLDivElement;
        expect(panel.style.display).toBe("none");
        button.click();
        expect(panel.style.display).toBe("block");
        button.click();
        expect(panel.style.display).toBe("none");
        handle.disable();
    });

    it("shows the empty router state when no router is active", () => {
        const handle = enableDevTools({ initiallyOpen: true });
        const routerTab = document.querySelector("button[data-elur-devtools-tab='router']") as HTMLButtonElement;
        routerTab.click();
        const content = document.querySelector("[data-elur-devtools-content]") as HTMLDivElement;
        expect(content.textContent).toContain("No active Elur router");
        handle.disable();
    });

    it("handles weak refs that dereference to nothing", () => {
        const RealWeakRef = globalThis.WeakRef;
        vi.stubGlobal("WeakRef", class {
            constructor(_value: unknown) { }
            deref() { return undefined; }
        });
        const handle = enableDevTools();
        signal(1);
        expect(_listSignals()).toEqual([]);
        vi.stubGlobal("WeakRef", RealWeakRef);
        handle.disable();
    });

    it("works without WeakRef for signals", () => {
        const RealWeakRef = globalThis.WeakRef;
        const handle = enableDevTools();
        try {
            vi.stubGlobal("WeakRef", undefined);
            signal(1);
            expect(_listSignals().length).toBeGreaterThan(0);
        } finally {
            vi.stubGlobal("WeakRef", RealWeakRef);
            handle.disable();
        }
    });

    it("renders circular component props without throwing", async () => {
        vi.useFakeTimers();
        try {
            class Circular extends ElurComponent {
                data: Record<string, unknown> = {};
                constructor() {
                    super();
                    this.data.self = this.data;
                }
                render() { return html`<div>circular</div>`; }
            }
            const host = document.createElement("div");
            document.body.appendChild(host);
            const handle = enableDevTools({ initiallyOpen: true, refreshMs: 100 });
            const mounted = mount(new Circular(), host);
            const componentsTab = document.querySelector("button[data-elur-devtools-tab='components']") as HTMLButtonElement;
            componentsTab.click();
            await vi.advanceTimersByTimeAsync(120);
            const content = document.querySelector("[data-elur-devtools-content]") as HTMLDivElement;
            expect(content.textContent).toContain("Circular");
            mounted.unmount();
            host.remove();
            handle.disable();
        } finally {
            vi.useRealTimers();
        }
    });

    it("formats relative times in signal history", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(1_000));
        try {
            const handle = enableDevTools({ initiallyOpen: true, refreshMs: 100 });
            const s = signal(1);
            await vi.advanceTimersByTimeAsync(120);
            const content = document.querySelector("[data-elur-devtools-content]") as HTMLDivElement;
            expect(content.textContent).toContain("ms ago");

            vi.setSystemTime(new Date(2_500));
            s.value = 2;
            vi.setSystemTime(new Date(4_000));
            await vi.advanceTimersByTimeAsync(120);
            expect(content.textContent).toContain("1s ago");

            vi.setSystemTime(new Date(62_000));
            s.value = 3;
            vi.setSystemTime(new Date(122_000));
            await vi.advanceTimersByTimeAsync(120);
            expect(content.textContent).toContain("1m ago");
            handle.disable();
        } finally {
            vi.useRealTimers();
        }
    });

    it("restores scroll position when switching tabs", async () => {
        vi.useFakeTimers();
        try {
            const handle = enableDevTools({ initiallyOpen: true, refreshMs: 100 });
            for (let i = 0; i < 20; i++) signal(i);
            await vi.advanceTimersByTimeAsync(120);
            const signalsScroll = document.querySelector("[data-elur-devtools-scroll='signals']") as HTMLDivElement;
            signalsScroll.scrollTop = 10;
            const componentsTab = document.querySelector("button[data-elur-devtools-tab='components']") as HTMLButtonElement;
            componentsTab.click();
            const signalsTab = document.querySelector("button[data-elur-devtools-tab='signals']") as HTMLButtonElement;
            signalsTab.click();
            expect(signalsScroll.scrollTop).toBe(10);
            handle.disable();
        } finally {
            vi.useRealTimers();
        }
    });

    it("renders a wildcard router path", async () => {
        vi.useFakeTimers();
        try {
            _resetRouter();
            const router = createRouter([
                { path: "/", component: () => html`<div>home</div>` },
                { path: "*", component: () => html`<div>wild</div>` },
            ]);
            await router.navigate("/missing");
            const handle = enableDevTools({ initiallyOpen: true, refreshMs: 100 });
            const routerTab = document.querySelector("button[data-elur-devtools-tab='router']") as HTMLButtonElement;
            routerTab.click();
            await vi.advanceTimersByTimeAsync(120);
            const content = document.querySelector("[data-elur-devtools-content]") as HTMLDivElement;
            expect(content.textContent).toContain("matched: *");
            handle.disable();
        } finally {
            _resetRouter();
            vi.useRealTimers();
        }
    });
});
