import { afterEach, describe, expect, it, vi } from "vitest";
import { computed } from "../elur/reactivity";
import { createStore } from "../elur/store";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("store coverage", () => {
    it("rejects prototype-pollution keys and reserved names", () => {
        expect(() => createStore({ ["__proto__"]: 1 } as Record<string, number>)).toThrow(/not allowed/);
        expect(() => createStore({ constructor: 1 } as unknown as Record<string, number>)).toThrow(/not allowed/);
        expect(() => createStore({ prototype: 1 } as unknown as Record<string, number>)).toThrow(/not allowed/);
        expect(() => createStore({ $id: 1 })).toThrow(/reserved/);
        expect(() => createStore({ $state: 1 })).toThrow(/reserved/);
    });

    it("readonly getters throw on mutation and disposal", () => {
        const store = createStore(
            { count: 1 },
            { getters: (s) => ({ double: computed(() => s.count.value * 2) }) },
        );
        const getter = store.double;
        expect(getter.value).toBe(2);
        expect(() => { (getter as any).value = 3; }).toThrow(/read-only/);
        expect(() => getter.update(() => 3)).toThrow(/read-only/);
        expect(() => getter.dispose()).toThrow(/read-only|Cannot dispose/);
    });

    it("ignores reserved action/getter names and collisions", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const store = createStore(
            { count: 0 },
            {
                actions: (s) => ({
                    $reset: () => s.count.value++,
                    count: () => s.count.value++,
                    add: () => s.count.value++,
                }),
                getters: (s) => ({
                    $state: computed(() => 1),
                    count: computed(() => s.count.value),
                    total: computed(() => s.count.value + 1),
                }),
            },
        );

        expect(store.count.value).toBe(0);
        expect(store.add).toBeTypeOf("function");
        expect(store.total.value).toBe(1);
        expect(warn).toHaveBeenCalled();
    });

    it("throws when a getter is not a Signal", () => {
        expect(() => createStore(
            { count: 1 },
            { getters: () => ({ bad: 1 as any }) },
        )).toThrow(/must return a Signal/);
    });

    it("swallows plugin initialization errors and runs cleanups on dispose", () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const cleanup = vi.fn();
        const store = createStore(
            { count: 1 },
            {
                plugins: [
                    () => { throw new Error("plugin boom"); },
                    () => cleanup,
                ],
            },
        );

        expect(error).toHaveBeenCalled();
        store.$dispose();
        expect(cleanup).toHaveBeenCalledOnce();
        error.mockRestore();
    });

    it("$patch ignores unknown keys and $state reads all signals", () => {
        const store = createStore({ a: 1, b: 2 });
        store.$patch({ a: 3, missing: 9 } as any);
        expect(store.a.value).toBe(3);
        expect(store.$state).toEqual({ a: 3, b: 2 });
        expect(store.$snapshot()).toEqual({ a: 3, b: 2 });
    });
});
