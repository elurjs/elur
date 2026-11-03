import { describe, expect, it, vi } from "vitest";
import {
    _keyedItemsEqual,
    deserializeRepeatKey,
    normalizeRepeatKey,
    repeat,
    serializeRepeatKey,
} from "../elur/template/keyed";
import { liveList } from "../elur/template/keyed-diff";
import { html } from "../elur/template";
import { signal } from "../elur/reactivity";

describe("keyed coverage", () => {
    it("normalizes only strings and numbers", () => {
        expect(normalizeRepeatKey("a", 0)).toBe("a");
        expect(normalizeRepeatKey(2, 1)).toBe(2);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(normalizeRepeatKey({ id: 1 }, 4)).toBe("__elur-key:4");
        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });

    it("serializes and deserializes string and number keys", () => {
        expect(deserializeRepeatKey(serializeRepeatKey("hello"))).toBe("hello");
        expect(deserializeRepeatKey(serializeRepeatKey(42))).toBe(42);
    });

    it("falls back for invalid base64 or non-string/number JSON", () => {
        expect(deserializeRepeatKey("not-base64!!")).toBe("not-base64!!");
        const objectKey = btoa(JSON.stringify({ id: 1 }));
        expect(deserializeRepeatKey(objectKey)).toBe(objectKey);
    });

    it("compares keyed items shallowly", () => {
        const obj = { id: 1, name: "a" };
        expect(_keyedItemsEqual(obj, obj)).toBe(true);
        expect(_keyedItemsEqual({ id: 1 }, { id: 1 })).toBe(true);
        expect(_keyedItemsEqual({ id: 1 }, { id: 2 })).toBe(false);
        expect(_keyedItemsEqual({ id: 1 }, { id: 1, extra: true })).toBe(false);
        expect(_keyedItemsEqual({ id: 1 }, null)).toBe(false);
        expect(_keyedItemsEqual("a", "a")).toBe(true);
        expect(_keyedItemsEqual("a", "b")).toBe(false);
    });

    it("renders string items and remounts a classic same-key item with new data", async () => {
        const el = document.createElement("div");
        const items = signal([{ id: 1, label: "a" }]);
        html`<ul>${() => repeat(items.value, (item) => item.id, (item) => html`<li>${item.label}</li>`)}</ul>`
            .mount(el);
        expect(el.textContent).toBe("a");
        const first = el.querySelector("li");
        items.value = [{ id: 1, label: "b" }];
        await Promise.resolve();
        expect(el.textContent).toBe("b");
        expect(el.querySelector("li")).not.toBe(first);

        const strings = document.createElement("div");
        html`<ul>${repeat([1, 2], (n) => n, (n) => String(n) as any)}</ul>`.mount(strings);
        expect(strings.textContent).toBe("12");
    });

    it("warns on duplicate keys in the replacement path", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const el = document.createElement("div");
        html`<ul>${repeat([{ id: 1 }, { id: 1 }], (item) => item.id, (item) => html`<li>${item.id}</li>`)}</ul>`
            .mount(el);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it("liveList exposes items/length and handles missing keys and idempotent mount", async () => {
        const list = liveList<{ id: number; label: string }, number>({
            key: (item) => item.id,
            render: (getItem, getIndex) => html`<li>${() => `${getIndex()}:${getItem().label}`}</li>`,
        });
        const host = document.createElement("div");
        const anchor = document.createComment("end");
        host.appendChild(anchor);
        expect(list.length).toBe(0);
        expect(list.items).toEqual([]);

        list._mount(host, anchor);
        list._mount(host, anchor); // idempotent
        expect(list.push({ id: 1, label: "a" })).toBe(0);
        list.push({ id: 2, label: "b" });
        await Promise.resolve();
        expect(list.length).toBe(2);
        expect(list.items.map((item) => item.id)).toEqual([1, 2]);
        expect(host.textContent).toBe("0:a1:b");

        expect(list.remove(99)).toBe(false);
        expect(list.set(99, { id: 99, label: "x" })).toBe(false);
        list.move(99, 0); // missing key: no-op
        list.move(1, 0); // same target index: no-op
        expect(host.textContent).toBe("0:a1:b");
        expect(list.remove(2)).toBe(true);
        list.clear();
        expect(list.length).toBe(0);
    });

    it("reconcileKeyedList is a no-op for a detached anchor", async () => {
        const { reconcileKeyedList, createKeyedMount } = await import("../elur/template/keyed-diff");
        const anchor = document.createComment("detached");
        expect(() => reconcileKeyedList({
            zoneStart: anchor,
            anchor,
            state: new Map(),
            prevOrder: [],
            list: repeat([1], (n) => n, (n) => html`<li>${n}</li>`) as any,
            mount: createKeyedMount([]),
            ctxSnapshot: [],
            onDuplicateKey: () => undefined,
        })).not.toThrow();
    });
});
