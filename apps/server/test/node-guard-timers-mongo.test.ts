import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";

import { COMPUTE_API_VERSION } from "../src/nodes/azure-resources";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	deleteVm,
	runEveryTimer,
	runningNode,
	STOPPED,
	startsAndCreates,
	stoppedNode,
	stored,
} from "./helpers/node-guard";
import { azureWorld } from "./helpers/node-world";

/**
 * The cost guard's rule (c), end to end on the fake ARM: no sweep, boot
 * recovery or deadline ever starts or creates a VM by itself, whatever the
 * guard did in Azure meanwhile, and stop and release are never refused.
 */

const itMongo = registerMongoSuite({ models: [Node, PlatformLock] });

describe("cost guard: nothing starts a VM by itself", () => {
	itMongo(
		"a deallocated VM is never started by any timer (sweeps and boot recovery over a month)",
		async () => {
			const world = azureWorld();
			const node = await stoppedNode(world, "idem-guard-0020");
			await runEveryTimer(world);
			expect(world.arm.calls).toEqual([]);
			expect([...world.arm.powerStates.values()]).toEqual(["deallocated"]);
			expect((await stored(node.id)).status).toBe("stopped");
		}
	);

	itMongo(
		"a running node whose VM the guard deallocated or deleted is failed by its deadline at most, never restarted or recreated",
		async () => {
			const world = azureWorld();
			const stoppedByGuard = await runningNode(world, "idem-guard-0021");
			const deletedByGuard = await runningNode(world, "idem-guard-0022", "a2");
			// The guard acts in Azure, behind the control plane's back.
			world.arm.groupTags = STOPPED;
			const paths = [...world.arm.resources.keys()].filter((key) =>
				key.endsWith("-vm")
			);
			expect(paths).toHaveLength(2);
			const client = world.arm.client();
			await client.call({
				apiVersion: COMPUTE_API_VERSION,
				method: "POST",
				path: `${paths.find((path) => path.includes(stoppedByGuard.id))}/deallocate`,
			});
			await client.call({
				apiVersion: COMPUTE_API_VERSION,
				method: "DELETE",
				path: paths.find((path) => path.includes(deletedByGuard.id)) as string,
			});
			world.arm.calls.length = 0;
			await runEveryTimer(world);
			world.arm.groupTags = {};
			await runEveryTimer(world);
			expect(world.arm.calls).toEqual([]);
			expect([...world.arm.powerStates.values()]).toEqual(["deallocated"]);
			for (const id of [stoppedByGuard.id, deletedByGuard.id]) {
				expect(await stored(id)).toMatchObject({
					errorCode: "agent_never_connected",
					status: "failed",
				});
			}
		}
	);

	itMongo(
		"a stop that finds its VM gone ends as stopped with resource_gone instead of retrying for ever",
		async () => {
			const world = azureWorld();
			const node = await runningNode(world, "idem-guard-0023");
			await deleteVm(world.arm);
			world.arm.calls.length = 0;
			expect((await world.call("POST", `/nodes/${node.id}/stop`)).status).toBe(
				202
			);
			await world.nodes.settle();
			expect(await stored(node.id)).toMatchObject({
				errorCode: "resource_gone",
				status: "stopped",
			});
			await runEveryTimer(world);
			expect(startsAndCreates(world.arm)).toEqual([]);
			expect(
				world.arm.calls.filter((call) => call.method === "POST")
			).toHaveLength(1);
		}
	);

	itMongo(
		"stop and release are never refused: they work while the tag says stopped",
		async () => {
			const world = azureWorld();
			const first = await runningNode(world, "idem-guard-0024");
			const second = await runningNode(world, "idem-guard-0025", "a2");
			world.arm.groupTags = STOPPED;
			world.arm.calls.length = 0;
			expect((await world.call("POST", `/nodes/${first.id}/stop`)).status).toBe(
				202
			);
			expect((await world.call("DELETE", `/nodes/${second.id}`)).status).toBe(
				202
			);
			await world.nodes.settle();
			expect((await stored(first.id)).status).toBe("stopped");
			expect((await stored(second.id)).status).toBe("released");
			expect(world.arm.log()).not.toContain("GET group");
			expect(world.arm.outOfScope).toEqual([]);
		}
	);
});
