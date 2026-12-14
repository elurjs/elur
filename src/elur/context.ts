// --- Public types ---

/** Typed key for provide/inject. Generic `T` enforces type safety between provider and consumer. */
export type InjectionKey<T> = symbol & { readonly __elurType?: T };

/** Creates a unique typed InjectionKey. */
export function createInjectionKey<T>(description?: string): InjectionKey<T> {
    return Symbol(description) as InjectionKey<T>;
}

// --- Internal stack ---

/** Stack of provide maps, one per active component in the render tree. */
const _stack: Map<unknown, unknown>[] = [];
// Resolver primario (set) + secundarios (push): el primario se consulta
// primero — p.ej. SSR por AsyncLocalStorage — y los secundarios sólo si
// aquél devuelve undefined (p.ej. contexto por instancia). Así el
// resultado no depende del orden de importación de los módulos.
let _primaryResolver: (() => Map<unknown, unknown>[] | undefined) | undefined;
const _scopeResolvers: (() => Map<unknown, unknown>[] | undefined)[] = [];

function currentStack(): Map<unknown, unknown>[] {
    const primary = _primaryResolver?.();
    if (primary !== undefined) return primary;
    for (const r of _scopeResolvers) {
        const frames = r();
        if (frames !== undefined) return frames;
    }
    return _stack;
}

export function _setContextScopeResolver(
    resolver: (() => Map<unknown, unknown>[] | undefined) | undefined,
): void {
    _primaryResolver = resolver;
}

/** @internal — true when a primary scope resolver (e.g. SSR ALS) is active. */
export function _hasPrimaryContextResolver(): boolean {
    return _primaryResolver?.() !== undefined;
}

/** @internal — pushes a specific Map frame onto the active stack (used by SSR ComponentInstance). */
export function _pushContextFrame(frame: Map<unknown, unknown>): void {
    currentStack().push(frame);
}

/**
 * @internal — añade un resolver secundario consultado sólo si el primario
 * devuelve undefined. Devuelve una función para quitarlo.
 */
export function _pushContextScopeResolver(
    resolver: () => Map<unknown, unknown>[] | undefined,
): () => void {
    _scopeResolvers.push(resolver);
    return () => {
        const i = _scopeResolvers.indexOf(resolver);
        if (i >= 0) _scopeResolvers.splice(i, 1);
    };
}

/** @internal — returns a copy of the stack for capturing in effect closures. */
export function _captureContextSnapshot(): Map<unknown, unknown>[] {
    return [...currentStack()];
}

export function _withContextSnapshot<T>(
    snapshot: Map<unknown, unknown>[],
    fn: () => T,
): T {
    const stack = currentStack();
    const saved = stack.splice(0);
    snapshot.forEach((entry) => stack.push(entry));
    try {
        return fn();
    } finally {
        stack.splice(0);
        saved.forEach((entry) => stack.push(entry));
    }
}

/** @internal — pushes an empty context for a new component (static render). */
export function _pushComponentContext(): void {
    currentStack().push(new Map());
}

/** @internal — pops the current component context (static render). */
export function _popComponentContext(): void {
    currentStack().pop();
}

/**
 * @internal — executes `fn` with `parentSnapshot` as ancestors and a fresh
 * empty context on top, then restores the previous stack.
 */
export function _withComponentContext<T>(
    parentSnapshot: Map<unknown, unknown>[],
    fn: () => T
): T {
    const stack = currentStack();
    const saved = stack.splice(0);
    parentSnapshot.forEach(m => stack.push(m));
    stack.push(new Map());
    try {
        return fn();
    } finally {
        stack.splice(0);
        saved.forEach(m => stack.push(m));
    }
}

// --- Public API ---

/**
 * Registers a value so descendant components can retrieve it via `inject()`.
 * Must be called inside `onInit()` of a ElurComponent.
 */
export function provide<T>(
    key: InjectionKey<T> | string | symbol,
    value: T
): void {
    const stack = currentStack();
    const top = stack[stack.length - 1];
    if (!top) {
        throw new Error(
            "[elur] provide() must be called inside onInit() of a ElurComponent."
        );
    }
    top.set(key, value);
}

/**
 * Retrieves a value provided by an ancestor component.
 * Searches child-to-parent; returns `undefined` if the key was not provided.
 */
export function inject<T>(
    key: InjectionKey<T> | string | symbol,
    defaultValue?: T
): T | undefined {
    const stack = currentStack();
    for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].has(key)) {
            return stack[i].get(key) as T;
        }
    }
    return defaultValue;
}
