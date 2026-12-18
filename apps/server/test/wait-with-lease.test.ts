import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import {
	tryWithLease,
	useMemoryLeases,
	waitWithLease,
} from "../src/lib/server-action-lock";

let restore: () => void = () => undefined;
beforeAll(() => {
	restore = useMemoryLeases();
});
afterAll(() => restore());

describe("waitWithLease (#89 N3)", () => {
	it("runs once the lease is free", async () => {
		expect(await waitWithLease("n3-free", 1000, () => Promise.resolve(7))).toBe(
			7
		);
	});

	it("gives up with 409 when the lease stays taken past the cap", async () => {
		let release: () => void = () => undefined;
		const holding = tryWithLease(
			"n3-busy",
			10_000,
			() =>
				new Promise<void>((resolve) => {
					release = resolve;
				}),
			() => {
				throw new Error("not expected");
			}
		);
		const started = Date.now();
		await expect(
			waitWithLease("n3-busy", 10_000, () => Promise.resolve(1), 200)
		).rejects.toMatchObject({ code: "action_in_progress" });
		expect(Date.now() - started).toBeLessThan(2000);
		release();
		await holding;
	});
});
