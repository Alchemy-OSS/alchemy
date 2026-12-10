import { describe, expect, test } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";

import { serverBillingMode } from "../src/billing/server-billing-mode";

/** Money review #13: new servers are paid by the deploy's billing mode. */
describe("billing mode of a new server", () => {
	test("a paid deploy bills new servers by its own mode", () => {
		expect(serverBillingMode({}, "subscription")).toBe("subscription");
		expect(serverBillingMode({ trial: false }, "usage")).toBe("usage");
	});

	test("only the operator paths make a free server", () => {
		expect(serverBillingMode({}, "disabled")).toBe("free");
		expect(serverBillingMode({ trial: true }, "usage")).toBe("free");
	});

	test("a record without a mode is refused instead of becoming free", () => {
		const server = new GameServer({
			gameId: "minecraft-java",
			location: "hel1",
			name: "No mode",
			planId: "ember",
			slug: "mc-no-mode",
			userId: "user-1",
		});
		const error = server.validateSync();
		expect(error?.errors["billing.mode"]?.kind).toBe("required");
	});
});
