import { describe, expect, it } from "vitest";
import {
    _captureContextSnapshot,
    _popComponentContext,
    _pushComponentContext,
    _pushContextScopeResolver,
    _withComponentContext,
    _withContextSnapshot,
    createInjectionKey,
    inject,
    provide,
} from "../elur/context";

describe("context internals", () => {
    it("pushes and removes a scope resolver", () => {
        const key = createInjectionKey<string>("scope");
        const map = new Map<unknown, unknown>([[key, "scoped"]]);
        const remove = _pushContextScopeResolver(() => [map]);
        expect(inject(key)).toBe("scoped");
        remove();
        expect(inject(key)).toBeUndefined();
    });

    it("removes a scope resolver only once", () => {
        const key = createInjectionKey<string>("scope-2");
        const map = new Map<unknown, unknown>([[key, "scoped"]]);
        const remove = _pushContextScopeResolver(() => [map]);
        remove();
        remove();
        expect(inject(key)).toBeUndefined();
    });

    it("captures a snapshot and restores it", () => {
        const key = createInjectionKey<string>("snapshot");
        _pushComponentContext();
        provide(key, "captured");
        const snapshot = _captureContextSnapshot();
        _popComponentContext();

        expect(_withContextSnapshot(snapshot, () => inject(key))).toBe("captured");
        expect(inject(key)).toBeUndefined();
    });

    it("restores the outer stack when a snapshot callback throws", () => {
        const key = createInjectionKey<string>("outer");
        _pushComponentContext();
        provide(key, "outer-value");
        const snapshot = _captureContextSnapshot();
        try {
            expect(() => _withContextSnapshot(snapshot, () => {
                throw new Error("snapshot boom");
            })).toThrow("snapshot boom");
            expect(inject(key)).toBe("outer-value");
        } finally {
            _popComponentContext();
        }
    });

    it("runs with a fresh child frame and restores the parent", () => {
        const key = createInjectionKey<string>("parent");
        _pushComponentContext();
        provide(key, "parent-value");
        const parent = _captureContextSnapshot();

        const seen = _withComponentContext(parent, () => {
            expect(inject(key)).toBe("parent-value");
            provide(key, "child-value");
            return inject(key);
        });
        expect(seen).toBe("child-value");
        expect(inject(key)).toBe("parent-value");
        _popComponentContext();
    });

    it("restores the parent stack when a component-context callback throws", () => {
        const key = createInjectionKey<string>("parent-throw");
        _pushComponentContext();
        provide(key, "parent-value");
        const parent = _captureContextSnapshot();
        try {
            expect(() => _withComponentContext(parent, () => {
                throw new Error("component boom");
            })).toThrow("component boom");
            expect(inject(key)).toBe("parent-value");
        } finally {
            _popComponentContext();
        }
    });
});
