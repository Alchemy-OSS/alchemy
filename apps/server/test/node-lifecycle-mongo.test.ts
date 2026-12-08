import { describe, expect, test } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";

import { hashToken } from "../src/lib/tokens";
import { ArmError } from "../src/nodes/arm-client";
import { nodeFailureOf } from "../src/nodes/node-errors";
import { STALE_OPERATION_MS } from "../src/nodes/node-operations";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	AGENT_TOKEN_LINE,
	azureWorld,
	decoded,
	testNodeApi,
	testWorkload,
} from "./helpers/node-world";

/**
 * The node lifecycle past create (N-2, N-3), end to end with Azure faked
 * at the HTTP boundary: stop deallocates and keeps the disk, start writes
 * a fresh agent token and keeps the workload; stop works while starts are
 * paused and start does not; provider failures carry a machine-readable
 * `errorCode`; the sweep fails a node whose agent never connected or whose
 * workload never became healthy, and runs a step left in flight again.
 */

const itMongo = registerMongoSuite({ models: [Node] });

const MINUTE = 60_000;

/** The agent token in the VM's user data now. */
const vmToken = (world: ReturnType<typeof azureWorld>) => {
	const vm = world.arm.resource("-vm")?.properties as { userData: string };
	return AGENT_TOKEN_LINE.exec(decoded(vm.userData))?.[1] ?? "";
};

/** A running node of `world` (created and settled). */
async function runningNode(
	world: ReturnType<typeof azureWorld>,
	idem: string,
	extra = {}
) {
	const node = await world.view(await world.request("a1", idem, extra));
	await world.nodes.settle();
	return node;
}

describe("node stop and start (N-2)", () => {
	itMongo(
		"stop deallocates and keeps the disk; start gives a fresh token and keeps the workload",
		async () => {
			const world = azureWorld();
			const { arm, call, nodes, view } = world;
			const node = await runningNode(world, "idem-life-0001", {
				ports: [],
				workload: testWorkload(),
			});
			const firstToken = vmToken(world);
			const stopping = await call("POST", `/nodes/${node.id}/stop`);
			expect(stopping.status).toBe(202);
			expect((await view(stopping)).status).toBe("stopping");
			await nodes.settle();
			const stopped = await view(await call("GET", `/nodes/${node.id}`));
			expect(stopped).toMatchObject({ errorCode: null, status: "stopped" });
			expect(stopped.workload?.state).toBe("exited");
			expect(await arm.resource("-vm")).toBeDefined();
			expect(arm.resource("-osdisk")).toBeDefined();
			expect([...arm.powerStates.values()]).toEqual(["deallocated"]);
			expect((await Node.findById(node.id).lean())?.agentTokenHash).toBeNull();
			// Stop again: answered as it is, nothing sent to Azure.
			const calls = arm.calls.length;
			const again = await call("POST", `/nodes/${node.id}/stop`);
			expect(again.status).toBe(202);
			expect((await view(again)).status).toBe("stopped");
			expect(arm.calls.length).toBe(calls);

			const starting = await call("POST", `/nodes/${node.id}/start`);
			expect(starting.status).toBe(202);
			expect((await view(starting)).status).toBe("starting");
			await nodes.settle();
			const started = await view(await call("GET", `/nodes/${node.id}`));
			expect(started).toMatchObject({ status: "running" });
			expect(started.readyAt).toBe(stopped.readyAt);
			expect(started.workload).toMatchObject({
				image: testWorkload().image,
				state: "pending",
			});
			expect([...arm.powerStates.values()]).toEqual(["running"]);
			const secondToken = vmToken(world);
			expect(secondToken).not.toBe(firstToken);
			expect((await Node.findById(node.id).lean())?.agentTokenHash).toBe(
				hashToken(secondToken)
			);
			// Start again: answered as it is.
			const twice = await call("POST", `/nodes/${node.id}/start`);
			expect(twice.status).toBe(202);
			expect((await view(twice)).status).toBe("running");
		}
	);

	itMongo(
		"while paused stop still works and start is a 503 starts_paused",
		async () => {
			const live = azureWorld();
			const node = await runningNode(live, "idem-life-0002");
			const paused = azureWorld({ arm: live.arm, paused: true });
			expect((await paused.call("POST", `/nodes/${node.id}/stop`)).status).toBe(
				202
			);
			await paused.nodes.settle();
			const refused = await paused.call("POST", `/nodes/${node.id}/start`);
			expect(refused.status).toBe(503);
			expect(await refused.json()).toMatchObject({
				error: { code: "starts_paused" },
			});
			expect((await Node.findById(node.id).lean())?.status).toBe("stopped");
		}
	);

	itMongo(
		"stop or start from the wrong status is a 409 node_state_conflict",
		async () => {
			const world = azureWorld();
			const node = await world.view(
				await world.request("a1", "idem-life-0003")
			);
			// Still being created.
			const early = await world.call("POST", `/nodes/${node.id}/stop`);
			expect(early.status).toBe(409);
			expect(await early.json()).toMatchObject({
				error: { code: "node_state_conflict" },
			});
			await world.nodes.settle();
			await world.call("DELETE", `/nodes/${node.id}`);
			await world.nodes.settle();
			const late = await world.call("POST", `/nodes/${node.id}/start`);
			expect(late.status).toBe(409);
			expect((await world.call("POST", `/nodes/${node.id}/stop`)).status).toBe(
				409
			);
		}
	);

	itMongo(
		"a failed start leaves the node stopped with its errorCode; a second start succeeds",
		async () => {
			const world = azureWorld();
			const node = await runningNode(world, "idem-life-0004");
			await world.call("POST", `/nodes/${node.id}/stop`);
			await world.nodes.settle();
			world.arm.failWith = (request) =>
				request.path.endsWith("/start")
					? new ArmError(409, "AllocationFailed", "no room for this size")
					: null;
			await world.call("POST", `/nodes/${node.id}/start`);
			await world.nodes.settle();
			const failed = await world.view(
				await world.call("GET", `/nodes/${node.id}`)
			);
			expect(failed).toMatchObject({
				errorCode: "capacity_unavailable",
				status: "stopped",
			});
			world.arm.failWith = null;
			await world.call("POST", `/nodes/${node.id}/start`);
			await world.nodes.settle();
			const running = await world.view(
				await world.call("GET", `/nodes/${node.id}`)
			);
			expect(running).toMatchObject({ errorCode: null, status: "running" });
		}
	);

	itMongo(
		"release of a stopped node deletes everything, the disk too",
		async () => {
			const world = azureWorld();
			const node = await runningNode(world, "idem-life-0005");
			await world.call("POST", `/nodes/${node.id}/stop`);
			await world.nodes.settle();
			await world.call("DELETE", `/nodes/${node.id}`);
			await world.nodes.settle();
			expect(world.arm.resources.size).toBe(0);
			expect((await Node.findById(node.id).lean())?.status).toBe("released");
		}
	);
});

describe("machine-readable failures and deadlines (N-3)", () => {
	test("Azure codes map to errorCode; anything else is internal", () => {
		const cases: [Error, string][] = [
			[new ArmError(409, "QuotaExceeded", "cores"), "quota_exceeded"],
			[
				new ArmError(409, "OperationNotAllowed", "exceeds approved quota"),
				"quota_exceeded",
			],
			[
				new ArmError(409, "OperationNotAllowed", "the disk is attached"),
				"internal",
			],
			[new ArmError(409, "SkuNotAvailable", "no"), "capacity_unavailable"],
			[new ArmError(500, "InternalServerError", "x"), "internal"],
			[new Error("socket hang up"), "internal"],
		];
		for (const [error, code] of cases) {
			expect(nodeFailureOf(error).code).toBe(code as never);
		}
		expect(
			nodeFailureOf(new Error("x".repeat(2000))).message.length
		).toBeLessThanOrEqual(500);
	});

	itMongo(
		"a create refused for quota is failed with quota_exceeded",
		async () => {
			const world = azureWorld();
			world.arm.failWith = (request) =>
				request.path.endsWith("-vm") && request.method === "PUT"
					? new ArmError(
							409,
							"QuotaExceeded",
							"Operation could not be completed"
						)
					: null;
			const node = await runningNode(world, "idem-life-0010");
			const failed = await world.view(
				await world.call("GET", `/nodes/${node.id}`)
			);
			expect(failed).toMatchObject({
				errorCode: "quota_exceeded",
				status: "failed",
			});
		}
	);

	itMongo(
		"the sweep fails a node whose agent never connected within the deadline",
		async () => {
			const api = testNodeApi({ workloadDeadlineMs: 15 * MINUTE });
			const world = azureWorld({ api });
			const node = await runningNode(world, "idem-life-0011");
			const now = Date.now();
			expect(await world.nodes.sweep(new Date(now + 14 * MINUTE))).toBe(0);
			expect(await world.nodes.sweep(new Date(now + 16 * MINUTE))).toBe(1);
			const failed = await world.view(
				await world.call("GET", `/nodes/${node.id}`)
			);
			expect(failed).toMatchObject({
				errorCode: "agent_never_connected",
				status: "failed",
			});
			expect(failed.error).toContain("15 minutes");
		}
	);

	itMongo(
		"the sweep fails a connected node whose workload never became healthy",
		async () => {
			const world = azureWorld();
			const node = await runningNode(world, "idem-life-0012", {
				ports: [],
				workload: testWorkload(),
			});
			await Node.updateOne(
				{ _id: node.id },
				{ $set: { agentConnectedAt: new Date() } }
			);
			const later = new Date(Date.now() + 16 * MINUTE);
			expect(await world.nodes.sweep(later)).toBe(1);
			const failed = await world.view(
				await world.call("GET", `/nodes/${node.id}`)
			);
			expect(failed).toMatchObject({
				errorCode: "workload_unhealthy",
				status: "failed",
			});
			// A healthy workload is never failed by the sweep.
			const healthy = await runningNode(world, "idem-life-0013", {
				ports: [],
				workload: testWorkload(),
			});
			await Node.updateOne(
				{ _id: healthy.id },
				{
					$set: {
						agentConnectedAt: new Date(),
						"workload.healthyAt": new Date(),
					},
				}
			);
			expect(await world.nodes.sweep(later)).toBe(0);
		}
	);

	itMongo(
		"a stop left in flight by a stopped process runs again from the sweep",
		async () => {
			const world = azureWorld();
			const node = await runningNode(world, "idem-life-0014");
			await Node.updateOne({ _id: node.id }, { $set: { status: "stopping" } });
			const now = new Date(Date.now() + STALE_OPERATION_MS + MINUTE);
			expect(await world.nodes.sweep(now)).toBe(1);
			await world.nodes.settle();
			expect((await Node.findById(node.id).lean())?.status).toBe("stopped");
			expect([...world.arm.powerStates.values()]).toEqual(["deallocated"]);
		}
	);
});
