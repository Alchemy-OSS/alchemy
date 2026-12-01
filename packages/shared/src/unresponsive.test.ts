import { describe, expect, test } from "bun:test";

import {
	CRASH_SIGNATURE_IDS,
	crashCauseSuffix,
	crashSignatureMatches,
	matchCrashSignatures,
} from "./crashes";
import { AgentEventSchema, GameRuntimeConfigSchema } from "./protocol";
import {
	NOT_RESPONDING_SIGNATURE,
	UnresponsiveRuntimeSchema,
	UnresponsiveSettingsInputSchema,
	unresponsiveAction,
	unresponsiveMessage,
	unresponsiveRuntime,
} from "./unresponsive";

describe("hung server detection contract", () => {
	test("the stored setting falls back to notify for servers that never chose", () => {
		expect(unresponsiveAction(undefined)).toBe("notify");
		expect(unresponsiveAction(null)).toBe("notify");
		expect(unresponsiveAction({ action: null })).toBe("notify");
		expect(unresponsiveAction({ action: "reboot" })).toBe("notify");
		expect(unresponsiveAction({ action: "off" })).toBe("off");
		expect(unresponsiveAction({ action: "restart" })).toBe("restart");
	});

	test("the runtime field is absent for off and valid for the agent otherwise", () => {
		expect(unresponsiveRuntime("off")).toBeUndefined();
		for (const action of ["notify", "restart"] as const) {
			const runtime = unresponsiveRuntime(action);
			expect(UnresponsiveRuntimeSchema.parse(runtime)).toEqual({
				action,
				failedChecks: 5,
				windowMs: 120_000,
			});
		}
	});

	test("the agent refuses runtime values outside the safe range", () => {
		expect(
			UnresponsiveRuntimeSchema.safeParse({
				action: "restart",
				failedChecks: 1,
			}).success
		).toBe(false);
		expect(
			UnresponsiveRuntimeSchema.safeParse({ action: "notify", windowMs: 1000 })
				.success
		).toBe(false);
		expect(UnresponsiveRuntimeSchema.safeParse({ action: "off" }).success).toBe(
			false
		);
		// Defaults fill in what an older control plane leaves out.
		expect(UnresponsiveRuntimeSchema.parse({ action: "notify" })).toEqual({
			action: "notify",
			failedChecks: 5,
			windowMs: 120_000,
		});
	});

	test("the settings input accepts only the three actions", () => {
		expect(
			UnresponsiveSettingsInputSchema.safeParse({ action: "restart" }).success
		).toBe(true);
		expect(
			UnresponsiveSettingsInputSchema.safeParse({ action: "kill" }).success
		).toBe(false);
		expect(UnresponsiveSettingsInputSchema.safeParse({}).success).toBe(false);
	});

	test("runtime configs with and without the field both parse", () => {
		const base = {
			autoStart: true,
			cpuLimit: 2,
			dataMountPath: "/data",
			env: {},
			fileOwner: "1000:1000",
			gameId: "minecraft-java",
			image: "itzg/minecraft-server",
			memoryLimitMb: 4096,
			ports: [],
			query: "minecraft",
			startedPattern: "Done",
			stopCommand: "stop",
		};
		const without = GameRuntimeConfigSchema.safeParse(base);
		const withField = GameRuntimeConfigSchema.safeParse({
			...base,
			unresponsive: unresponsiveRuntime("restart"),
		});
		expect(without.success).toBe(true);
		expect(withField.success).toBe(true);
		expect(withField.data?.unresponsive?.action).toBe("restart");
	});

	test("agent events: detected and recovered parse, a bad phase does not", () => {
		expect(
			AgentEventSchema.safeParse({
				event: "unresponsive",
				failedChecks: 5,
				outcome: "restart_limit",
				phase: "detected",
				unansweredMs: 130_000,
			}).success
		).toBe(true);
		expect(
			AgentEventSchema.safeParse({
				event: "unresponsive",
				failedChecks: 0,
				phase: "recovered",
				unansweredMs: 0,
			}).success
		).toBe(true);
		expect(
			AgentEventSchema.safeParse({
				event: "unresponsive",
				failedChecks: 5,
				phase: "hung",
				unansweredMs: 0,
			}).success
		).toBe(false);
	});

	test("Not responding resolves like a crash cause but never matches console lines", () => {
		expect(CRASH_SIGNATURE_IDS).not.toContain(NOT_RESPONDING_SIGNATURE.id);
		expect(crashSignatureMatches(["not-responding"])).toEqual([
			{
				action: "settings",
				advice: NOT_RESPONDING_SIGNATURE.advice,
				id: "not-responding",
				title: "Not responding",
			},
		]);
		expect(crashCauseSuffix(["not-responding"])).toBe(
			" (likely cause: Not responding)"
		);
		expect(
			matchCrashSignatures(["not-responding", "Not responding", ""])
		).toEqual([]);
	});

	test("messages say what happened in plain words", () => {
		expect(
			unresponsiveMessage({ outcome: "notified", unansweredMs: 30_000 })
		).toBe(
			"The server is running but stopped answering for 30 seconds. Restart it if players cannot join."
		);
		expect(
			unresponsiveMessage({ outcome: "restarting", unansweredMs: 150_000 })
		).toBe(
			"The server is running but stopped answering for 3 minutes. It is being restarted."
		);
		expect(
			unresponsiveMessage({ outcome: "restart_limit", unansweredMs: 120_000 })
		).toContain("was not restarted");
	});
});
