import { describe, expect, it } from "vitest";
import {
    _addSignalDebugHooks,
    _bindDerived,
    _bindSignal,
    _bindText,
    _getNotifyBufSize,
    computed,
    effect,
    signal,
} from "../elur/reactivity";

describe("reactivity coverage", () => {
    it("_bindText writes strings, numbers, null and false and disposes idempotently", () => {
        const node = { nodeValue: null as string | null };
        const value = signal<unknown>("a");
        const dispose = _bindText(node, () => value.value);
        expect(node.nodeValue).toBe("a");
        value.value = 2;
        expect(node.nodeValue).toBe("2");
        value.value = null;
        expect(node.nodeValue).toBe("");
        value.value = false;
        expect(node.nodeValue).toBe("");
        dispose();
        dispose();
        value.value = "after-dispose";
        expect(node.nodeValue).toBe("");
    });

    it("_bindSignal and _bindDerived dispose idempotently", () => {
        const source = signal(1);
        const writes: number[] = [];
        const disposeSignal = _bindSignal(source, (v) => writes.push(v));
        expect(writes).toEqual([1]);
        source.value = 2;
        expect(writes).toEqual([1, 2]);
        disposeSignal();
        disposeSignal();
        source.value = 3;
        expect(writes).toEqual([1, 2]);

        const derivedWrites: number[] = [];
        const disposeDerived = _bindDerived(source, () => source.value * 10, (v) => derivedWrites.push(v));
        expect(derivedWrites).toEqual([30]);
        source.value = 4;
        expect(derivedWrites).toEqual([30, 40]);
        disposeDerived();
        disposeDerived();
    });

    it("_getNotifyBufSize is zero in the v4 engine", () => {
        expect(_getNotifyBufSize()).toBe(0);
    });

    it("debug hooks can be added and removed", () => {
        const seen: string[] = [];
        const off = _addSignalDebugHooks({
            onCreate: () => seen.push("create"),
            onWrite: () => seen.push("write"),
        });
        const s = signal(1);
        s.value = 2;
        expect(seen).toEqual(["create", "write"]);
        off();
        signal(3);
        expect(seen).toEqual(["create", "write"]);
    });

    it("disposes signals and computeds with live consumers", () => {
        const s = signal(1);
        const c = computed(() => s.value * 2);
        const stop = effect(() => { c.value; });
        expect(c.value).toBe(2);
        c.dispose();
        stop();
        s.dispose();
        expect(s.consumersHead).toBeNull();
    });

    it("detects a back-edge cycle through a computed chain", () => {
        const a: any = computed(() => b.value);
        const b: any = computed(() => c.value);
        const c: any = computed(() => a.value);
        expect(() => a.value).toThrow(/Ciclo/);
    });
});
