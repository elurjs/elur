import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "../elur/store";
import { bridgePlugin, loggerPlugin, persistPlugin } from "../elur/plugins";

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("persistPlugin", () => {
    const flush = async () => {
        await Promise.resolve();
        await Promise.resolve();
    };

    it("hydrates persisted state and writes changes back", async () => {
        const storage = {
            getItem: vi.fn(() => JSON.stringify({ count: 5, name: "saved" })),
            setItem: vi.fn(),
        };
        const store = createStore(
            { count: 0, name: "initial" },
            { plugins: [persistPlugin("store", { storage })] },
        );

        await flush();
        expect(store.count.value).toBe(5);
        expect(store.name.value).toBe("saved");

        store.count.value = 9;
        expect(storage.setItem).toHaveBeenCalledWith("store", JSON.stringify({ count: 9, name: "saved" }));
    });

    it("supports exclude and custom serializers", async () => {
        const storage = {
            getItem: vi.fn(() => "count=3;name=hydrated"),
            setItem: vi.fn(),
        };
        const store = createStore(
            { count: 0, name: "initial", secret: "keep" },
            {
                plugins: [persistPlugin("store", {
                    storage,
                    exclude: ["secret"],
                    deserialize: (raw) => Object.fromEntries(
                        raw.split(";").map((part) => {
                            const [key, value] = part.split("=");
                            return [key, key === "count" ? Number(value) : value];
                        }),
                    ),
                    serialize: (state) => `count=${state.count};name=${state.name}`,
                })],
            },
        );

        await flush();
        expect(store.count.value).toBe(3);
        expect(store.name.value).toBe("hydrated");
        expect(store.secret.value).toBe("keep");

        store.name.value = "next";
        expect(storage.setItem).toHaveBeenLastCalledWith("store", "count=3;name=next");
    });

    it("debounces writes", async () => {
        vi.useFakeTimers();
        const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };
        const store = createStore(
            { count: 0 },
            { plugins: [persistPlugin("debounced", { storage, debounce: 50 })] },
        );

        store.count.value = 1;
        store.count.value = 2;
        expect(storage.setItem).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(49);
        expect(storage.setItem).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2);
        expect(storage.setItem).toHaveBeenCalledTimes(1);
        expect(storage.setItem).toHaveBeenCalledWith("debounced", JSON.stringify({ count: 2 }));
    });

    it("ignores storage read/write failures", async () => {
        const storage = {
            getItem: vi.fn(() => { throw new Error("blocked"); }),
            setItem: vi.fn(() => { throw new Error("quota"); }),
        };
        const store = createStore(
            { count: 0 },
            { plugins: [persistPlugin("broken", { storage })] },
        );
        await flush();
        expect(store.count.value).toBe(0);
        expect(() => { store.count.value = 1; }).not.toThrow();
    });

    it("ignores persisted keys that do not exist or are excluded", async () => {
        const storage = {
            getItem: vi.fn(() => JSON.stringify({ missing: 1, count: 4, skip: 9 })),
            setItem: vi.fn(),
        };
        const store = createStore(
            { count: 0, skip: 0 },
            { plugins: [persistPlugin("keys", { storage, exclude: ["skip"] })] },
        );
        await flush();
        expect(store.count.value).toBe(4);
        expect(store.skip.value).toBe(0);
    });
});

describe("loggerPlugin", () => {
    it("logs collapsed diffs and cleans up groups", () => {
        const group = vi.spyOn(console, "groupCollapsed").mockImplementation(() => undefined);
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        const groupEnd = vi.spyOn(console, "groupEnd").mockImplementation(() => undefined);
        const store = createStore(
            { a: 1, b: 2 },
            { plugins: [loggerPlugin()] },
        );

        store.a.value = 10;
        expect(group).toHaveBeenCalled();
        expect(log).toHaveBeenCalledTimes(3);
        expect(groupEnd).toHaveBeenCalledTimes(1);
        group.mockRestore();
        log.mockRestore();
        groupEnd.mockRestore();
    });

    it("supports expanded groups and filters", () => {
        const groupExpanded = vi.spyOn(console, "group").mockImplementation(() => undefined);
        const groupCollapsed = vi.spyOn(console, "groupCollapsed").mockImplementation(() => undefined);
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        const groupEnd = vi.spyOn(console, "groupEnd").mockImplementation(() => undefined);
        const filter = vi.fn(() => false);
        const store = createStore(
            { a: 1, b: 2 },
            { plugins: [loggerPlugin({ collapsed: false, filter })] },
        );

        store.a.value = 2;
        expect(filter).toHaveBeenCalledWith({ a: 2 });
        expect(groupExpanded).not.toHaveBeenCalled();
        expect(groupCollapsed).not.toHaveBeenCalled();

        store.b.value = 3;
        expect(groupExpanded).toHaveBeenCalledTimes(0);
        groupExpanded.mockRestore();
        groupCollapsed.mockRestore();
        log.mockRestore();
        groupEnd.mockRestore();
    });

    it("logs when the filter allows the diff", () => {
        const group = vi.spyOn(console, "groupCollapsed").mockImplementation(() => undefined);
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        const groupEnd = vi.spyOn(console, "groupEnd").mockImplementation(() => undefined);
        const store = createStore(
            { a: 1 },
            { plugins: [loggerPlugin({ filter: () => true })] },
        );
        store.a.value = 2;
        expect(group).toHaveBeenCalled();
        expect(log).toHaveBeenCalledTimes(3);
        expect(groupEnd).toHaveBeenCalled();
    });
});

describe("bridgePlugin", () => {
    it("syncs source changes into the target store", () => {
        const source = createStore({ count: 1, label: "a" });
        const target = createStore(
            { count: 0, label: "" },
            {
                plugins: [bridgePlugin(source, (state, store) => {
                    store.$patch({ count: state.count, label: state.label });
                })],
            },
        );

        expect(target.count.value).toBe(0);
        source.count.value = 5;
        source.label.value = "b";
        expect(target.count.value).toBe(5);
        expect(target.label.value).toBe("b");
    });
});
