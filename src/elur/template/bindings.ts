import { _renderEffect, Signal, _bindSignal } from "../reactivity.js";
import type { ElurRef, TemplateBindingContext } from "./types.js";
import { isDerivedBinding } from "./types.js";
import { activateNodeBinding } from "./node-binding.js";
import { queueDomWrite, cancelDomWrite } from "./dom-write.js";
import { isUrlAttrName, isExecutableAttrName, sanitizeUrl } from "./sanitize.js";

// =============================================================================
// --- show / hide ---
// =============================================================================

/** Toggles element visibility via `display: none` without unmounting. */
export function showWhen(el: HTMLElement, condition: boolean): void {
    if (!condition) {
        if (el.style.display !== "none") el.style.display = "none";
    } else {
        if (el.style.display === "none") el.style.display = "";
    }
}

// =============================================================================
// --- Binding context ---
// =============================================================================

export type BindingContext = TemplateBindingContext;

/**
 * Determines the binding context (node, event, or attribute) for an interpolated
 * value based on the preceding template string.
 */
export function detectContext(prevString: string): BindingContext {
    // Quote-aware scanner: ignores `>` inside quoted attribute values and
    // stray `<` in text content (e.g. `1 < 2`).
    let inTag = false;
    let quote = "";
    let lastOpen = -1;

    for (let i = 0; i < prevString.length; i++) {
        const ch = prevString[i];
        if (!inTag) {
            if (ch === "<") {
                const next = prevString[i + 1];
                if (next && ((next >= "a" && next <= "z") || (next >= "A" && next <= "Z") || next === "!" || next === "/")) {
                    inTag = true;
                    lastOpen = i;
                }
            }
        } else if (quote) {
            if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === ">") {
            inTag = false;
        }
    }

    if (!inTag || lastOpen === -1) {
        return { type: "node" };
    }

    const tagContent = prevString.slice(lastOpen + 1);

    const eqIdx = tagContent.lastIndexOf("=");
    if (eqIdx === -1) {
        return { type: "node" };
    }

    const hadOpenQuote = tagContent.endsWith('"') || tagContent.endsWith("'");

    let startIdx = eqIdx - 1;
    while (startIdx >= 0 && /\S/.test(tagContent[startIdx])) {
        startIdx--;
    }
    startIdx++;

    const fullAttr = tagContent.slice(startIdx, eqIdx);

    if (fullAttr[0] === "@") {
        const parts = fullAttr.slice(1).split(".");
        return {
            type: "event",
            eventName: parts[0],
            modifiers: parts.slice(1),
            hadOpenQuote,
        };
    }

    return {
        type: "attr",
        attrName: fullAttr,
        hadOpenQuote,
        // Precomputed once per template (compile time). Read as a cheap boolean
        // in the render/update hot path.
        url: !fullAttr.startsWith(".") && isUrlAttrName(fullAttr),
        executable: !fullAttr.startsWith(".") && isExecutableAttrName(fullAttr),
    };
}

// =============================================================================
// --- Keyboard modifier map ---
// =============================================================================

const KEY_MAP: Readonly<Record<string, string>> = {
    enter: "Enter",
    escape: "Escape",
    space: " ",
    tab: "Tab",
    delete: "Delete",
    backspace: "Backspace",
    up: "ArrowUp",
    down: "ArrowDown",
    left: "ArrowLeft",
    right: "ArrowRight",
};

// =============================================================================
// --- Global Event Delegation ---
// =============================================================================

const DELEGABLE_EVENTS = new Set([
    "click", "dblclick", "mousedown", "mouseup",
    "keydown", "keyup", "input", "change", "submit"
]);
const _delegatedRegistry = new Set<string>();

/**
 * Checks `.self` and keyboard modifiers BEFORE applying `.prevent`/`.stop`
 * so non-matching keys or child clicks are not blocked. Shared by delegated
 * and direct listeners (mount + hydration).
 */
export function applyEventModifiers(
    e: Event,
    mods: readonly string[],
    currentEl: Node,
): boolean {
    if (mods.includes("self") && e.target !== currentEl) return false;
    if ("key" in e) {
        const ke = e as KeyboardEvent;
        for (const mod of mods) {
            const mapped = KEY_MAP[mod];
            if (mapped !== undefined && ke.key !== mapped) return false;
            if (!mapped && mod.length === 1 && ke.key.toLowerCase() !== mod) return false;
        }
    }
    if (mods.includes("prevent")) e.preventDefault();
    if (mods.includes("stop")) e.stopPropagation();
    return true;
}

function _globalEventHandlerCore(e: Event, propName: string, modsName: string): void {
    let target = e.target as Node | null;

    const originalStop = e.stopPropagation;
    let stopped = false;
    e.stopPropagation = () => {
        stopped = true;
        originalStop.call(e);
    };

    while (target && target !== document) {
        const handler = (target as any)[propName] as EventListener | undefined;
        if (handler) {
            const mods = (target as any)[modsName] as string[] | undefined;
            if (mods && !applyEventModifiers(e, mods, target)) {
                target = target.parentNode;
                continue;
            }
            handler(e);
            if (stopped) break;
        }
        target = target.parentNode;
    }

    e.stopPropagation = originalStop;
}

// NOTE: entries are intentionally permanent — delegated listeners on document
// live for the application lifetime.
const _delegatedHandlers = new Map<string, (e: Event) => void>();

/**
 * Activates a delegated event on an element, using the same global registry
 * as mount-time bindings. Used by both `activateBindings` (mount) and the
 * hydrator to ensure consistent event delegation.
 *
 * @returns A dispose function that removes the handler from the element.
 */
export function _ensureDelegatedEvent(eventName: string): void {
    if (!_delegatedRegistry.has(eventName)) {
        const propName = `__elur_${eventName}`;
        const modsName = `__elur_${eventName}_mods`;
        const boundHandler = (e: Event) => _globalEventHandlerCore(e, propName, modsName);
        _delegatedHandlers.set(eventName, boundHandler);
        document.addEventListener(eventName, boundHandler);
        _delegatedRegistry.add(eventName);
    }
}

export function _setDelegatedEvent(
    el: Element,
    eventName: string,
    modifiers: readonly string[],
    rawHandler: EventListener,
): void {
    _ensureDelegatedEvent(eventName);
    const nodePropName = `__elur_${eventName}`;
    const nodeModsName = `__elur_${eventName}_mods`;
    (el as any)[nodePropName] = rawHandler;
    if (modifiers.length > 0) (el as any)[nodeModsName] = modifiers;
}

export function activateDelegatedEvent(
    el: Element,
    eventName: string,
    modifiers: readonly string[],
    rawHandler: EventListener,
): () => void {
    _setDelegatedEvent(el, eventName, modifiers, rawHandler);
    const nodePropName = `__elur_${eventName}`;
    const nodeModsName = `__elur_${eventName}_mods`;
    return () => {
        (el as any)[nodePropName] = null;
        (el as any)[nodeModsName] = null;
    };
}

/** Returns true if an event name is in the delegable set. */
export function isDelegableEvent(eventName: string): boolean {
    return DELEGABLE_EVENTS.has(eventName);
}

// =============================================================================
// --- props= spread application ---
// =============================================================================

/**
 * Applies an element-props object (`props=` semantics): `on*` functions →
 * direct listeners, `style` object → setProperty, `class`/`className` → class,
 * `value`/`checked`/`selected` → DOM properties, rest → setAttribute with the
 * same sanitization as normal attributes (URL attrs, srcdoc, invalid names).
 * Function `value` re-applies reactively, cleaning previous attrs/listeners.
 * Used by the mount binding and by the hydration path — shared so the two
 * never diverge. Returns the cleanup.
 */
export function applyElementProps(element: Element, value: unknown): () => void {
    const appliedAttrs = new Set<string>();
    const appliedEvents: Array<() => void> = [];
    const appliedStyles = new Set<string>();

    const clearApplied = () => {
        for (const d of appliedEvents) d();
        appliedEvents.length = 0;
        for (const n of appliedAttrs) element.removeAttribute(n);
        appliedAttrs.clear();
        for (const n of appliedStyles) (element as HTMLElement).style.removeProperty(n);
        appliedStyles.clear();
    };

    const applyProps = (obj: unknown) => {
        clearApplied();
        if (obj == null || typeof obj !== "object") return;
        const htmlEl = element as HTMLElement;
        for (const [key, v] of Object.entries(obj as Record<string, unknown>)) {
            // aria-*/data-* son atributos de valor: zag emite
            // `aria-expanded: false` esperando `aria-expanded="false"`.
            const valueAttr = key.startsWith("aria-") || key.startsWith("data-");
            if (v == null || (v === false && !valueAttr)) continue;
            if (key.length > 2 && key.charCodeAt(0) === 111 /* o */ && key.charCodeAt(1) === 110 /* n */ && typeof v === "function") {
                // Listeners DIRECTOS, no delegados: las máquinas (zag) leen
                // `event.currentTarget` — en delegación el currentTarget real
                // es `document` y rompe la semántica que props-getters
                // extranjeros esperan.
                const evName = key.slice(2).toLowerCase();
                const fn = v as EventListener;
                element.addEventListener(evName, fn);
                appliedEvents.push(() => element.removeEventListener(evName, fn));
                continue;
            }
            if (key === "style" && typeof v === "object") {
                for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) {
                    if (sv == null) continue;
                    const prop = sk.includes("-") ? sk : sk.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
                    htmlEl.style.setProperty(prop, String(sv));
                    appliedStyles.add(prop);
                }
                continue;
            }
            const name = key === "className" ? "class" : key;
            if ((name === "value" || name === "checked" || name === "selected") && name in element) {
                (element as any)[name] = v === true ? v : v ?? "";
                continue;
            }
            // Paridad con el path normal de atributos: el valor de un objeto
            // props puede arrastrar datos no-confiables — URL attrs van por
            // sanitizeUrl; srcdoc (case-insensitive), on* no-función y nombres
            // inválidos se bloquean (innerHTML nunca se asigna — setAttribute
            // de un nombre así es inerte).
            if (isExecutableAttrName(name) || /[\s"'/>=]/.test(name)) {
                console.warn(`[elur] props= skipped unsafe attribute name "${name}".`);
                continue;
            }
            // aria-*/data-* → siempre String(v) ("true"/"false" son valores
            // aria); booleanos HTML → `true` = "".
            const s = valueAttr ? String(v) : v === true ? "" : String(v);
            element.setAttribute(name, isUrlAttrName(name) ? sanitizeUrl(s) : s);
            appliedAttrs.add(name);
        }
    };

    if (typeof value === "function") {
        let queued = false;
        let disposed = false;
        let pending: unknown;
        let isFirstRun = true;
        const writeId = {};
        const dispose = _renderEffect(() => {
            pending = (value as () => unknown)();
            const update = () => {
                if (disposed) return;
                queued = false;
                applyProps(pending);
            };
            if (isFirstRun) { isFirstRun = false; update(); }
            else if (!queued) { queued = true; queueDomWrite(writeId, "attr", update); }
        });
        return () => {
            disposed = true;
            cancelDomWrite(writeId);
            dispose();
            clearApplied();
        };
    }
    applyProps(value);
    return clearApplied;
}

// =============================================================================
// --- Binding activation ---
// =============================================================================

/** Activates all bindings on the cloned fragment. Returns dispose/postMount. */
export function activateBindings(
    fragment: DocumentFragment,
    contexts: BindingContext[],
    values: unknown[],
    pathMap: Array<{ nodeIndex: number; name?: string } | null>,
): { disposes: Array<() => void>; postMountHooks: Array<() => void> } {
    // PHASE 1: READ — single-pass TreeWalker O(N)
    const resolvedNodes = new Array<Node | null>(contexts.length);

    let maxNodeIndex = -1;
    for (let i = 0; i < contexts.length; i++) {
        if (pathMap[i] && pathMap[i]!.nodeIndex > maxNodeIndex) {
            maxNodeIndex = pathMap[i]!.nodeIndex;
        }
    }

    const flatNodes = new Array<Node>(maxNodeIndex + 1);
    flatNodes[0] = fragment;
    if (maxNodeIndex > 0) {
        const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
        let fi = 1;
        let currentNode: Node | null;
        while (fi <= maxNodeIndex && (currentNode = walker.nextNode())) {
            flatNodes[fi++] = currentNode;
        }
    }

    for (let i = 0; i < contexts.length; i++) {
        const info = pathMap[i];
        resolvedNodes[i] = info ? flatNodes[info.nodeIndex] : null;
    }

    // PHASE 2: MUTATE (delegated to _activateBindingsWithNodes)
    return _activateBindingsWithNodes(fragment, contexts, values, pathMap, resolvedNodes);
}

/**
 * Activates bindings using pre-resolved nodes — skips the TreeWalker phase.
 * Used by the compiler's __elurCompiledTemplate to eliminate the second TreeWalker.
 */
export function _activateBindingsWithNodes(
    _fragment: DocumentFragment,
    contexts: BindingContext[],
    values: unknown[],
    pathMap: Array<{ nodeIndex: number; name?: string } | null>,
    resolvedNodes: Array<Node | null>,
): { disposes: Array<() => void>; postMountHooks: Array<() => void> } {
    const disposes: Array<() => void> = [];
    const postMountHooks: Array<() => void> = [];

    for (let i = 0; i < contexts.length; i++) {
        const ctx = contexts[i];
        let value = values[i];
        // C.7 T2: desenvolver el pack derivado a getter — cubre todos los
        // paths aguas abajo (attr, show/hide, prop, etc.) con tracking
        // dinámico — semántica idéntica al getter genérico.
        if (isDerivedBinding(value)) value = value.get;
        const info = pathMap[i];
        if (!info) continue;

        const el = resolvedNodes[i]!;

        // --- Events ---
        if (ctx.type === "event") {
            const eventName = info.name!;
            const rawHandler = value as EventListener;
            const mods = ctx.modifiers;

            const canDelegate =
                isDelegableEvent(eventName) &&
                !mods.includes("capture") &&
                !mods.includes("once") &&
                !mods.includes("passive");

            if (canDelegate) {
                disposes.push(activateDelegatedEvent(el as Element, eventName, mods, rawHandler));
            } else {
                const hasOnce = mods.includes("once");
                const hasFilterMod = mods.some(
                    (m) => m !== "once" && m !== "capture" && m !== "passive" && m !== "prevent" && m !== "stop",
                );
                const listenerOpts: AddEventListenerOptions = {
                    once: hasOnce && !hasFilterMod,
                    capture: mods.includes("capture"),
                    passive: mods.includes("passive")
                };
                const handler = (e: Event) => {
                    if (mods.length > 0 && !applyEventModifiers(e, mods, el)) return;
                    if (hasOnce && hasFilterMod) {
                        el.removeEventListener(eventName, handler, listenerOpts);
                    }
                    rawHandler(e);
                };
                el.addEventListener(eventName, handler, listenerOpts);
                disposes.push(() => el.removeEventListener(eventName, handler, listenerOpts));
            }
            continue;
        }

        // --- Attributes ---
        if (ctx.type === "attr") {
            const attrName = info.name!;
            const element = el as Element;

            if (attrName === "ref") {
                (value as ElurRef<Element>).el = element;
                disposes.push(() => { (value as ElurRef<Element>).el = null; });
                continue;
            }

            // `.prop=` — direct DOM property binding (e.g. `.indeterminate`, Web Components).
            if (attrName.startsWith(".")) {
                const propName = attrName.slice(1);
                if (value instanceof Signal) {
                    disposes.push(_bindSignal(value, (v) => { (element as any)[propName] = v; }));
                } else if (typeof value === "function") {
                    let queued = false;
                    let disposed = false;
                    let pendingValue: unknown;
                    let isFirstRun = true;
                    const writeId = {};
                    const dispose = _renderEffect(() => {
                        pendingValue = (value as () => unknown)();
                        const update = () => {
                            if (disposed) return;
                            queued = false;
                            (element as any)[propName] = pendingValue;
                        };
                        if (isFirstRun) { isFirstRun = false; update(); }
                        else if (!queued) { queued = true; queueDomWrite(writeId, "prop", update); }
                    });
                    disposes.push(() => { disposed = true; cancelDomWrite(writeId); dispose(); });
                } else {
                    (element as any)[propName] = value;
                }
                continue;
            }

            // `props=` — objeto de propiedades de elemento (partes de máquinas
            // de estado, spreads): ver `applyElementProps`. Con valor función
            // se re-aplica en un effect limpiando lo anterior.
            if (attrName === "props") {
                disposes.push(applyElementProps(element, value));
                continue;
            }

            if (attrName === "show" || attrName === "hide") {
                const htmlEl = element as HTMLElement;
                let originalDisplay: string | null = null;

                if (typeof value === "function") {
                    let queued = false;
                    let disposed = false;
                    let pendingVisible = false;
                    let isFirstRun = true;
                    const writeId = {};

                    const dispose = _renderEffect(() => {
                        pendingVisible = Boolean((value as () => unknown)());
                        const update = () => {
                            if (disposed) return;
                            queued = false;
                            const shouldShow = attrName === "show" ? pendingVisible : !pendingVisible;
                            if (originalDisplay === null) {
                                originalDisplay = htmlEl.style.display || "";
                            }
                            htmlEl.style.display = shouldShow ? originalDisplay : "none";
                        };

                        if (isFirstRun) {
                            isFirstRun = false;
                            update();
                        } else if (!queued) {
                            queued = true;
                            queueDomWrite(writeId, "style", update);
                        }
                    });
                    disposes.push(() => { disposed = true; cancelDomWrite(writeId); dispose(); });
                } else {
                    const shouldShow = attrName === "show" ? Boolean(value) : !Boolean(value);
                    if (!shouldShow) htmlEl.style.display = "none";
                }
                continue;
            }

            // on*/srcdoc bindings are non-idiomatic in Elur (events use @click) and
            // turn an untrusted value into executable code. Warn the developer but
            // do not block — the attribute name is developer-authored.
            if (ctx.executable ?? isExecutableAttrName(attrName)) {
                console.warn(
                    `[elur] Dynamic binding on executable attribute "${attrName}". Use @event for handlers; avoid binding untrusted values here.`,
                );
            }

            // Precomputed at compile time. Only URL attributes pay the sanitizer;
            // class/style/aria-*/data-*/custom attributes skip it entirely.
            const isUrl = ctx.url ?? isUrlAttrName(attrName);

            const isDomProp = (attrName === "value" || attrName === "checked" || attrName === "selected") && attrName in element;

            // C.6 T1: la señal viaja como valor — edge directa, sin getter.
            if (value instanceof Signal) {
                disposes.push(_bindSignal(value, (v) => {
                    if (isDomProp) {
                        (element as any)[attrName] = v ?? "";
                    } else if (v == null || v === false) {
                        element.removeAttribute(attrName);
                    } else {
                        const s = String(v);
                        element.setAttribute(attrName, isUrl ? sanitizeUrl(s) : s);
                    }
                }));
                continue;
            }

            if (typeof value === "function") {
                let queued = false;
                let disposed = false;
                let pendingValue: unknown;
                let isFirstRun = true;
                const writeId = {};

                const dispose = _renderEffect(() => {
                    pendingValue = (value as () => unknown)();
                    const update = () => {
                        if (disposed) return;
                        queued = false;
                        const v = pendingValue;
                        if (isDomProp) {
                            (element as any)[attrName] = v ?? "";
                        } else if (v == null || v === false) {
                            element.removeAttribute(attrName);
                        } else {
                            const s = String(v);
                            element.setAttribute(attrName, isUrl ? sanitizeUrl(s) : s);
                        }
                    };

                    if (isFirstRun) {
                        isFirstRun = false;
                        update();
                    } else if (!queued) {
                        queued = true;
                        queueDomWrite(writeId, "attr", update);
                    }
                });
                disposes.push(() => { disposed = true; cancelDomWrite(writeId); dispose(); });
            } else {
                if (isDomProp) {
                    (element as any)[attrName] = value ?? "";
                } else if (value != null && value !== false) {
                    const s = String(value);
                    element.setAttribute(attrName, isUrl ? sanitizeUrl(s) : s);
                }
            }
            continue;
        }

        // --- Nodes — delegate to node-binding.ts ---
        const originalAnchor = el as Comment;
        if (!originalAnchor) continue;

        const anchor = document.createTextNode("");
        originalAnchor.parentNode!.replaceChild(anchor, originalAnchor);

        activateNodeBinding(anchor, value, disposes, postMountHooks);
    }

    return { disposes, postMountHooks };
}
