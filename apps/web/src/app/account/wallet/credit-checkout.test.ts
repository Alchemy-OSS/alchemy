/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { onPageRestored } from "@/lib/use-page-restored";

import { creditCheckoutBusy, creditCheckoutOptions } from "./credit-checkout";

function show(target: EventTarget, persisted: boolean) {
	target.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
}

function openDialog(
	checkout: () => Promise<{ checkoutUrl: string }> = () =>
		Promise.resolve({ checkoutUrl: "https://checkout.example/c1" })
) {
	const visited: string[] = [];
	const observer = new MutationObserver(
		new QueryClient(),
		creditCheckoutOptions({
			checkout,
			navigate: (url) => visited.push(url),
		})
	);
	return {
		busy: () => creditCheckoutBusy(observer.getCurrentResult()),
		observer,
		visited,
	};
}

describe("Add credits, back from the checkout (#238)", () => {
	test("the button stays busy while the browser leaves and works again after Back", async () => {
		const page = new EventTarget();
		const { busy, observer, visited } = openDialog();
		const stop = onPageRestored(observer.reset, page);
		expect(busy()).toBe(false);

		await observer.mutate({ packId: "pack-1000" });
		expect(visited).toEqual(["https://checkout.example/c1"]);
		expect(busy()).toBe(true);
		// A normal load is not a way back.
		show(page, false);
		expect(busy()).toBe(true);

		show(page, true);
		expect(busy()).toBe(false);
		await observer.mutate({ packId: "pack-1000" });
		expect(visited).toHaveLength(2);
		stop();
	});

	test("a checkout that could not open leaves the button free", async () => {
		const { busy, observer, visited } = openDialog(() =>
			Promise.reject(new Error("checkout closed"))
		);
		await observer.mutate({ packId: "pack-1000" }).catch(() => undefined);
		expect(busy()).toBe(false);
		expect(visited).toEqual([]);
	});
});
