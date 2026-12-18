import { describe, expect, test } from "bun:test";
import type { CheckoutResponse, GameServerDto } from "@alchemy/shared/api";
import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "./query-keys";
import { checkoutMutationOptions } from "./use-checkout";

/** Wait (up to about a quarter second) for `done`. */
async function until(done: () => boolean, tries = 50): Promise<void> {
	if (done() || tries === 0) {
		return;
	}
	await new Promise((resolve) => setTimeout(resolve, 5));
	await until(done, tries - 1);
}

const server = { id: "s1", name: "Survival" } as GameServerDto;

describe("complete payment", () => {
	test("stays pending after a successful answer, until the page leaves", async () => {
		const queryClient = new QueryClient();
		const visited: string[] = [];
		const observer = new MutationObserver(
			queryClient,
			checkoutMutationOptions("s1", queryClient, {
				checkout: () =>
					Promise.resolve({
						checkoutUrl: "https://checkout.example/c1",
						server,
					} as CheckoutResponse),
				navigate: (url) => visited.push(url),
			})
		);
		observer.mutate().catch(() => undefined);
		await until(() => visited.length > 0);
		expect(visited).toEqual(["https://checkout.example/c1"]);
		expect(queryClient.getQueryData(queryKeys.server("s1"))).toBe(server);
		// Give the mutation its full deadline to settle: it must not.
		await until(() => !observer.getCurrentResult().isPending);
		expect(observer.getCurrentResult().isPending).toBe(true);
	});

	test("a failed answer re-enables the button", async () => {
		const queryClient = new QueryClient();
		const observer = new MutationObserver(
			queryClient,
			checkoutMutationOptions("s1", queryClient, {
				checkout: () => Promise.reject(new Error("checkout closed")),
				navigate: () => {
					throw new Error("must not navigate");
				},
			})
		);
		await observer.mutate().catch(() => undefined);
		expect(observer.getCurrentResult().isPending).toBe(false);
		expect(observer.getCurrentResult().isError).toBe(true);
	});
});
