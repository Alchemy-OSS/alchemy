import { describe, expect, test } from "bun:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { serverWriteKey } from "@/lib/panel/server-writes";

import { sendServerWrite } from "./menu-writes";

/** Wait (up to about a quarter second) for `done`. */
async function until(done: () => boolean, tries = 50): Promise<void> {
	if (done() || tries === 0) {
		return;
	}
	await new Promise((resolve) => setTimeout(resolve, 5));
	await until(done, tries - 1);
}

/** A request the test settles by hand, counting how often it was sent. */
function pendingRequest() {
	let resolve: () => void = () => undefined;
	const promise = new Promise<void>((res) => {
		resolve = res;
	});
	const request = {
		resolve,
		send: () => {
			request.sends += 1;
			return promise;
		},
		sends: 0,
	};
	return request;
}

describe("command menu writes", () => {
	test("two rapid picks of the same action send one request", async () => {
		const queryClient = new QueryClient();
		const request = pendingRequest();
		const first = sendServerWrite(queryClient, "s1", "power", request.send);
		const second = sendServerWrite(queryClient, "s1", "power", request.send);
		expect(second).toBeUndefined();
		await until(() => request.sends > 0);
		expect(request.sends).toBe(1);
		request.resolve();
		await first;
		// Settled: the next pick sends again.
		const third = sendServerWrite(queryClient, "s1", "power", request.send);
		await third;
		expect(request.sends).toBe(2);
	});

	test("the menu's write disables the panel's buttons (same mutation key)", async () => {
		const queryClient = new QueryClient();
		const request = pendingRequest();
		const mutationKey = serverWriteKey("s2", "wake");
		const sent = sendServerWrite(queryClient, "s2", "wake", request.send);
		await until(() => queryClient.isMutating({ mutationKey }) > 0);
		expect(queryClient.isMutating({ mutationKey })).toBe(1);
		request.resolve();
		await sent;
		await until(() => queryClient.isMutating({ mutationKey }) === 0);
		expect(queryClient.isMutating({ mutationKey })).toBe(0);
	});

	test("a write a panel button started is not sent again from the menu", async () => {
		const queryClient = new QueryClient();
		const panel = pendingRequest();
		const mutationKey = serverWriteKey("s3", "hibernate");
		const running = new MutationObserver<void, Error, void>(queryClient, {
			mutationFn: panel.send,
			mutationKey,
		}).mutate();
		await until(() => queryClient.isMutating({ mutationKey }) > 0);
		const menu = pendingRequest();
		expect(
			sendServerWrite(queryClient, "s3", "hibernate", menu.send)
		).toBeUndefined();
		expect(menu.sends).toBe(0);
		panel.resolve();
		await running;
	});
});
