import { _pushErrorHandler, _popErrorHandler } from "../reactivity.js";
import { isElurComponent } from "../lifecycle.js";
import { isComponentInvocation } from "../component-kernel.js";
import { _pushComponentContext, _popComponentContext } from "../context.js";
import {
    COMMENT,
    ELUR_RENDER_PROTOCOL,
    type ElurTemplate,
    type ElurMountHandle,
    type ErrorFallback,
    type RenderableContent,
} from "./types.js";
import { _deferOnMount, _mountRenderable, _postMountScopeSub } from "./mount-helpers.js";

// =============================================================================
// --- Error Boundary ---
// =============================================================================

/**
 * Wraps `content` in an error boundary. If rendering or a reactive update
 * throws, the boundary tears down the broken subtree and renders `fallback`.
 */
export function createErrorBoundary(
    content: RenderableContent,
    fallback: ErrorFallback
): ElurTemplate {
    const resolveFallback = (err: unknown): RenderableContent =>
        typeof fallback === "function" &&
            !isElurComponent(fallback as object) &&
            !isComponentInvocation(fallback as object)
            ? (fallback as (err: unknown) => RenderableContent)(err)
            : (fallback as RenderableContent);

    const tpl: ElurTemplate = {
        __isElurTemplate: true as const,
        [ELUR_RENDER_PROTOCOL]: {
            async renderServer(ctx) {
                try {
                    const resolved = typeof content === "function" ? (content as () => unknown)() : content;
                    return await ctx.render(resolved);
                } catch (err) {
                    try {
                        return await ctx.render(resolveFallback(err));
                    } catch {
                        return '<div data-elur-error-boundary="fallback-failed">[elur] Error boundary fallback failed to render.</div>';
                    }
                }
            },
            hydrateDom(ctx) {
                try {
                    const resolved = typeof content === "function" ? (content as () => unknown)() : content;
                    const cleanup = ctx.render(resolved);
                    return typeof cleanup === "function" ? (cleanup as () => void) : undefined;
                } catch {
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
                }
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
            const marker = document.createComment(COMMENT.ERROR_BOUNDARY);
            parent.insertBefore(marker, before);

            let activeCleanup: (() => void) | null = null;
            const runActive = (): void => { activeCleanup?.(); };
            let errored = false;
            let initialRenderDone = false;
            let deferredError: unknown = undefined;
            let hasDeferredError = false;

            // Renders the fallback outside the error handler window.
            // Uses marker.parentNode (not captured `parent`) because `parent` may be
            // a stale DocumentFragment that was already flushed to the live DOM.
            const renderFallback = (err: unknown): void => {
                const liveParent = marker.parentNode;
                if (!liveParent) return;

                let fb: RenderableContent;
                try {
                    fb = resolveFallback(err);
                } catch (e) {
                    console.error("[elur] Error boundary fallback threw while producing the fallback UI:", e);
                    activeCleanup = renderBrokenFallback(liveParent, before);
                    return;
                }

                // Capture reactive errors from effects created inside the fallback.
                _pushErrorHandler(fallbackReactiveErrorHandler);
                try {
                    activeCleanup = _mountRenderable(fb, liveParent, before, true);
                } catch (e) {
                    console.error("[elur] Error boundary fallback threw during render:", e);
                    activeCleanup?.();
                    activeCleanup = renderBrokenFallback(liveParent, before);
                } finally {
                    _popErrorHandler();
                }
            };

            const fallbackReactiveErrorHandler = (e: unknown): void => {
                console.error("[elur] Error boundary fallback threw during a reactive update:", e);
                activeCleanup?.();
                activeCleanup = null;
                const liveParent = marker.parentNode;
                if (liveParent) {
                    activeCleanup = renderBrokenFallback(liveParent, before);
                }
            };

            const renderBrokenFallback = (liveParent: Node, before: Node | null): (() => void) => {
                const el = document.createElement("div");
                el.setAttribute("data-elur-error-boundary", "fallback-failed");
                el.textContent = "[elur] Error boundary fallback failed to render.";
                liveParent.insertBefore(el, before);
                return () => el.remove();
            };

            // Called by effects inside `content` when they throw
            const handleReactiveError = (err: unknown): void => {
                if (errored) return;
                errored = true;
                if (initialRenderDone) {
                    activeCleanup?.();
                    activeCleanup = null;
                    renderFallback(err);
                } else {
                    deferredError = err;
                    hasDeferredError = true;
                }
            };

            _pushErrorHandler(handleReactiveError);
            try {
                // Sub-cola de onMount: si el contenido lanza, sus hooks
                // diferidos se descartan; si no, se fusionan a la cola del
                // render externo y corren post-commit.
                _postMountScopeSub(() => {
                    if (isElurComponent(content)) {
                        _pushComponentContext();
                        try {
                            try { content.onInit?.(); } catch (e) {
                                if (content.onError) content.onError(e); else throw e;
                            }
                            activeCleanup = content.render()._render(parent, before);
                        } finally {
                            _popComponentContext();
                        }
                        if (!errored) {
                            _deferOnMount(() => {
                                try {
                                    const ret = content.onMount?.();
                                    const prev = activeCleanup;
                                    activeCleanup = () => {
                                        try { content.onUnmount?.(); } catch { /* ignore */ }
                                        if (typeof ret === "function") try { ret(); } catch { /* ignore */ }
                                        prev?.();
                                    };
                                } catch (e) {
                                    if (content.onError) content.onError(e); else throw e;
                                }
                            });
                        }
                    } else {
                        activeCleanup = _mountRenderable(content, parent, before);
                    }
                });
            } catch (err) {
                errored = true;
                runActive();
                activeCleanup = null;
                deferredError = err;
                hasDeferredError = true;
            } finally {
                _popErrorHandler();
                initialRenderDone = true;
            }

            if (hasDeferredError) {
                runActive();
                activeCleanup = null;
                renderFallback(deferredError);
            }

            return () => {
                activeCleanup?.();
                marker.remove();
            };
        },
    };
    return tpl;
}
