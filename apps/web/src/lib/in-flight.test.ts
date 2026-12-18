import { describe, expect, test } from "bun:test";

import { createInFlightLatch } from "./in-flight";

/** A request the test settles by hand. */
function deferred() {
	let resolve: (value: string) => void = () => undefined;
	let reject: (reason: Error) => void = () => undefined;
	const promise = new Promise<string>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, reject, resolve };
}

describe("in-flight latch", () => {
	test("two rapid runs with one key send one request", async () => {
		const latch = createInFlightLatch();
		const request = deferred();
		let sends = 0;
		const send = () => {
			sends += 1;
			return request.promise;
		};
		const first = latch.run("s1:power", send);
		const second = latch.run("s1:power", send);
		expect(sends).toBe(1);
		expect(first).toBeInstanceOf(Promise);
		expect(second).toBeUndefined();
		expect(latch.has("s1:power")).toBe(true);
		request.resolve("done");
		expect(await first).toBe("done");
		expect(latch.has("s1:power")).toBe(false);
	});

	test("other keys are not blocked", () => {
		const latch = createInFlightLatch();
		const request = deferred();
		expect(latch.run("s1:power", () => request.promise)).toBeDefined();
		expect(latch.run("s1:wake", () => request.promise)).toBeDefined();
		expect(latch.run("s2:power", () => request.promise)).toBeDefined();
		request.resolve("done");
	});

	test("a failed request releases its key", async () => {
		const latch = createInFlightLatch();
		const request = deferred();
		const first = latch.run("s1:backup", () => request.promise);
		request.reject(new Error("offline"));
		await expect(first).rejects.toThrow("offline");
		expect(latch.has("s1:backup")).toBe(false);
		expect(
			latch.run("s1:backup", () => Promise.resolve("again"))
		).toBeDefined();
	});
});
