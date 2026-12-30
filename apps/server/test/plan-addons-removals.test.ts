import { describe, expect, it } from "bun:test";

import type { ApiHttpError } from "../src/lib/errors";
import {
	CALLER,
	FakeStore,
	fakeServer,
	PERIOD_END,
	SERVER_CENTS,
	setup,
} from "./helpers/plan-addons-fakes";

describe("removing extra servers", () => {
	it("a server that could not be deleted skips no other, and a retry deletes it (#233)", async () => {
		const store = new FakeStore(
			{
				extraServers: 2,
				serversPeriodEnd: PERIOD_END,
				serversSubscriptionId: "sub_s",
			},
			[
				{ id: "a", name: "A", status: "active" },
				{ id: "b", name: "B", status: "active" },
			]
		);
		const failDeletes = new Set(["a"]);
		const { deleted, paid, service } = setup({ failDeletes, store });
		const remove = (removeServerIds: string[], acceptedDueNowCents: number) =>
			service
				.apply(
					fakeServer(),
					{
						acceptedDueNowCents,
						extraMemoryGb: 0,
						extraServers: 0,
						removeServerIds,
					},
					CALLER
				)
				.catch((e: unknown) => e);
		const failed = await remove(["a", "b"], -SERVER_CENTS);
		expect((failed as ApiHttpError).code).toBe("extra_server_not_deleted");
		expect(deleted).toEqual(["b"]);
		expect(store.record.extraServers).toBe(0);
		const charged = paid.calls.length;

		// The same change again, once the host is back: only the deletion.
		failDeletes.clear();
		store.extra = [{ id: "a", name: "A", status: "active" }];
		expect(await remove(["a"], 0)).toMatchObject({ checkoutUrl: null });
		expect(deleted).toEqual(["b", "a"]);
		expect(paid.calls).toHaveLength(charged);
	});
});
