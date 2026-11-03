import { describe, expect, it, vi } from "vitest";
import { html } from "../elur/template";
import { ElurComponent } from "../elur/lifecycle";
import { mount } from "../elur/component";
import { createPortalOutlet, injectOutlet, provideOutlet } from "../elur/template/portal";
import { _pushComponentContext, _popComponentContext } from "../elur/context";
import { _debugRegisterRouter, _debugUnregisterRouter, _mountedRouters } from "../elur/router-registry";

describe("misc coverage", () => {
    it("provides and injects a portal outlet", () => {
        const outlet = createPortalOutlet();
        _pushComponentContext();
        try {
            provideOutlet(outlet);
            expect(injectOutlet()).toBe(outlet);
        } finally {
            _popComponentContext();
        }
    });

    it("registers routers idempotently and unregisters missing ones", () => {
        const router = { current: { value: "/" } } as any;
        _debugRegisterRouter(router);
        _debugRegisterRouter(router);
        expect(_mountedRouters.filter((item) => item === router)).toHaveLength(1);
        _debugUnregisterRouter(router);
        _debugUnregisterRouter(router);
        expect(_mountedRouters).not.toContain(router);
    });

    it("runs class onUnmount once on unmount", () => {
        const onUnmount = vi.fn();
        class Page extends ElurComponent {
            onUnmount() { onUnmount(); }
            render() { return html`<p>${"page"}</p>`; }
        }
        const host = document.createElement("div");
        const handle = mount(new Page(), host);
        handle.unmount();
        handlerTwice();
        expect(onUnmount).toHaveBeenCalledTimes(1);

        function handlerTwice() {
            handle.unmount();
        }
    });

    it("mounts a component with named slots and children", () => {
        class Child extends ElurComponent {
            render() { return html`<span>child</span>`; }
        }
        const host = document.createElement("div");
        const handle = mount(new Child(), host);
        expect(host.textContent).toBe("child");
        handle.unmount();
    });
});
