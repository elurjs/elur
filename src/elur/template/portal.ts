import type { ElurComponent } from "../lifecycle.js";
import type { ComponentInvocation } from "../component-kernel.js";
import { provide, inject, createInjectionKey } from "../context.js";
import {
    ELUR_RENDER_PROTOCOL,
    type ElurTemplate,
    type ElurMountHandle,
    type ElurRef,
    type PortalOutlet,
} from "./types.js";
import { _mountRenderable } from "./mount-helpers.js";

// =============================================================================
// --- PortalOutlet ---
// =============================================================================

/** Creates a PortalOutlet token for decoupled portal targeting. */
export function createPortalOutlet(): PortalOutlet {
    return { __isPortalOutlet: true as const, _container: null };
}

/** Declares the DOM anchor for a PortalOutlet inside a template. */
export function portalOutlet(outlet: PortalOutlet): ElurTemplate {
    const _render = (parent: Node, before: Node | null): (() => void) => {
        const el = document.createElement("div");
        el.setAttribute("data-elur-outlet", "");
        outlet._container = el;
        parent.insertBefore(el, before);
        return () => {
            outlet._container = null;
            el.remove();
        };
    };

    return {
        __isElurTemplate: true as const,
        [ELUR_RENDER_PROTOCOL]: {
            renderServer: () => '<div data-elur-outlet=""></div>',
            hydrateDom(ctx) {
                const start = ctx.bounds?.start.nextSibling ?? ctx.parent.firstChild;
                const end = ctx.bounds?.end ?? null;
                let cur: Node | null = start;
                while (cur && cur !== end) {
                    if (cur.nodeType === 1 && (cur as Element).hasAttribute("data-elur-outlet")) {
                        outlet._container = cur as Element;
                        return () => {
                            outlet._container = null;
                        };
                    }
                    cur = cur.nextSibling;
                }
                return _render(ctx.parent, end);
            },
        },
        mount(container: Element | string): ElurMountHandle {
            const el =
                typeof container === "string"
                    ? (document.querySelector(container) ?? document.body)
                    : container;
            const cleanup = _render(el, null);
            return { unmount: cleanup };
        },
        _render,
    };
}

// =============================================================================
// --- portal() ---
// =============================================================================

/**
 * Renders `content` into `target` instead of the current tree position.
 * Useful for modals, tooltips, and overlays that must escape overflow clipping.
 * Returns a ElurTemplate — works inside reactive conditionals.
 *
 * @param content  Template, class component, or functional component to render.
 * @param target   CSS selector, Element, PortalOutlet, or ElurRef. Defaults to `document.body` on client.
 */
export function portal(
    content: ElurTemplate | ElurComponent | ComponentInvocation<any>,
    target?: Element | string | PortalOutlet | ElurRef<Element>,
): ElurTemplate {
    const _render = (_parent: Node, _before: Node | null): (() => void) => {
        const resolvedTarget = target ?? document.body;
        let targetEl: Element;
        if (typeof resolvedTarget === "string") {
            targetEl = document.querySelector(resolvedTarget) ?? document.body;
        } else if (typeof Element !== "undefined" && resolvedTarget instanceof Element) {
            targetEl = resolvedTarget;
        } else if ("__isPortalOutlet" in resolvedTarget) {
            targetEl = (resolvedTarget as PortalOutlet)._container ?? document.body;
        } else {
            targetEl = (resolvedTarget as ElurRef<Element>).el ?? document.body;
        }

        return _mountRenderable(content, targetEl, null);
    };

    return {
        __isElurTemplate: true as const,
        [ELUR_RENDER_PROTOCOL]: {
            renderServer: () => "",
            hydrateDom: (ctx) => _render(ctx.parent, ctx.bounds?.end ?? null),
        },

        mount(container: Element | string): ElurMountHandle {
            const el =
                typeof container === "string"
                    ? (document.querySelector(container) ?? document.body)
                    : container;
            const cleanup = _render(el, null);
            return { unmount: cleanup };
        },

        _render,
    };
}

// =============================================================================
// --- Portal outlet via provide/inject ---
// =============================================================================

const _OUTLET_KEY = createInjectionKey<PortalOutlet>("elur:portal-outlet");

/** Provides a PortalOutlet to descendant components via dependency injection. */
export function provideOutlet(outlet: PortalOutlet): void {
    provide(_OUTLET_KEY, outlet);
}

/** Injects the nearest PortalOutlet provided by an ancestor. */
export function injectOutlet(): PortalOutlet | undefined {
    return inject(_OUTLET_KEY);
}
