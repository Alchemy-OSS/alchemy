import { describe, expect, test } from "bun:test";

import { canRedeploy } from "./server-status";

describe("canRedeploy", () => {
	test("a server Alchemy created can be deployed again", () => {
		expect(canRedeploy({})).toBe(true);
		expect(canRedeploy({ adopted: false })).toBe(true);
	});

	test("#133: never on an adopted server", () => {
		expect(canRedeploy({ adopted: true })).toBe(false);
	});

	test("not while the server should be off", () => {
		const off = { desiredState: "stopped" };
		expect(canRedeploy(off as Parameters<typeof canRedeploy>[0])).toBe(false);
	});
});
