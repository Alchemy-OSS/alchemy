import { describe, expect, test } from "bun:test";
import type { ServerStatus } from "@alchemy/shared/api";
import { Types } from "mongoose";

import { usageStateFor } from "../src/billing/usage";
import { hibernatedForStack } from "../src/provisioner/drivers/types";
import { runningFields } from "../src/provisioner/job-outcome";
import { statusAfterSuccess } from "../src/provisioner/lifecycle";
import { queueNetworkRedeploy } from "../src/services/network";

/**
 * Security LOW (review of d9902997): the wake the unpaid grace sweep queues
 * for the final backup. The server stays suspended (`desiredState:
 * "hibernated"`, so the game is not started for the owner), its VM is up
 * and billed at the running rate, and no network job can take its VM
 * down or hand its ports to the waker while the backup runs.
 */

type Server = Parameters<typeof queueNetworkRedeploy>[1];

const server = (status: string, suspendedAt: Date | null): Server =>
	({
		_id: new Types.ObjectId(),
		desiredState: "hibernated",
		status,
		suspendedAt,
	}) as Server;

function fakeQueue() {
	const queued: string[] = [];
	const deps = {
		queue: {
			enqueue: (serverId: string, action: string) => {
				queued.push(`${serverId}:${action}`);
				return Promise.resolve({ _id: new Types.ObjectId() });
			},
			startsPaused: false,
		},
	} as unknown as Parameters<typeof queueNetworkRedeploy>[0];
	return { deps, queued };
}

describe("the final-backup wake of an unpaid server", () => {
	test("its stack reads as asleep while the VM is up", () => {
		// Why a network job must not run: it would apply the stack without the VM.
		for (const status of ["waking", "active"]) {
			const up = server(status, new Date());
			expect(hibernatedForStack(up)).toBe(true);
		}
	});

	test("a suspended server takes no network job, asleep or woken", async () => {
		const { deps, queued } = fakeQueue();
		for (const status of ["suspended", "waking", "active", "error"]) {
			expect(
				await queueNetworkRedeploy(deps, server(status, new Date()), "ports")
			).toBe(false);
		}
		expect(queued).toEqual([]);
	});

	test("a complimentary server always gets it: the job only writes firewall rules", async () => {
		const { deps, queued } = fakeQueue();
		const paused = {
			queue: { ...deps.queue, startsPaused: true },
		} as typeof deps;
		const complimentary = { inbound: "closed" } as Server["complimentary"];
		for (const status of ["suspended", "error", "unreachable"]) {
			const closed = { ...server(status, new Date()), complimentary };
			expect(await queueNetworkRedeploy(paused, closed, "ports")).toBe(true);
		}
		expect(queued).toHaveLength(3);
		const gone = { ...server("deleted", null), complimentary };
		expect(await queueNetworkRedeploy(paused, gone, "ports")).toBe(false);
	});

	test("a server that is not suspended still gets its network job", async () => {
		const { deps, queued } = fakeQueue();
		const asleep = server("hibernated", null);
		expect(await queueNetworkRedeploy(deps, asleep, "ports")).toBe(true);
		expect(queued).toEqual([`${asleep._id.toString()}:redeploy`]);
	});

	test("its VM is billed at the running rate, though still suspended", () => {
		const running = runningFields(
			{ action: "wake", attempts: 1, maxAttempts: 3, scope: null },
			null
		);
		expect(usageStateFor(running.status as ServerStatus)).toBe("running");
		for (const agentConnected of [true, false]) {
			const next = statusAfterSuccess("wake", {
				agentConnected,
				powerState: "stopped",
				suspended: true,
			});
			expect(usageStateFor(next.status)).toBe("running");
		}
		// Hibernated again: the asleep rate.
		const asleep = statusAfterSuccess("hibernate", {
			agentConnected: false,
			powerState: null,
			suspended: true,
		});
		expect(asleep.status).toBe("suspended");
		expect(usageStateFor(asleep.status)).toBe("hibernated");
	});
});
