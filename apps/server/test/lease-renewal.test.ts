import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
	renewEveryMs,
	tryWithLease,
	useMemoryLeases,
	waitWithLease,
} from "../src/lib/server-action-lock";
import { sleep } from "../src/lib/sleep";

let restore: () => void = () => undefined;
beforeAll(() => {
	restore = useMemoryLeases();
});
afterAll(() => restore());

const LEASE_MS = 150;

function busy(): never {
	throw new Error("busy");
}

function hold(name: string, forMs: number) {
	return tryWithLease(name, LEASE_MS, () => sleep(forMs), busy);
}

describe("lease renewal (#89 L4)", () => {
	it("renews three times per lease", () => {
		expect(renewEveryMs(300)).toBe(100);
		expect(renewEveryMs(1)).toBe(1);
	});

	it("keeps a step slower than its lease from being taken over", async () => {
		const holding = hold("l4-slow", LEASE_MS * 4);
		await sleep(LEASE_MS * 2);
		await expect(hold("l4-slow", 0)).rejects.toThrow("busy");
		await expect(
			waitWithLease("l4-slow", LEASE_MS, () => Promise.resolve(1), 50)
		).rejects.toMatchObject({ code: "action_in_progress" });
		await holding;
		expect(
			await waitWithLease("l4-slow", LEASE_MS, () => Promise.resolve(2))
		).toBe(2);
	});

	it("frees the lease as soon as the holder finishes or fails", async () => {
		await expect(
			tryWithLease(
				"l4-fail",
				LEASE_MS,
				() => Promise.reject(new Error("x")),
				busy
			)
		).rejects.toThrow("x");
		expect(
			await tryWithLease("l4-fail", LEASE_MS, () => Promise.resolve(3), busy)
		).toBe(3);
	});
});
