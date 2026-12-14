import { signal, effect, Signal } from "./reactivity.js";
import { ElurComponent } from "./lifecycle.js";
import type { ComponentInvocation } from "./component-kernel.js";
import {
    ELUR_RENDER_PROTOCOL,
    type ElurTemplate,
    type ElurRenderProtocol,
    type ServerRenderProtocolContext,
} from "./template/types.js";
import { html, isElurTemplate } from "./template/index.js";

// --- Types ---

type AsyncState<T> =
    | { status: "pending" }
    | { status: "resolved"; data: T }
    | { status: "error"; error: unknown };

export type SuspenseView = ElurTemplate | ElurComponent | ComponentInvocation<any>;

export interface SuspenseOptions {
    fallback?: SuspenseView;
    errorFallback?: (err: unknown) => SuspenseView;
    resetOnRefresh?: boolean;
    invalidate?: Signal<unknown>;
    cacheKey?: string;
    staleTime?: number;
}

// --- Default fallbacks ---

let _spinnerStylesInjected = false;
function _ensureSpinnerStyles(): void {
    if (_spinnerStylesInjected || typeof document === "undefined") return;
    _spinnerStylesInjected = true;
    if (document.getElementById("elur-suspense-styles")) return;
    const style = document.createElement("style");
    style.id = "elur-suspense-styles";
    style.textContent = "@keyframes elur-spin{to{transform:rotate(360deg)}}";
    document.head?.appendChild(style);
}

function defaultLoadingFallback(): ElurTemplate {
    _ensureSpinnerStyles();
    return html`
        <span style="color:#52525b;font-size:13px;display:inline-flex;align-items:center;gap:6px">
            <span class="elur-spinner" style="
                display:inline-block;width:14px;height:14px;border-radius:50%;
                border:2px solid #38bdf840;border-top-color:#38bdf8;
                animation:elur-spin .7s linear infinite
            "></span>
            Loading…
        </span>
    `;
}

function defaultErrorTemplate(err: unknown): ElurTemplate {
    return html`
        <span style="color:#f87171;font-size:13px">
            ⚠ ${err instanceof Error ? err.message : String(err)}
        </span>
    `;
}

// --- Suspense Cache ---

interface SuspenseCacheEntry<T = unknown> {
    data?: T;
    fetchedAt: number;
    subscribers: number;
}

const _suspenseCache = new Map<string, SuspenseCacheEntry>();

const DEFAULT_CACHE_TIME = 5 * 60 * 1000;
let _suspenseGcTimer: ReturnType<typeof setInterval> | null = null;
let _suspenseCacheTime = DEFAULT_CACHE_TIME;

function _startSuspenseGC(): void {
    if (_suspenseGcTimer !== null) return;
    _suspenseGcTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of _suspenseCache) {
            if (entry.subscribers <= 0 && (entry.fetchedAt === 0 || now - entry.fetchedAt > _suspenseCacheTime)) {
                _suspenseCache.delete(key);
            }
        }
        if (_suspenseCache.size === 0 && _suspenseGcTimer !== null) {
            clearInterval(_suspenseGcTimer);
            _suspenseGcTimer = null;
        }
    }, 60_000);
    // Allow Node/SSR processes to exit cleanly without waiting for the GC timer.
    (_suspenseGcTimer as unknown as { unref?: () => void })?.unref?.();
}

/** Invalidate a single suspense cache key, or clear the entire suspense cache when omitted. */
export function invalidateSuspenseCache(key?: string): void {
    if (key === undefined) {
        _suspenseCache.clear();
        if (_suspenseGcTimer !== null) {
            clearInterval(_suspenseGcTimer);
            _suspenseGcTimer = null;
        }
        return;
    }
    _suspenseCache.delete(key);
}

/** Configure global suspense cache retention time (milliseconds). */
export function configureSuspenseCache(options: { cacheTime?: number }): void {
    if (typeof options.cacheTime === "number" && options.cacheTime >= 0) {
        _suspenseCacheTime = options.cacheTime;
    }
}

function _getSuspenseCacheEntry<T>(key: string): SuspenseCacheEntry<T> | undefined {
    const entry = _suspenseCache.get(key);
    if (entry && entry.fetchedAt > 0) return entry as SuspenseCacheEntry<T>;
    return undefined;
}

function _setSuspenseCacheEntry<T>(key: string, data: T): void {
    const existing = _suspenseCache.get(key);
    _suspenseCache.set(key, {
        data,
        fetchedAt: Date.now(),
        subscribers: existing?.subscribers ?? 0,
    });
    _startSuspenseGC();
}

function _subscribeSuspenseCache(key: string): void {
    const entry = _suspenseCache.get(key);
    if (entry) {
        entry.subscribers++;
    } else {
        _suspenseCache.set(key, { fetchedAt: 0, subscribers: 1 } as SuspenseCacheEntry<any>);
    }
}

function _unsubscribeSuspenseCache(key: string): void {
    const entry = _suspenseCache.get(key);
    if (entry) {
        entry.subscribers = Math.max(0, entry.subscribers - 1);
        if (entry.subscribers === 0) _startSuspenseGC();
    }
}

function _isSuspenseCacheFresh(key: string, staleTime: number): boolean {
    const entry = _suspenseCache.get(key);
    if (!entry) return false;
    return Date.now() - entry.fetchedAt < staleTime;
}

// --- suspend() ---

/**
 * Runs an async function and renders based on its state (pending/resolved/error).
 *
 * ```ts
 * const refresh = signal(0);
 * suspend(({ signal }) => fetchData(signal), render, { invalidate: refresh });
 * refresh.update(n => n + 1);
 * ```
 */
export function suspend<T>(
    asyncFn: (ctx?: { signal: AbortSignal }) => Promise<T>,
    renderFn: (data: T) => SuspenseView,
    options: SuspenseOptions = {}
): ElurComponent {
    const {
        fallback,
        errorFallback,
        resetOnRefresh = false,
        invalidate,
        cacheKey,
        staleTime = 0,
    } = options;

    const resolvedFallback = fallback ?? defaultLoadingFallback();
    const resolvedErrorFallback = errorFallback ?? defaultErrorTemplate;

    class SuspendComponent extends ElurComponent {
        private _state: Signal<AsyncState<T>>;
        private _disposeWatcher: (() => void) | undefined;
        private _reqId = 0;
        private _abortController: AbortController | null = null;
        private _unmounted = false;

        readonly [ELUR_RENDER_PROTOCOL]: ElurRenderProtocol = {
            renderServer: async (ctx: ServerRenderProtocolContext): Promise<string> => {
                const cached = cacheKey ? _getSuspenseCacheEntry<T>(cacheKey) : undefined;
                if (cached && cached.data !== undefined && _isSuspenseCacheFresh(cacheKey!, staleTime)) {
                    const inner = await ctx.render(renderFn(cached.data));
                    return `<div class="elur-suspense" style="display:contents">${inner}</div>`;
                }
                try {
                    const data = await asyncFn(ctx.signal ? { signal: ctx.signal } : undefined);
                    if (cacheKey) _setSuspenseCacheEntry(cacheKey, data);
                    const inner = await ctx.render(renderFn(data));
                    return `<div class="elur-suspense" style="display:contents">${inner}</div>`;
                } catch (err) {
                    const inner = await ctx.render(resolvedErrorFallback(err));
                    return `<div class="elur-suspense" style="display:contents">${inner}</div>`;
                }
            },
        };

        constructor() {
            super();
            const cached = cacheKey ? _getSuspenseCacheEntry<T>(cacheKey) : undefined;

            this._state = signal<AsyncState<T>>(
                cached && cached.data !== undefined
                    ? { status: "resolved", data: cached.data }
                    : { status: "pending" }
            );
        }

        onMount(): (() => void) | void {
            this._unmounted = false;
            if (cacheKey) _subscribeSuspenseCache(cacheKey);

            const cached = cacheKey ? _getSuspenseCacheEntry<T>(cacheKey) : undefined;

            if (cached && _isSuspenseCacheFresh(cacheKey!, staleTime)) {
                // fresh — skip
            } else if (cached) {
                this._fetch();
            } else {
                this._run();
            }

            if (invalidate) {
                let first = true;
                this._disposeWatcher = effect(() => {
                    invalidate.value;
                    if (first) { first = false; return; }
                    if (cacheKey) _suspenseCache.delete(cacheKey);
                    this._run();
                });
            }

            return () => {
                this._unmounted = true;
                this._reqId++;
                this._abortController?.abort();
                this._abortController = null;
                this._disposeWatcher?.();
                if (cacheKey) _unsubscribeSuspenseCache(cacheKey);
            };
        }

        private _run(): void {
            if (resetOnRefresh || this._state.peek().status === "pending") {
                this._state.value = { status: "pending" };
            }
            this._fetch();
        }

        private _fetch(): void {
            this._abortController?.abort();
            const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
            this._abortController = ac;
            const reqId = ++this._reqId;

            let promise: Promise<T>;
            try {
                promise = Promise.resolve(asyncFn(ac ? { signal: ac.signal } : undefined));
            } catch (err) {
                promise = Promise.reject(err);
            }

            promise.then(
                (data) => {
                    if (this._unmounted || reqId !== this._reqId) return;
                    if (cacheKey) _setSuspenseCacheEntry(cacheKey, data);
                    this._state.value = { status: "resolved", data };
                },
                (err) => {
                    if (this._unmounted || reqId !== this._reqId) return;
                    this._state.value = { status: "error", error: err };
                },
            );
        }

        render(): ElurTemplate {
            return html`<div class="elur-suspense" style="display:contents">${() => {
                const s = this._state.value;
                if (s.status === "pending") return resolvedFallback;
                if (s.status === "error") return resolvedErrorFallback(s.error);
                return renderFn(s.data);
            }}</div>`;
        }
    }

    return new SuspendComponent();
}

// --- lazy() ---

export type LazyComponentExport =
    | (new () => ElurComponent)
    | ((props?: Record<string, unknown>) => SuspenseView);

export interface LazyOptions {
    /** Component selector when the module uses a named export. Defaults to `mod.default`. */
    selector?: (mod: Record<string, unknown>) => LazyComponentExport;
    /** Template shown while the component is loading. */
    fallback?: SuspenseView;
}

function instantiateLazy(Comp: LazyComponentExport): SuspenseView {
    if (typeof Comp === "function" && Comp.prototype instanceof ElurComponent) {
        return new (Comp as new () => ElurComponent)();
    }
    if (typeof Comp === "function") {
        return (Comp as (props?: Record<string, unknown>) => SuspenseView)({});
    }
    return Comp as unknown as SuspenseView;
}

/**
 * Wraps a dynamic import for lazy-loading route components.
 * The module is loaded once and cached. Supports class components (`ElurComponent`),
 * functional components (`defineComponent`), and factory functions, with default or named exports.
 */
export function lazy(
    importFn: () => Promise<Record<string, unknown>>,
    options?: ElurTemplate | LazyOptions
): () => SuspenseView {
    const opts: LazyOptions =
        options === undefined || isElurTemplate(options as object)
            ? { fallback: options as ElurTemplate | undefined }
            : (options as LazyOptions);

    const selector = opts.selector ?? ((mod) => mod.default as LazyComponentExport);
    let Cached: LazyComponentExport | null = null;
    let inflight: Promise<LazyComponentExport> | null = null;

    return (): SuspenseView => {
        if (Cached) return instantiateLazy(Cached);

        return suspend(
            async () => {
                if (Cached) return Cached;
                if (!inflight) {
                    inflight = importFn().then(
                        (mod) => {
                            Cached = selector(mod);
                            inflight = null;
                            return Cached;
                        },
                        (err) => {
                            inflight = null;
                            throw err;
                        },
                    );
                }
                return inflight;
            },
            (Comp) => instantiateLazy(Comp),
            { fallback: opts.fallback }
        );
    };
}