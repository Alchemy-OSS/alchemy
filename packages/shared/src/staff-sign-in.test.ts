import { describe, expect, it } from "bun:test";

import { type StaffStatusDto, staffAreaOpen } from "./staff-sign-in";

const status = (over: Partial<StaffStatusDto>): StaffStatusDto => ({
	deadline: null,
	methods: { authenticator: false, passkey: false },
	proven: false,
	recoveryCodesLeft: 0,
	staff: true,
	...over,
});

describe("staffAreaOpen", () => {
	it("is open without a method only until the deadline", () => {
		const deadline = "2026-12-25T08:46:00.000Z";
		expect(staffAreaOpen(status({ deadline }))).toBe(true);
		expect(staffAreaOpen(status({}))).toBe(false);
	});

	it("is open with a method once this session proved it", () => {
		const methods = { authenticator: false, passkey: true };
		expect(staffAreaOpen(status({ methods }))).toBe(false);
		expect(staffAreaOpen(status({ methods, proven: true }))).toBe(true);
	});

	it("is closed for everyone else", () => {
		expect(staffAreaOpen(status({ proven: true, staff: false }))).toBe(false);
	});
});
