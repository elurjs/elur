import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduleTask, yieldControl } from "../elur/scheduler";

const wait = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("scheduler coverage", () => {
    it("queues multiple macrotasks behind one scheduled drain", async () => {
        vi.stubGlobal("scheduler", undefined);
        let done = 0;
        void yieldControl().then(() => { done++; });
        void yieldControl().then(() => { done++; });
        expect(done).toBe(0);
        await wait(5);
        expect(done).toBe(2);
    });

    it("falls back to setTimeout when MessageChannel is unavailable", async () => {
        vi.stubGlobal("scheduler", undefined);
        vi.stubGlobal("MessageChannel", undefined);
        let done = false;
        void yieldControl().then(() => { done = true; });
        expect(done).toBe(false);
        await wait(5);
        expect(done).toBe(true);
    });

    it("uses scheduler.postTask when available", () => {
        const postTask = vi.fn();
        vi.stubGlobal("scheduler", { postTask });
        scheduleTask(() => undefined, "background");
        expect(postTask).toHaveBeenCalledWith(expect.any(Function), { priority: "background" });
    });
});
