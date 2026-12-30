import { describe, expect, test } from "bun:test";

import {
	canRedeploy,
	deployRetry,
	FAILED_START_ADVICE,
	PROVISION_STEPS,
	provisionStepIndex,
	unreachableAdvice,
} from "./server-status";

describe("provisionStepIndex", () => {
	test("no step is done while the payment is missing", () => {
		expect(provisionStepIndex("pending_payment")).toBe(-1);
		expect(provisionStepIndex("suspended")).toBe(-1);
	});

	test("every step is done once the server is online", () => {
		expect(provisionStepIndex("active")).toBe(PROVISION_STEPS.length);
	});
});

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

describe("who may retry a deployment (#258)", () => {
	test("only someone with the Power permission gets the button", () => {
		expect(deployRetry({}, true)).toBe("you");
		expect(deployRetry({}, false)).toBe("others");
		expect(deployRetry({ adopted: true }, true)).toBe("nobody");
		expect(deployRetry({ adopted: true }, false)).toBe("nobody");
	});

	test("others read whom to ask, on both screens", () => {
		const silent = { adopted: false, lastSeenAt: null };
		for (const text of [
			FAILED_START_ADVICE.others,
			unreachableAdvice(silent, false),
		]) {
			expect(text).toContain("ask the server owner");
		}
		expect(FAILED_START_ADVICE.you).not.toContain("ask the server owner");
		expect(unreachableAdvice(silent, true)).not.toContain(
			"ask the server owner"
		);
	});
});

describe("unreachableAdvice (#133)", () => {
	const now = Date.parse("2026-12-30T12:00:00.000Z");
	const seen = (lastSeenAt: string | null, adopted = false) =>
		unreachableAdvice({ adopted, lastSeenAt }, true, now);

	test("a short silence usually ends by itself", () => {
		expect(seen("2026-12-30T11:55:00.000Z")).toContain("within a few minutes");
		expect(seen(null)).toContain("within a few minutes");
	});

	test("a silence of days is not promised to end by itself", () => {
		const text = seen("2026-12-23T12:00:00.000Z", true);
		expect(text).not.toContain("within a few minutes");
		expect(text).toContain("check that the machine is on");
	});

	test("only a server Alchemy created is told to deploy again", () => {
		expect(seen("2026-12-23T12:00:00.000Z")).toContain("retry the deployment");
		expect(seen("2026-12-23T12:00:00.000Z", true)).not.toContain("deployment");
	});
});
