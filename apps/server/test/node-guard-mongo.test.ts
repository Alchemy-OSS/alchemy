import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";

import { ArmError } from "../src/nodes/arm-client";
import { STALE_OPERATION_MS } from "../src/nodes/node-operations";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	deleteVm,
	MINUTE,
	runEveryTimer,
	runningNode,
	STOPPED,
	startsAndCreates,
	stoppedNode,
	stored,
} from "./helpers/node-guard";
import { azureWorld } from "./helpers/node-world";

/**
 * The cost guard through the node API, end to end on the fake ARM: what a
 * caller's create and a caller's start meet. The card is safe only if a
 * create or a start asked while the resource group's guard tag says
 * stopped (or cannot be read) is refused and writes nothing, and a VM or
 * resource group that is gone marks the node and nothing recreates it.
 * What no timer may do is in node-guard-timers-mongo.test.ts.
 */

const itMongo = registerMongoSuite({ models: [Node, PlatformLock] });

describe("cost guard: a caller's create", () => {
	itMongo(
		"tag stopped: POST is a 503 guard_stopped, no node is stored and nothing is written; a repeat of an existing key still answers",
		async () => {
			const world = azureWorld();
			const existing = await runningNode(world, "idem-guard-0001");
			world.arm.groupTags = STOPPED;
			world.arm.calls.length = 0;
			const refused = await world.request("a1", "idem-guard-0002");
			expect(refused.status).toBe(503);
			const body = (await refused.json()) as {
				error: { code: string; message: string };
			};
			expect(body.error.code).toBe("guard_stopped");
			expect(body.error.message).toContain("ryu-guard-state=stopped");
			expect(await Node.countDocuments()).toBe(1);
			expect(world.arm.log()).toEqual(["GET group"]);
			const replay = await world.request("a1", "idem-guard-0001");
			expect(replay.status).toBe(200);
			expect((await world.view(replay)).id).toBe(existing.id);
			expect(world.arm.log()).toEqual(["GET group"]);
		}
	);

	itMongo(
		"the resource group read fails (500) or the group is gone (404): 503 guard_stopped, nothing stored or written",
		async () => {
			const broken = azureWorld();
			broken.arm.failWith = (request) =>
				request.method === "GET" && request.path.endsWith("/alchemy-nodes")
					? new ArmError(500, "InternalServerError", "try later")
					: null;
			const failed = await broken.request("a1", "idem-guard-0003");
			expect(failed.status).toBe(503);
			expect(await failed.json()).toMatchObject({
				error: { code: "guard_stopped" },
			});
			expect(broken.arm.writes()).toEqual([]);

			const gone = azureWorld();
			gone.arm.groupExists = false;
			const missing = await gone.request("a1", "idem-guard-0004");
			expect(missing.status).toBe(503);
			const body = (await missing.json()) as {
				error: { code: string; message: string };
			};
			expect(body.error.code).toBe("guard_stopped");
			expect(body.error.message).toContain("does not exist");
			expect(gone.arm.writes()).toEqual([]);
			expect(await Node.countDocuments()).toBe(0);
		}
	);

	itMongo(
		"the guard closes after the request was accepted: the node fails with guard_stopped, no VM exists and no timer ever creates it",
		async () => {
			const world = azureWorld();
			const response = await world.request("a1", "idem-guard-0005");
			expect(response.status).toBe(201);
			// The request's early check passed; the driver's own check does not.
			world.arm.groupTags = STOPPED;
			const { id } = await world.view(response);
			await world.nodes.settle();
			const failed = await world.view(await world.call("GET", `/nodes/${id}`));
			expect(failed).toMatchObject({
				errorCode: "guard_stopped",
				status: "failed",
			});
			expect(failed.error).toContain("ryu-guard-state=stopped");
			expect(world.arm.resources.size).toBe(0);
			world.arm.groupTags = {};
			await runEveryTimer(world);
			expect(world.arm.writes()).toEqual([]);
			expect((await stored(id)).status).toBe("failed");
		}
	);

	itMongo(
		"boot recovery of a requested node and a stale create both meet the guard: failed, nothing written, never tried again",
		async () => {
			const world = azureWorld();
			const first = await world.view(
				await world.request("a1", "idem-guard-0006")
			);
			const second = await world.view(
				await world.request("a2", "idem-guard-0007")
			);
			await world.nodes.settle();
			// As a stopped API process leaves them, with nothing in Azure.
			await world.call("DELETE", `/nodes/${first.id}`);
			await world.call("DELETE", `/nodes/${second.id}`);
			await world.nodes.settle();
			expect(world.arm.resources.size).toBe(0);
			await Node.updateOne(
				{ _id: first.id },
				{ $set: { status: "requested" } }
			);
			await Node.updateOne(
				{ _id: second.id },
				{ $set: { status: "provisioning" } }
			);
			world.arm.groupTags = STOPPED;
			world.arm.calls.length = 0;
			const later = new Date(Date.now() + STALE_OPERATION_MS + MINUTE);
			expect(await world.nodes.resume(later)).toBe(2);
			await world.nodes.settle();
			for (const id of [first.id, second.id]) {
				expect(await stored(id)).toMatchObject({
					errorCode: "guard_stopped",
					status: "failed",
				});
			}
			expect(world.arm.writes()).toEqual([]);
			world.arm.groupTags = {};
			await runEveryTimer(world);
			expect(world.arm.writes()).toEqual([]);
		}
	);

	itMongo(
		"a stale create whose resource group is gone stops for good: failed with resource_gone",
		async () => {
			const world = azureWorld();
			const node = await world.view(
				await world.request("a1", "idem-guard-0008")
			);
			await world.nodes.settle();
			await Node.updateOne(
				{ _id: node.id },
				{ $set: { status: "provisioning" } }
			);
			world.arm.groupExists = false;
			world.arm.calls.length = 0;
			await world.nodes.sweep(
				new Date(Date.now() + STALE_OPERATION_MS + MINUTE)
			);
			await world.nodes.settle();
			expect(await stored(node.id)).toMatchObject({
				errorCode: "resource_gone",
				status: "failed",
			});
			await runEveryTimer(world);
			expect(world.arm.writes()).toEqual([]);
			expect(world.arm.log().every((line) => line === "GET group")).toBe(true);
		}
	);
});

describe("cost guard: a caller's start", () => {
	itMongo(
		"tag stopped: start is a 503 guard_stopped, the node stays stopped with the reason, the VM stays deallocated",
		async () => {
			const world = azureWorld();
			const node = await stoppedNode(world, "idem-guard-0010");
			world.arm.groupTags = STOPPED;
			const refused = await world.call("POST", `/nodes/${node.id}/start`);
			expect(refused.status).toBe(503);
			expect(await refused.json()).toMatchObject({
				error: { code: "guard_stopped" },
			});
			await world.nodes.settle();
			expect(world.arm.log()).toEqual(["GET group"]);
			expect(await stored(node.id)).toMatchObject({
				agentTokenHash: null,
				errorCode: "guard_stopped",
				status: "stopped",
			});
			expect([...world.arm.powerStates.values()]).toEqual(["deallocated"]);
			// The guard opens again: the same call starts the node.
			world.arm.groupTags = { "ryu-guard-state": "running" };
			expect((await world.call("POST", `/nodes/${node.id}/start`)).status).toBe(
				202
			);
			await world.nodes.settle();
			expect(await stored(node.id)).toMatchObject({
				error: null,
				errorCode: null,
				status: "running",
			});
		}
	);

	itMongo(
		"the VM is gone (404 on start): the node goes back to stopped with resource_gone and nothing is created",
		async () => {
			const world = azureWorld();
			const node = await stoppedNode(world, "idem-guard-0011");
			await deleteVm(world.arm);
			expect(world.arm.resources.size).toBe(0);
			world.arm.calls.length = 0;
			const accepted = await world.call("POST", `/nodes/${node.id}/start`);
			expect(accepted.status).toBe(202);
			await world.nodes.settle();
			const after = await world.view(
				await world.call("GET", `/nodes/${node.id}`)
			);
			expect(after).toMatchObject({
				errorCode: "resource_gone",
				status: "stopped",
			});
			expect(after.error).toContain("no longer exists in Azure");
			expect(world.arm.calls.some((call) => call.method === "PUT")).toBe(false);
			expect(world.arm.resources.size).toBe(0);
			await runEveryTimer(world);
			expect(startsAndCreates(world.arm)).toEqual([]);
			// Only the caller ends it: a release cleans up and frees its place.
			await world.call("DELETE", `/nodes/${node.id}`);
			await world.nodes.settle();
			expect((await stored(node.id)).status).toBe("released");
		}
	);

	itMongo(
		"the resource group is gone: start is refused, the node says resource_gone, release still completes",
		async () => {
			const world = azureWorld();
			const node = await stoppedNode(world, "idem-guard-0012");
			world.arm.groupExists = false;
			const refused = await world.call("POST", `/nodes/${node.id}/start`);
			expect(refused.status).toBe(503);
			expect(await stored(node.id)).toMatchObject({
				errorCode: "resource_gone",
				status: "stopped",
			});
			expect(world.arm.writes()).toEqual([]);
			expect((await world.call("DELETE", `/nodes/${node.id}`)).status).toBe(
				202
			);
			await world.nodes.settle();
			expect((await stored(node.id)).status).toBe("released");
		}
	);

	itMongo(
		"a sweep over a stale start under a stopped tag starts nothing: the node is stopped again, for good",
		async () => {
			const world = azureWorld();
			const node = await stoppedNode(world, "idem-guard-0013");
			// A start a stopped API process left in flight.
			await Node.updateOne({ _id: node.id }, { $set: { status: "starting" } });
			world.arm.groupTags = STOPPED;
			const later = new Date(Date.now() + STALE_OPERATION_MS + MINUTE);
			expect(await world.nodes.sweep(later)).toBe(1);
			await world.nodes.settle();
			expect(await stored(node.id)).toMatchObject({
				agentTokenHash: null,
				errorCode: "guard_stopped",
				status: "stopped",
			});
			expect(world.arm.log()).toEqual(["GET group"]);
			expect([...world.arm.powerStates.values()]).toEqual(["deallocated"]);
			// Nothing is left for a later sweep or boot, with the tag gone too.
			world.arm.groupTags = {};
			await runEveryTimer(world);
			expect(startsAndCreates(world.arm)).toEqual([]);
			expect([...world.arm.powerStates.values()]).toEqual(["deallocated"]);
		}
	);
});
