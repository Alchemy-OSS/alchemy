import { expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";

import { COMPUTE_API_VERSION } from "../../src/nodes/azure-resources";
import { STALE_OPERATION_MS } from "../../src/nodes/node-operations";
import type { FakeArm } from "./fake-arm";
import type { azureWorld } from "./node-world";

/**
 * What the cost guard tests share (node-guard-*.test.ts, node-caps): nodes
 * brought to a known state through the API, every timer run over a month,
 * and the calls that could begin a compute charge.
 */

export const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The resource group tags of a guard that has stopped spending. */
export const STOPPED = { "ryu-guard-state": "stopped" };

export type World = ReturnType<typeof azureWorld>;

/** The node as stored; throws when it is not there. */
export const stored = async (id: string) => {
	const node = await Node.findById(id).lean();
	if (!node) {
		throw new Error(`node ${id} not found`);
	}
	return node;
};

/** A running node of `world` (created and settled). */
export async function runningNode(world: World, idem: string, account = "a1") {
	const response = await world.request(account, idem);
	expect(response.status).toBe(201);
	const node = await world.view(response);
	await world.nodes.settle();
	expect((await stored(node.id)).status).toBe("running");
	return node;
}

/** A stopped node (its VM deallocated), with the call log emptied. */
export async function stoppedNode(world: World, idem: string) {
	const node = await runningNode(world, idem);
	expect((await world.call("POST", `/nodes/${node.id}/stop`)).status).toBe(202);
	await world.nodes.settle();
	expect((await stored(node.id)).status).toBe("stopped");
	world.arm.calls.length = 0;
	return node;
}

/** Everything a timer could do, over a month: boot recovery and sweeps. */
export async function runEveryTimer(world: World) {
	const start = Date.now();
	for (const ahead of [
		MINUTE,
		16 * MINUTE,
		STALE_OPERATION_MS + MINUTE,
		2 * STALE_OPERATION_MS + MINUTE,
		DAY,
		30 * DAY,
	]) {
		const now = new Date(start + ahead);
		await world.nodes.sweep(now);
		await world.nodes.settle();
		await world.nodes.resume(now);
		await world.nodes.settle();
	}
}

/** Calls that start or create a VM (a compute charge can only begin here). */
export const startsAndCreates = (arm: FakeArm) =>
	arm
		.log()
		.filter(
			(line) =>
				line.startsWith("PUT") ||
				line.endsWith("/start") ||
				line.endsWith("/restart")
		);

/** Remove the node's VM in Azure, behind the control plane's back. */
export const deleteVm = async (arm: FakeArm) => {
	const path = [...arm.resources.keys()].find((key) => key.endsWith("-vm"));
	await arm.client().call({
		apiVersion: COMPUTE_API_VERSION,
		method: "DELETE",
		path: path as string,
	});
};
