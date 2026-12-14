import { ELUR_TEMPLATE_DESCRIPTOR, type ElurTemplate, type ElurMountHandle, type TemplateDescriptor } from "./types.js";
import { detectContext, activateBindings } from "./bindings.js";
import { _postMountScope } from "./mount-helpers.js";
import type { BindingContext } from "./bindings.js";

// =============================================================================
// --- Static HTML construction with markers ---
// =============================================================================

/**
 * Builds the static HTML string, replacing each interpolated value with
 * a comment marker (node), data-elur-e-N (event), or data-elur-a-N (attribute).
 */
export function buildHTML(
    strings: readonly string[],
    contexts: BindingContext[]
): string {
    const skipLeading = new Uint8Array(strings.length);
    let result = "";

    for (let i = 0; i < strings.length; i++) {
        let s = strings[i];

        if (skipLeading[i] === 1 && (s[0] === '"' || s[0] === "'")) {
            s = s.slice(1);
        }

        if (i < contexts.length) {
            const ctx = contexts[i];

            if (ctx.type === "node") {
                result += s + `<!--elur-${i}-->`;
            } else if (ctx.type === "event") {
                const full = ctx.modifiers.length
                    ? `${ctx.eventName}.${ctx.modifiers.join(".")}`
                    : ctx.eventName;
                const cut = `@${full}=`.length + (ctx.hadOpenQuote ? 1 : 0);
                result += s.slice(0, -cut) + ` data-elur-e-${i}="${ctx.eventName}"`;
                if (ctx.hadOpenQuote) skipLeading[i + 1] = 1;
            } else {
                const cut =
                    `${ctx.attrName}=`.length + (ctx.hadOpenQuote ? 1 : 0);
                result += s.slice(0, -cut) + ` data-elur-a-${i}="${ctx.attrName}"`;
                if (ctx.hadOpenQuote) skipLeading[i + 1] = 1;
            }
        } else {
            result += s;
        }
    }

    return result;
}

// =============================================================================
// --- Template cache ---
// =============================================================================

interface DescriptorCache {
    contexts: BindingContext[];
}

interface TemplateCache {
    tpl: HTMLTemplateElement;
    pathMap: Array<{ nodeIndex: number; name?: string } | null>;
    singleElementRoot: boolean;
}

const _descriptorCache = new WeakMap<TemplateStringsArray, DescriptorCache>();
const _templateCache = new WeakMap<TemplateStringsArray, TemplateCache>();
const _svgTemplateCache = new WeakMap<TemplateStringsArray, TemplateCache>();

// =============================================================================
// --- html`` & svg`` tag functions ---
// =============================================================================

function createTemplate(
    strings: TemplateStringsArray,
    values: unknown[],
    isSvg: boolean,
): ElurTemplate {
    // NOTE: Partial attribute interpolation (`class="btn ${size}"`) is handled
    // at compile time by @elurjs/vite-plugin-elur. Without the plugin,
    // only full bindings (`class=${value}`) are supported.
    let descriptorCache = _descriptorCache.get(strings);
    if (!descriptorCache) {
        const contexts: BindingContext[] = [];
        let accumulated = "";
        for (let i = 0; i < strings.length - 1; i++) {
            accumulated += strings[i];
            contexts.push(detectContext(accumulated));
            accumulated += "__elur__";
        }
        descriptorCache = { contexts };
        _descriptorCache.set(strings, descriptorCache);
    }

    const contexts = descriptorCache.contexts;
    const descriptor: TemplateDescriptor = { version: 1, strings, values, contexts };
    const cacheMap = isSvg ? _svgTemplateCache : _templateCache;

    function getTemplateCache(): TemplateCache {
        let cached = cacheMap.get(strings);
        if (cached) return cached;
        if (typeof document === "undefined") {
            throw new Error("[elur] DOM rendering requires a document. Use @elurjs/core/server on the server.");
        }

        const tpl = document.createElement("template");
        const built = buildHTML(strings, contexts);
        if (isSvg) {
            tpl.innerHTML = `<svg>${built}</svg>`;
            const wrapper = tpl.content.firstChild as Element | null;
            if (wrapper) {
                while (wrapper.firstChild) {
                    tpl.content.appendChild(wrapper.firstChild);
                }
                tpl.content.removeChild(wrapper);
            }
        } else {
            tpl.innerHTML = built;
        }
        const pathMap = new Array<{ nodeIndex: number; name?: string } | null>(contexts.length).fill(null);
        const root = tpl.content;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
        let nodeIndex = 0;
        let wNode: Node | null;

        while ((wNode = walker.nextNode())) {
            nodeIndex++;
            if (wNode.nodeType === 8) {
                const val = wNode.nodeValue;
                if (val && val.startsWith("elur-")) {
                    const idx = parseInt(val.slice(5), 10);
                    if (!isNaN(idx)) pathMap[idx] = { nodeIndex };
                }
            } else if (wNode.nodeType === 1) {
                const el = wNode as Element;
                const attrs = Array.from(el.attributes);
                for (let i = 0; i < attrs.length; i++) {
                    const attr = attrs[i];
                    const name = attr.name;
                    if (name.startsWith("data-elur-e-")) {
                        const idx = parseInt(name.slice(12), 10);
                        if (!isNaN(idx)) pathMap[idx] = { nodeIndex, name: attr.value };
                        el.removeAttribute(name);
                        continue;
                    }
                    if (name.startsWith("data-elur-a-")) {
                        const idx = parseInt(name.slice(12), 10);
                        if (!isNaN(idx)) pathMap[idx] = { nodeIndex, name: attr.value };
                        el.removeAttribute(name);
                    }
                }
            }
        }

        // Single static Element root: all dynamic bindings are descendants, so
        // we can skip the 2 wrapper marker nodes (lets repeat() hit its 1-node fast path).
        const singleElementRoot =
            root.childNodes.length === 1 && root.firstChild!.nodeType === 1;

        cached = { tpl, pathMap, singleElementRoot };
        cacheMap.set(strings, cached);
        return cached;
    }

    function _render(parent: Node, before: Node | null): () => void {
        // _postMountScope: los onMount de componentes montados dentro del
        // fragment se disparan al commit del render más externo — nunca
        // con el subárbol todavía detached.
        return _postMountScope(() => {
            const { tpl, pathMap, singleElementRoot } = getTemplateCache();
            const fragment = tpl.content.cloneNode(true) as DocumentFragment;

            const { disposes, postMountHooks } = activateBindings(
                fragment, contexts, values, pathMap
            );

            if (singleElementRoot) {
                const rootEl = fragment.firstChild!;
                parent.insertBefore(rootEl, before);
                postMountHooks.forEach((cb) => cb());

                return () => {
                    for (let i = disposes.length - 1; i >= 0; i--) {
                        disposes[i]();
                    }
                    rootEl.parentNode?.removeChild(rootEl);
                };
            }

            const startMarker = document.createTextNode("");
            const endMarker = document.createTextNode("");

            parent.insertBefore(startMarker, before);
            parent.insertBefore(fragment, before);
            parent.insertBefore(endMarker, before);

            postMountHooks.forEach((cb) => cb());

            return () => {
                for (let i = disposes.length - 1; i >= 0; i--) {
                    disposes[i]();
                }
                let node = startMarker.nextSibling;
                while (node && node !== endMarker) {
                    const next = node.nextSibling;
                    node.parentNode?.removeChild(node);
                    node = next;
                }
                startMarker.parentNode?.removeChild(startMarker);
                endMarker.parentNode?.removeChild(endMarker);
            };
        });
    }

    const elurTemplate: ElurTemplate = {
        __isElurTemplate: true,
        [ELUR_TEMPLATE_DESCRIPTOR]: descriptor,

        _render,

        mount(container: Element | string): ElurMountHandle {
            const el =
                typeof container === "string"
                    ? (document.querySelector(container) as Element)
                    : container;

            if (!el) {
                throw new Error(`[elur] mount: contenedor no encontrado: ${container}`);
            }

            const cleanup = _render(el, null);

            let done = false;
            return {
                unmount() {
                    if (done) return;
                    done = true;
                    cleanup();
                },
            };
        },
    };

    return elurTemplate;
}

export function html(
    strings: TemplateStringsArray,
    ...values: unknown[]
): ElurTemplate {
    return createTemplate(strings, values, false);
}

/**
 * Tagged template for SVG child fragments (e.g. `<circle>`, `<path>`, `<g>`)
 * rendered inside an `<svg>` element so nodes are created in the SVG namespace.
 */
export function svg(
    strings: TemplateStringsArray,
    ...values: unknown[]
): ElurTemplate {
    return createTemplate(strings, values, true);
}
