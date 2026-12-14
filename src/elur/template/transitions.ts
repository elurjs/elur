import { _renderEffect, untrack } from "../reactivity.js";
import { isElurComponent } from "../lifecycle.js";
import { isComponentInvocation } from "../component-kernel.js";
import {
    COMMENT,
    ELUR_RENDER_PROTOCOL,
    type ElurTemplate,
    type ElurMountHandle,
    type RenderableContent,
    type TransitionContent,
} from "./types.js";
import { _mountRenderable } from "./mount-helpers.js";

// =============================================================================
// --- TransitionOptions ---
// =============================================================================

/**
 * Options for `transition()`.  All class-name overrides are optional — by
 * default they are derived from `name` (default `"elur"`).
 *
 * | phase        | from class        | active class        | to class        |
 * |--------------|-------------------|---------------------|-----------------|
 * | enter        | `{n}-enter-from`  | `{n}-enter-active`  | `{n}-enter-to`  |
 * | leave        | `{n}-leave-from`  | `{n}-leave-active`  | `{n}-leave-to`  |
 */
export interface TransitionOptions {
    /**
     * Prefix for all generated CSS classes. Default `"elur"`.
     * e.g. `name: "fade"` generates `.fade-enter-from`, `.fade-leave-to`, …
     */
    name?: string;
    enterFrom?: string;
    enterActive?: string;
    enterTo?: string;
    leaveFrom?: string;
    leaveActive?: string;
    leaveTo?: string;
    /**
     * When `true` the enter transition also plays on the very first render
     * (similar to Vue's `appear`). Default `false`.
     */
    appear?: boolean;
    /**
     * Fallback duration in **milliseconds** used when no `transition-duration`
     * or `animation-duration` is found on the element via `getComputedStyle`.
     */
    duration?: number;
    onBeforeEnter?: (el: Element) => void;
    onAfterEnter?: (el: Element) => void;
    onBeforeLeave?: (el: Element) => void;
    onAfterLeave?: (el: Element) => void;
}

// =============================================================================
// --- Internal transition helpers ---
// =============================================================================

function _resolveTransitionClasses(opts: TransitionOptions) {
    const n = opts.name ?? "elur";
    return {
        enterFrom: opts.enterFrom ?? `${n}-enter-from`,
        enterActive: opts.enterActive ?? `${n}-enter-active`,
        enterTo: opts.enterTo ?? `${n}-enter-to`,
        leaveFrom: opts.leaveFrom ?? `${n}-leave-from`,
        leaveActive: opts.leaveActive ?? `${n}-leave-active`,
        leaveTo: opts.leaveTo ?? `${n}-leave-to`,
    };
}

function _cssMaxDuration(cssValue: string): number {
    return Math.max(0, ...cssValue.split(",").map((s) => parseFloat(s.trim()) || 0));
}

function _waitTransitionEnd(el: Element, fallbackMs = 0): Promise<void> {
    return new Promise((resolve) => {
        const st = getComputedStyle(el);
        const ms =
            Math.max(
                _cssMaxDuration(st.transitionDuration || "0"),
                _cssMaxDuration(st.animationDuration || "0"),
            ) * 1000;
        const wait = ms > 0 ? ms + 100 : fallbackMs;

        if (wait <= 0) { resolve(); return; }

        let timerId: ReturnType<typeof setTimeout>;
        const done = (e: Event) => {
            if (e.target !== el) return;
            clearTimeout(timerId);
            el.removeEventListener("transitionend", done);
            el.removeEventListener("animationend", done);
            resolve();
        };
        el.addEventListener("transitionend", done);
        el.addEventListener("animationend", done);
        timerId = setTimeout(() => {
            el.removeEventListener("transitionend", done);
            el.removeEventListener("animationend", done);
            resolve();
        }, wait);
    });
}

// =============================================================================
// --- transition() ---
// =============================================================================

/**
 * Wraps content with CSS class-based enter/leave transitions.
 * Static content plays enter on mount (only with `appear: true`).
 * Reactive `() => Template | null` auto-animates enter/leave on toggle.
 */
export function transition(
    content: TransitionContent,
    options: TransitionOptions = {},
): ElurTemplate {
    const cls = _resolveTransitionClasses(options);

    const tpl: ElurTemplate = {
        __isElurTemplate: true as const,
        [ELUR_RENDER_PROTOCOL]: {
            async renderServer(ctx) {
                const resolved =
                    typeof content === "function" &&
                        !isElurComponent(content as unknown) &&
                        !isComponentInvocation(content as unknown)
                        ? untrack(content as () => RenderableContent | null)
                        : (content as RenderableContent | null);
                if (resolved == null) return "";
                return ctx.render(resolved);
            },
            hydrateDom(ctx) {
                const end = ctx.bounds?.end ?? null;
                if (ctx.bounds) {
                    let cur = ctx.bounds.start.nextSibling;
                    while (cur && cur !== end) {
                        const next = cur.nextSibling;
                        cur.parentNode?.removeChild(cur);
                        cur = next;
                    }
                }
                return tpl._render(ctx.parent, end);
            },
        },

        mount(container: Element | string): ElurMountHandle {
            const el =
                typeof container === "string"
                    ? (document.querySelector(container) ?? document.body)
                    : container;
            const cleanup = this._render(el, null);
            return { unmount: cleanup };
        },

        _render(parent: Node, before: Node | null): () => void {
            const marker = document.createComment(COMMENT.TRANSITION);
            const endMarker = document.createComment(`${COMMENT.TRANSITION}-end`);
            parent.insertBefore(marker, before);
            parent.insertBefore(endMarker, before);

            let contentCleanup: (() => void) | null = null;
            let leaveCleanup: (() => void) | null = null;
            let leaveGen = 0;
            let isFirstRender = true;

            /** Find first Element node bounded strictly between `marker` and `endMarker`. */
            const getEl = (): Element | null => {
                let node: Node | null = marker.nextSibling;
                while (node && node !== endMarker) {
                    if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
                    node = node.nextSibling;
                }
                return null;
            };

            function mountContent(tpl: RenderableContent): () => void {
                const liveParent = endMarker.parentNode ?? parent;
                return _mountRenderable(tpl, liveParent, endMarker, true);
            }

            /** Mount content and play enter animation (does NOT block). */
            const doEnter = (tpl: RenderableContent, skipAnim = false): void => {
                leaveGen++;
                if (leaveCleanup) {
                    leaveCleanup();
                    leaveCleanup = null;
                }

                contentCleanup = mountContent(tpl);

                const el = getEl();
                const shouldAnimate = el && (!isFirstRender || options.appear) && !skipAnim;
                if (shouldAnimate) {
                    const gen = leaveGen;
                    const doIt = async () => {
                        options.onBeforeEnter?.(el);
                        el.classList.add(cls.enterFrom, cls.enterActive);
                        void el.getBoundingClientRect();
                        await new Promise<void>((r) => requestAnimationFrame(() => r()));
                        if (leaveGen !== gen) return;
                        el.classList.remove(cls.enterFrom);
                        el.classList.add(cls.enterTo);
                        await _waitTransitionEnd(el, options.duration);
                        if (leaveGen !== gen) return;
                        el.classList.remove(cls.enterActive, cls.enterTo);
                        options.onAfterEnter?.(el);
                    };
                    doIt().catch(() => { /* ignore */ });
                }
                isFirstRender = false;
            };

            /** Remove current content after playing leave animation (does NOT block). */
            const doLeave = (): void => {
                const savedCleanup = contentCleanup;
                contentCleanup = null;
                const el = getEl();

                if (!el) { savedCleanup?.(); return; }

                const gen = ++leaveGen;
                leaveCleanup = savedCleanup ?? null;

                const doIt = async () => {
                    options.onBeforeLeave?.(el);
                    el.classList.add(cls.leaveFrom, cls.leaveActive);
                    void el.getBoundingClientRect();
                    await new Promise<void>((r) => requestAnimationFrame(() => r()));
                    if (leaveGen !== gen) return;
                    el.classList.remove(cls.leaveFrom);
                    el.classList.add(cls.leaveTo);
                    await _waitTransitionEnd(el, options.duration);
                    if (leaveGen !== gen) return;
                    el.classList.remove(cls.leaveActive, cls.leaveTo);
                    options.onAfterLeave?.(el);
                    leaveCleanup?.();
                    leaveCleanup = null;
                };
                doIt().catch(() => { /* ignore */ });
            };

            let disposeWatcher: (() => void) | null = null;

            if (
                typeof content === "function" &&
                !isElurComponent(content as unknown) &&
                !isComponentInvocation(content as unknown)
            ) {
                const getter = content as () => RenderableContent | null;
                let prevVal: RenderableContent | null = null;

                disposeWatcher = _renderEffect(() => {
                    const val = getter();
                    const wasNull = prevVal === null;
                    const isNull = val === null;

                    if (wasNull && !isNull) {
                        doEnter(val!);
                    } else if (!wasNull && isNull) {
                        doLeave();
                    } else if (!wasNull && !isNull) {
                        leaveGen++;
                        leaveCleanup?.();
                        leaveCleanup = null;
                        contentCleanup?.();
                        contentCleanup = null;
                        doEnter(val!, true);
                    }
                    prevVal = val;
                });
                isFirstRender = false;
            } else {
                doEnter(content as RenderableContent);
            }

            return () => {
                leaveGen++;
                disposeWatcher?.();
                contentCleanup?.();
                leaveCleanup?.();
                contentCleanup = null;
                leaveCleanup = null;
                marker.remove();
                endMarker.remove();
            };
        },
    };
    return tpl;
}
