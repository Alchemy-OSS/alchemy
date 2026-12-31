import { describe, expect, test } from "bun:test";

import { agentView, keepsTab, pollInterval } from "./agent-view";

const AWAY = {
	available: false,
	status: "active",
	waitedOut: false,
	wasOpen: true,
} as const;

describe("a tab while the connection to the server is away (#298)", () => {
	test("an open tab stays through a short drop", () => {
		expect(agentView(AWAY)).toBe("reconnecting");
		expect(agentView({ ...AWAY, available: true })).toBe("open");
	});

	test("the screen comes after the wait, or once the server is known to be unreachable", () => {
		expect(agentView({ ...AWAY, waitedOut: true })).toBe("closed");
		expect(agentView({ ...AWAY, status: "unreachable" })).toBe("closed");
	});

	test("a page opened without a connection shows the screen at once", () => {
		expect(agentView({ ...AWAY, wasOpen: false })).toBe("closed");
	});

	test("a server that goes to sleep closes the tab", () => {
		expect(agentView({ ...AWAY, status: "hibernating" })).toBe("closed");
		expect(keepsTab("hibernating", true)).toBe(false);
	});

	test("what was typed is kept behind the screen while it can come back", () => {
		expect(keepsTab("active", true)).toBe(true);
		expect(keepsTab("unreachable", true)).toBe(true);
		expect(keepsTab("active", false)).toBe(false);
	});
});

describe("how often the panel asks for the state", () => {
	const calm = { agentConnected: true, status: "active" } as const;

	test("every few seconds while the connection is away", () => {
		const away = { ...calm, agentConnected: false };
		expect(pollInterval(away, false)).toBe(4000);
		expect(pollInterval(away, true)).toBe(10_000);
	});

	test("slowly, or not at all, when all is calm", () => {
		expect(pollInterval(calm, false)).toBe(30_000);
		expect(pollInterval(calm, true)).toBe(false);
		expect(pollInterval(undefined, false)).toBe(false);
		expect(
			pollInterval({ agentConnected: false, status: "deleted" }, false)
		).toBe(false);
	});

	test("a sleeping server is not asked about more often", () => {
		expect(
			pollInterval({ agentConnected: false, status: "hibernated" }, false)
		).toBe(30_000);
	});
});
