import { AsyncLocalStorage } from "node:async_hooks";
import { _popComponentContext, _pushComponentContext, _setContextScopeResolver } from "../context.js";
import { isElurComponent, type ElurComponent } from "../lifecycle.js";
import {
    isKeyedList,
    isElurTemplate,
    ELUR_RENDER_PROTOCOL,
    ELUR_TEMPLATE_DESCRIPTOR,
    type ServerRenderProtocolContext,
    type SsrEmit,
    type TemplateBindingContext,
    type TemplateDescriptor,
} from "../template/types.js";
import { isUrlAttrName, sanitizeUrl } from "../template/sanitize.js";
import { normalizeRepeatKey, serializeRepeatKey } from "../template/keyed.js";
import { Signal, untrack, runWithOwner } from "../reactivity.js";
import { isElurSlot } from "../component-kernel.js";
import { isDerivedBinding } from "../template/types.js";

// Local guards avoid sharing the same minified import binding name with
// callback parameters in the same module (esbuild bug with shared chunks).
const isTemplate = isElurTemplate;
const isKeyed = isKeyedList;

export interface RenderErrorInfo {
    /** Binding index inside the descriptor (or -1 for root/component errors). */
    index: number;
    /** Binding context where the error occurred. */
    context: "node" | "attribute" | "event" | "root" | "component";
    /** The original error. */
    cause: unknown;
    /** Debug name of the component when the error happened inside one. */
    component?: string;
}

export interface ServerRenderOptions {
    markers?: "none" | "hydration";
    signal?: AbortSignal;
    context?: unknown;
    onError?: (error: unknown, info: RenderErrorInfo) => void;
}

/** A fragment of the rendered markup, streamed incrementally by `renderToChunks`. */
export interface RenderChunk {
    type: "markup" | "boundary-start" | "boundary-end" | "error" | "done";
    value: string;
    index: number;
}

interface RenderState {
    markers: boolean;
    signal?: AbortSignal;
    context?: unknown;
    onError?: (error: unknown, info: RenderErrorInfo) => void;
}

const renderContext = new AsyncLocalStorage<Map<unknown, unknown>[]>();
_setContextScopeResolver(() => renderContext.getStore());

export interface ServerRenderScope {
    /** Abort signal that cancels all renders created through this scope. */
    readonly signal: AbortSignal;
    /** Renders a value to a full string, sharing this scope's context isolation. */
    render(value: unknown, options?: { markers?: boolean }): Promise<string>;
    /** Streams a value as incremental chunks, sharing this scope's context isolation. */
    renderToChunks(value: unknown, options?: { markers?: boolean }): AsyncIterable<RenderChunk>;
    /** Aborts every render running inside this scope. */
    abort(reason?: unknown): void;
}

/**
 * Creates an explicit server render scope: a per-render isolation unit that
 * keeps component context, markers and abort state private. Concurrent renders
 * created from the same scope never share `provide`/`inject` state.
 */
export function createServerRenderScope(options: Omit<ServerRenderOptions, "signal"> = {}): ServerRenderScope {
    const controller = new AbortController();
    const state: RenderState = {
        markers: options.markers === "hydration",
        context: options.context,
        onError: options.onError,
    };
    const run = <T>(fn: () => Promise<T> | T): Promise<T> => Promise.resolve(renderContext.run([], fn));
    return {
        signal: controller.signal,
        async render(value, opts): Promise<string> {
            const scoped: RenderState = { ...state, markers: opts?.markers ?? state.markers, signal: controller.signal };
            let out = "";
            await run(() => {
                return (async () => {
                    for await (const chunk of renderValueChunks(value, scoped)) {
                        out += chunk.value;
                    }
                })();
            });
            return out;
        },
        renderToChunks(value, opts): AsyncIterable<RenderChunk> {
            const scoped: RenderState = { ...state, markers: opts?.markers ?? state.markers, signal: controller.signal };
            return streamChunks(value, scoped);
        },
        abort(reason?: unknown): void {
            controller.abort(reason);
        },
    };
}

/**
 * Streams chunks produced inside an AsyncLocalStorage scope, preserving
 * per-render context isolation while yielding incrementally.
 */
function streamChunks(value: unknown, state: RenderState): AsyncIterable<RenderChunk> {
    return {
        async *[Symbol.asyncIterator]() {
            const queue: RenderChunk[] = [];
            const waiters: Array<() => void> = [];
            let producerDone = false;
            let producerError: unknown;
            const wake = () => {
                const waiter = waiters.shift();
                waiter?.();
            };

            const task = renderContext.run([], async () => {
                try {
                    for await (const chunk of renderValueChunks(value, state)) {
                        queue.push(chunk);
                        wake();
                    }
                } catch (error) {
                    producerError = error;
                } finally {
                    producerDone = true;
                    wake();
                }
            });

            while (true) {
                while (queue.length === 0) {
                    if (producerDone) break;
                    await new Promise<void>((resolve) => waiters.push(resolve));
                }
                if (queue.length === 0) break;
                const chunk = queue.shift()!;
                if (chunk) yield chunk;
            }
            if (producerError) {
                yield { type: "error", value: producerError instanceof Error ? producerError.message : String(producerError), index: -1 };
                throw producerError;
            }
            yield { type: "done", value: "", index: -1 };
            await task;
        },
    };
}

export async function renderToString(value: unknown, options: ServerRenderOptions = {}): Promise<string> {
    const state: RenderState = {
        markers: options.markers === "hydration",
        signal: options.signal,
        context: options.context,
        onError: options.onError,
    };
    let out = "";
    await Promise.resolve(
        renderContext.run([], async () => {
            for await (const chunk of renderValueChunks(value, state)) {
                out += chunk.value;
            }
        }),
    );
    return out;
}

export function renderToChunks(
    value: unknown,
    options: ServerRenderOptions = {},
): AsyncIterable<RenderChunk> {
    const state: RenderState = {
        markers: options.markers === "hydration",
        signal: options.signal,
        context: options.context,
        onError: options.onError,
    };
    return streamChunks(value, state);
}

async function* renderValueChunks(value: unknown, state: RenderState): AsyncGenerator<RenderChunk> {
    checkAbort(state);
    if (value instanceof Promise) {
        yield* renderValueChunks(await value, state);
        return;
    }
    if (value === null || value === undefined || value === false || value === true) return;
    if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
        yield { type: "markup", value: escapeText(String(value)), index: -1 };
        return;
    }
    if (Array.isArray(value)) {
        const resolved = await Promise.all(value.map((item) => resolveBindingValue(item)));
        checkAbort(state);
        for (const item of resolved) {
            if (state.markers) yield { type: "markup", value: "<!--elur-ai-->", index: -1 };
            yield* renderValueChunks(item, state);
            if (state.markers) yield { type: "markup", value: "<!--elur-aiend-->", index: -1 };
        }
        return;
    }
    // A.14: slot declarado — se renderiza bajo el owner del declarante,
    // igual que en el cliente (node-binding).
    if (isElurSlot(value)) {
        yield* renderValueChunks(runWithOwner(value.owner, () => value.render()), state);
        return;
    }
    if ((typeof value === "object" || typeof value === "function") && value !== null) {
        const protocol = (value as Record<PropertyKey, unknown>)[ELUR_RENDER_PROTOCOL] as
            | { renderServer?: (context: ServerRenderProtocolContext) => string | Promise<string> }
            | undefined;
        if (protocol?.renderServer) {
            const output = await protocol.renderServer({
                markers: state.markers,
                signal: state.signal,
                context: state.context,
                render: (nested, options) => renderValue(nested, {
                    ...state,
                    markers: options?.markers ?? state.markers,
                }),
            });
            checkAbort(state);
            yield { type: "markup", value: output, index: -1 };
            return;
        }
    }
    if (isElurComponent(value)) {
        yield* renderComponentChunks(value, state);
        return;
    }
    if (isKeyed(value)) {
        if (!state.markers) {
            const rendered = await Promise.all(
                value.items.map((item, index) => renderValue(value.renderFn(item, index), state)),
            );
            yield { type: "markup", value: rendered.join(""), index: -1 };
            return;
        }
        const seen = new Set<string>();
        for (let index = 0; index < value.items.length; index++) {
            const item = value.items[index];
            const key = normalizeRepeatKey(value.keyFn(item, index), index);
            const serialized = serializeRepeatKey(key);
            if (seen.has(serialized)) {
                console.warn(
                    `[elur] repeat(): duplicate key "${key}" during server render. ` +
                    "Keys must be unique; entries after the first will leak during hydration.",
                );
            }
            seen.add(serialized);
            yield { type: "markup", value: `<!--elur-ki:${serialized}-->`, index: -1 };
            yield* renderValueChunks(value.renderFn(item, index), state);
            yield { type: "markup", value: "<!--elur-ke-->", index: -1 };
        }
        return;
    }
    if (isTemplate(value)) {
        const descriptor = value[ELUR_TEMPLATE_DESCRIPTOR];
        if (!descriptor) throw new TypeError("[elur] Template does not support server rendering");
        yield* renderDescriptorChunks(descriptor, state);
        return;
    }
    yield { type: "markup", value: escapeText(String(value)), index: -1 };
}

async function* renderComponentChunks(component: ElurComponent, state: RenderState): AsyncGenerator<RenderChunk> {
    _pushComponentContext();
    const info: RenderErrorInfo = {
        index: -1,
        context: "component",
        cause: undefined,
        component: component._debugName,
    };
    try {
        try {
            component.onInit?.();
            component.onServerRender?.();
        } catch (error) {
            if (component.onError) component.onError(error);
            else throw error;
        }
        try {
            yield* renderValueChunks(component.render(), state);
        } catch (error) {
            if (component.onError) {
                component.onError(error);
                return;
            }
            throw error;
        }
    } catch (error) {
        state.onError?.(error, { ...info, cause: error });
        throw error;
    } finally {
        _popComponentContext();
    }
}

// C.12 fase 2: emit ops para el renderer SSR especializado (descriptor.ssr).
// Replican exactamente la semántica del intérprete genérico — los strings
// llegan pre-cortados desde el codegen (bindingCut/skipLeading en build).
function makeSsrEmit(state: RenderState, compiledHydrate: boolean): SsrEmit {
    return {
        m: (value) => ({ type: "markup", value, index: -1 }),
        node: async function* (index, value) {
            if (state.markers) yield { type: "boundary-start", value: `<!--elur-${index}-->`, index };
            try {
                const resolved = await resolveBindingValue(value);
                checkAbort(state);
                yield* renderValueChunks(resolved, state);
            } catch (error) {
                state.onError?.(error, { index, context: "node", cause: error });
                throw error;
            }
            if (state.markers) yield { type: "boundary-end", value: `<!--elur-end-${index}-->`, index };
        },
        attr: async (prefix, index, attrName, url, _executable, value) => {
            const chunks: RenderChunk[] = [{ type: "markup", value: prefix, index }];
            const resolved = await resolveBindingValue(value);
            checkAbort(state);
            if (attrName === "props") {
                // Serializa cada entrada no-función del objeto como atributo —
                // con la misma sanitización que el path normal (URL attrs,
                // srcdoc y nombres inválidos bloqueados).
                if (resolved != null && typeof resolved === "object") {
                    for (const [k, v] of Object.entries(resolved as Record<string, unknown>)) {
                        // aria-*/data-* serializan `false` como "false" (paridad
                        // con el path DOM — aria-expanded="false" es semántico).
                        const valueAttr = k.startsWith("aria-") || k.startsWith("data-");
                        if (v == null || (v === false && !valueAttr) || typeof v === "function") continue;
                        const name = k === "className" ? "class" : k;
                        if (name === "srcdoc" || /[\s"'/>=]/.test(name)) continue;
                        const s = name === "style" && typeof v === "object"
                            ? Object.entries(v as Record<string, unknown>)
                                .map(([sk, sv]) => `${sk.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${sv}`)
                                .join(";")
                            : v === true ? "" : String(v);
                        chunks.push({ type: "markup", value: ` ${name}="${escapeAttribute(isUrlAttrName(name) ? sanitizeUrl(s) : s)}"`, index });
                    }
                }
            } else if (attrName !== "ref" && resolved !== null && resolved !== undefined && resolved !== false) {
                const serialized = url ? sanitizeUrl(String(resolved)) : String(resolved);
                const separator = /\s$/.test(prefix) ? "" : " ";
                chunks.push({ type: "markup", value: `${separator}${attrName}="${escapeAttribute(serialized)}"`, index });
            }
            if (state.markers && !compiledHydrate) {
                chunks.push({ type: "markup", value: ` data-elur-a-${index}="${escapeAttribute(attrName)}"`, index });
            }
            return chunks;
        },
        event: (index, prefix, eventName) => {
            if (state.markers && !compiledHydrate) {
                const separator = /\s$/.test(prefix) ? "" : " ";
                return { type: "markup", value: `${prefix}${separator}data-elur-e-${index}="${escapeAttribute(eventName)}"`, index };
            }
            return { type: "markup", value: prefix.replace(/\s+$/, ""), index };
        },
    };
}

async function* renderDescriptorChunks(descriptor: TemplateDescriptor, state: RenderState): AsyncGenerator<RenderChunk> {
    // C.13: templates con hidratación compilada no necesitan `data-elur-*`
    // en el HTML — el cliente localiza los elementos por access paths.
    // Los `<!--elur-N-->` siguen emitiéndose (boundaries dinámicas).
    const compiledHydrate = descriptor.hydrate !== undefined;
    // C.12 fase 2: el artefacto compilado trae su propio renderer SSR —
    // mismo HTML, secuencia especializada en vez del loop intérprete.
    if (descriptor.ssr) {
        yield* descriptor.ssr(makeSsrEmit(state, compiledHydrate), descriptor.values);
        return;
    }
    const skipLeading = new Uint8Array(descriptor.strings.length);

    for (let index = 0; index < descriptor.strings.length; index++) {
        if (state.signal?.aborted) throw state.signal.reason ?? new DOMException("Render aborted", "AbortError");
        let staticPart = descriptor.strings[index];
        if (skipLeading[index] === 1 && (staticPart[0] === '"' || staticPart[0] === "'")) {
            staticPart = staticPart.slice(1);
        }
        if (index >= descriptor.contexts.length) {
            yield { type: "markup", value: staticPart, index };
            continue;
        }

        const context = descriptor.contexts[index];
        const value = descriptor.values[index];
        if (context.type === "node") {
            yield { type: "markup", value: staticPart, index };
            if (state.markers) yield { type: "boundary-start", value: `<!--elur-${index}-->`, index };
            try {
                const resolved = await resolveBindingValue(value);
                checkAbort(state);
                yield* renderValueChunks(resolved, state);
            } catch (error) {
                state.onError?.(error, { index, context: "node", cause: error });
                throw error;
            }
            if (state.markers) yield { type: "boundary-end", value: `<!--elur-end-${index}-->`, index };
            continue;
        }

        const cut = bindingCut(context);
        const prefix = staticPart.slice(0, -cut);
        if (context.hadOpenQuote) skipLeading[index + 1] = 1;
        if (context.type === "event") {
            if (state.markers && !compiledHydrate) {
                const separator = /\s$/.test(prefix) ? "" : " ";
                yield { type: "markup", value: `${prefix}${separator}data-elur-e-${index}="${escapeAttribute(context.eventName)}"`, index };
            } else {
                yield { type: "markup", value: prefix.replace(/\s+$/, ""), index };
            }
            continue;
        }

        yield { type: "markup", value: prefix, index };
        const resolved = await resolveBindingValue(value);
        checkAbort(state);
        if (context.attrName === "props") {
            // Igual que emit.attr: cada entrada no-función → atributo, con
            // sanitización de URL attrs y bloqueo de srcdoc/nombres inválidos.
            if (resolved != null && typeof resolved === "object") {
                for (const [k, v] of Object.entries(resolved as Record<string, unknown>)) {
                    if (v == null || v === false || typeof v === "function") continue;
                    const name = k === "className" ? "class" : k;
                    if (name === "srcdoc" || /[\s"'/>=]/.test(name)) continue;
                    const s = name === "style" && typeof v === "object"
                        ? Object.entries(v as Record<string, unknown>)
                            .map(([sk, sv]) => `${sk.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${sv}`)
                            .join(";")
                        : v === true ? "" : String(v);
                    yield { type: "markup", value: ` ${name}="${escapeAttribute(isUrlAttrName(name) ? sanitizeUrl(s) : s)}"`, index };
                }
            }
            if (state.markers && !compiledHydrate) yield { type: "markup", value: ` data-elur-a-${index}="props"`, index };
            continue;
        }
        if (context.attrName !== "ref" && resolved !== null && resolved !== undefined && resolved !== false) {
            const serialized = context.url ? sanitizeUrl(String(resolved)) : String(resolved);
            const separator = /\s$/.test(prefix) ? "" : " ";
            yield { type: "markup", value: `${separator}${context.attrName}="${escapeAttribute(serialized)}"`, index };
        }
        if (state.markers && !compiledHydrate) yield { type: "markup", value: ` data-elur-a-${index}="${escapeAttribute(context.attrName)}"`, index };
    }
}

async function renderValue(value: unknown, state: RenderState): Promise<string> {
    let out = "";
    for await (const chunk of renderValueChunks(value, state)) {
        out += chunk.value;
    }
    return out;
}

function checkAbort(state: RenderState): void {
    if (state.signal?.aborted) throw state.signal.reason ?? new DOMException("Render aborted", "AbortError");
}

async function resolveBindingValue(value: unknown): Promise<unknown> {
    // C.6 T1: la señal viaja como valor — SSR la resuelve a su lectura actual.
    if (value instanceof Signal) return value.peek();
    // C.7 T2: el pack derivado se resuelve evaluando el getter untracked —
    // SSR no crea suscripciones y no debe contaminar un consumidor activo.
    if (isDerivedBinding(value)) return untrack(value.get);
    const resolved = typeof value === "function" ? (value as () => unknown)() : value;
    return resolved instanceof Promise ? await resolved : resolved;
}

function bindingCut(context: Exclude<TemplateBindingContext, { type: "node" }>): number {
    if (context.type === "event") {
        const full = context.modifiers.length
            ? `${context.eventName}.${context.modifiers.join(".")}`
            : context.eventName;
        return `@${full}=`.length + (context.hadOpenQuote ? 1 : 0);
    }
    return `${context.attrName}=`.length + (context.hadOpenQuote ? 1 : 0);
}

function escapeText(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
    return escapeText(value).replace(/"/g, "&quot;");
}