import { describe, expect, test } from "bun:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { memberMutation } from "./member-mutation";
import { panelKeys } from "./queries";

/** Whether the members list is read again after a change that ends so. */
async function reloads(mutationFn: () => Promise<string>): Promise<boolean> {
	const client = new QueryClient();
	const queryKey = panelKeys.members("s1");
	client.setQueryData(queryKey, { invites: [], members: [] });
	const observer = new MutationObserver(
		client,
		memberMutation(client, "s1", { mutationFn })
	);
	await observer.mutate().catch(() => undefined);
	const reloaded = client.getQueryState(queryKey)?.isInvalidated === true;
	client.clear();
	return reloaded;
}

describe("a change on the Members card", () => {
	test("reads the list again when it worked", async () => {
		expect(await reloads(() => Promise.resolve("done"))).toBe(true);
	});

	test("reads it again when it was refused", async () => {
		expect(await reloads(() => Promise.reject(new Error("gone")))).toBe(true);
	});
});
