import { describe, expect, test } from "bun:test";

import { vmRoundUpMinutes } from "../src/billing/usage-apply";
import { vmLifetimeFields } from "../src/provisioner/vm-lifetime";

const MINUTE = 60_000;

describe("#241: the whole-hour round-up of a deleted server", () => {
	const created = new Date("2030-01-01T10:00:00Z");
	const server = {
		_id: { toString: () => "srv" },
		billing: { mode: "usage" },
		planId: "colossus",
		userId: "u1",
		vmCreatedAt: created,
	} as unknown as Parameters<typeof vmLifetimeFields>[1];
	const at = (minutes: number) =>
		new Date(created.getTime() + minutes * MINUTE);
	const roundUpOf = (deletedAt: number, goneAt: number) =>
		vmLifetimeFields(
			{
				action: "destroy",
				createdAt: at(deletedAt),
				scope: null,
				startedAt: at(deletedAt + 1),
			},
			server,
			at(goneAt)
		).roundUp;

	test("deleted at minute 58, gone at minute 62: one hour", () => {
		const roundUp = roundUpOf(58, 62);
		expect(roundUp?.endedAt).toEqual(at(58));
		// Metered up to the delete, then rounded up.
		expect(58 + vmRoundUpMinutes(roundUp as never)).toBe(60);
	});

	test("deleted at minute 61: two hours", () => {
		const roundUp = roundUpOf(61, 63);
		expect(roundUp?.endedAt).toEqual(at(61));
		expect(61 + vmRoundUpMinutes(roundUp as never)).toBe(120);
	});
});
