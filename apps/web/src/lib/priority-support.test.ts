/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { PrioritySupportDto } from "@alchemy/shared/priority-support";

import {
	canSwitchOn,
	prioritySupportStatusText,
	supportEmailHref,
} from "./priority-support";

const OFF: PrioritySupportDto = {
	marked: false,
	offered: true,
	on: false,
	paidUntil: null,
	payWith: null,
};
const PAID_UNTIL = "2027-02-28T10:00:00.000Z";

describe("support e-mail link", () => {
	test("a marked account's e-mail opens with the priority subject", () => {
		expect(supportEmailHref("help@example.test", true)).toBe(
			"mailto:help@example.test?subject=%5BPriority%5D%20Support%20request"
		);
	});

	test("an account without the mark gets the plain address", () => {
		expect(supportEmailHref("help@example.test", false)).toBe(
			"mailto:help@example.test"
		);
	});
});

describe("priority support row", () => {
	test("tells each state apart in plain words", () => {
		expect(
			prioritySupportStatusText(
				{
					...OFF,
					marked: true,
					on: true,
					payWith: "plan",
				},
				"UTC"
			)
		).toBe("On. Paid with your plan.");
		expect(
			prioritySupportStatusText(
				{
					...OFF,
					marked: true,
					on: true,
					paidUntil: PAID_UNTIL,
					payWith: "credits",
				},
				"UTC"
			)
		).toStartWith("On. Paid with credits until ");
		expect(
			prioritySupportStatusText(
				{
					...OFF,
					on: true,
					paidUntil: PAID_UNTIL,
					payWith: "credits",
				},
				"UTC"
			)
		).toStartWith("Payment needed.");
		expect(
			prioritySupportStatusText(
				{
					...OFF,
					marked: true,
					paidUntil: PAID_UNTIL,
					payWith: "credits",
				},
				"UTC"
			)
		).toStartWith("Off. Your requests stay marked priority until ");
		expect(prioritySupportStatusText(OFF, "UTC")).toBe("Off.");
		expect(prioritySupportStatusText({ ...OFF, offered: false }, "UTC")).toBe(
			"Not offered on this platform."
		);
	});

	test("offers switching on only when sold and off", () => {
		expect(canSwitchOn(OFF)).toBe(true);
		expect(canSwitchOn({ ...OFF, offered: false })).toBe(false);
		expect(canSwitchOn({ ...OFF, on: true, payWith: "plan" })).toBe(false);
	});
});
