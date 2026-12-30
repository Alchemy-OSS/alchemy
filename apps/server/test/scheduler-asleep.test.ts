import { describe, expect, test } from "bun:test";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { SERVER_ASLEEP_MESSAGE } from "../src/scheduler/backup-step";
import {
	type RunOutcome,
	runSteps,
	type StepDeps,
} from "../src/scheduler/steps";
import { RpcError } from "../src/tunnel/rpc";

/**
 * v8: a schedule's backup step on a sleeping (or suspended) server ends the
 * run as `skipped`, not failed. Awake but unreachable still fails. The store
 * is a fake, so no MongoDB is needed.
 */

const SERVER_ID = "507f1f77bcf86cd799439011";

function deps(status: string, connected = false): StepDeps {
	const server = {
		_id: { toString: () => SERVER_ID },
		desiredState: status === "active" ? "running" : "hibernated",
		name: "Alpha",
		status,
	};
	const bus = new ServerBus();
	return {
		billing: { canRun: () => true },
		bus,
		hub: {
			call: (() =>
				Promise.reject(
					new RpcError("agent_offline", "Agent is not connected")
				)) as unknown as StepDeps["hub"]["call"],
			hasFeature: () => connected,
			isConnected: () => connected,
			waitForConnection: () => Promise.resolve(connected),
		},
		queue: new JobQueue(),
		store: {
			findById: () => Promise.resolve(server),
		} as unknown as StepDeps["store"],
	};
}

async function run(
	stepDeps: StepDeps,
	steps: ScheduleStep[]
): Promise<{ lines: string[]; outcome: RunOutcome }> {
	const lines: string[] = [];
	const outcome = await runSteps(
		{
			deps: stepDeps,
			log: (line) => lines.push(line),
			signal: new AbortController().signal,
			timings: {
				agentWaitMs: 50,
				backupWaitMs: 60,
				jobPollMs: 5,
				jobWaitMs: 50,
			},
		},
		{
			id: "64b7f0c2a1b2c3d4e5f60789",
			name: "Nightly",
			onlyWhenEmpty: false,
			serverId: SERVER_ID,
			steps,
			timezone: "UTC",
		}
	);
	return { lines, outcome };
}

const BACKUP: ScheduleStep = {
	keepLast: 7,
	nameTemplate: "Nightly",
	type: "backup",
};

describe("v8: scheduled backup on a sleeping server", () => {
	for (const status of ["hibernated", "hibernating", "suspended"]) {
		test(`${status}: skipped with a plain line`, async () => {
			const { lines, outcome } = await run(deps(status), [BACKUP]);
			expect(outcome.status).toBe("skipped");
			expect(lines).toEqual([
				`[1/1] backup: skipped: ${SERVER_ASLEEP_MESSAGE}`,
			]);
		});
	}

	test("the rest of the run is not run", async () => {
		const { lines, outcome } = await run(deps("hibernated"), [
			BACKUP,
			{ command: "say hi", type: "command" },
		]);
		expect(outcome.status).toBe("skipped");
		expect(lines).toEqual([
			"[1/2] backup: skipped: The server is asleep: nothing changed since it went to sleep",
			"1 remaining step skipped",
		]);
	});

	for (const status of ["active", "unreachable", "error", "waking"]) {
		test(`${status} but unreachable: still fails`, async () => {
			const { lines, outcome } = await run(deps(status), [BACKUP]);
			expect(outcome.status).toBe("failed");
			expect(lines).toEqual(["[1/1] backup: failed: Server is not running"]);
		});
	}

	test("other step types keep failing on a sleeping server", async () => {
		const { lines, outcome } = await run(deps("hibernated"), [
			{ command: "say hi", type: "command" },
		]);
		expect(outcome.status).toBe("failed");
		expect(lines).toEqual(["[1/1] command: failed: Server is not running"]);
	});
});
