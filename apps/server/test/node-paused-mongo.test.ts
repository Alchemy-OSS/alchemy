import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";

import { STALE_OPERATION_MS } from "../src/nodes/node-operations";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	MINUTE,
	runEveryTimer,
	runningNode,
	startsAndCreates,
	stoppedNode,
	stored,
} from "./helpers/node-guard";
import {
	azureWorld,
	imageAt,
	testNodeApi,
	testWorkload,
} from "./helpers/node-world";

/**
 * `SERVER_STARTS_PAUSED=1` and requested nodes, end to end on the fake
 * ARM. A paused API process (a second world on the same fake Azure and the
 * same database) refuses every create, start and image change with 503
 * `starts_paused`, sends the provider nothing from its sweep or its boot
 * recovery, whatever a stopped process left in flight, and still stops and
 * releases.
 */

const itMongo = registerMongoSuite({ models: [Node, PlatformLock] });

const pausedCode = async (response: Response) => {
	expect(response.status).toBe(503);
	return ((await response.json()) as { error: { code: string } }).error.code;
};

describe("starts paused: the node routes", () => {
	itMongo(
		"create, start and image change answer 503 starts_paused and change nothing; a repeat of an existing key still answers",
		async () => {
			const live = azureWorld();
			const created = await live.request("a1", "idem-pause-0001", {
				ports: [],
				workload: testWorkload(),
			});
			expect(created.status).toBe(201);
			const withWorkload = await live.view(created);
			await live.nodes.settle();
			const stopped = await stoppedNode(live, "idem-pause-0002");
			const paused = azureWorld({ arm: live.arm, paused: true });
			live.arm.calls.length = 0;

			expect(
				await pausedCode(await paused.request("a2", "idem-pause-0003"))
			).toBe("starts_paused");
			expect(await Node.countDocuments()).toBe(2);
			expect(
				await pausedCode(
					await paused.call("POST", `/nodes/${stopped.id}/start`)
				)
			).toBe("starts_paused");
			expect(
				await pausedCode(
					await paused.call("PATCH", `/nodes/${withWorkload.id}`, {
						body: { workload: { image: imageAt("ryu-core", "b") } },
					})
				)
			).toBe("starts_paused");
			await paused.nodes.settle();
			expect((await stored(stopped.id)).status).toBe("stopped");
			expect((await stored(withWorkload.id)).workload).toMatchObject({
				generation: 0,
				image: imageAt("ryu-core", "a"),
			});
			// Not one call reached the provider, the cost guard's read included.
			expect(live.arm.calls).toEqual([]);
			const replay = await paused.request("a1", "idem-pause-0001", {
				ports: [],
				workload: testWorkload(),
			});
			expect(replay.status).toBe(200);
			expect((await paused.view(replay)).id).toBe(withWorkload.id);
		}
	);

	itMongo("stop and release still work while paused", async () => {
		const live = azureWorld();
		const first = await runningNode(live, "idem-pause-0010");
		const second = await runningNode(live, "idem-pause-0011", "a2");
		const paused = azureWorld({ arm: live.arm, paused: true });
		expect((await paused.call("POST", `/nodes/${first.id}/stop`)).status).toBe(
			202
		);
		expect((await paused.call("DELETE", `/nodes/${second.id}`)).status).toBe(
			202
		);
		await paused.nodes.settle();
		expect((await stored(first.id)).status).toBe("stopped");
		expect((await stored(second.id)).status).toBe("released");
		expect([...live.arm.powerStates.values()]).toEqual(["deallocated"]);
		// A stopped node is released while paused too, and nothing is left.
		expect((await paused.call("DELETE", `/nodes/${first.id}`)).status).toBe(
			202
		);
		await paused.nodes.settle();
		expect(live.arm.resources.size).toBe(0);
	});
});

describe("starts paused: the sweep and boot recovery", () => {
	itMongo(
		"a requested node, a stale create and a stale start send the provider nothing while paused, over a month of timers",
		async () => {
			const live = azureWorld({ api: testNodeApi({ maxPerAccount: 10 }) });
			const requested = await runningNode(live, "idem-pause-0020");
			const creating = await runningNode(live, "idem-pause-0021");
			const starting = await stoppedNode(live, "idem-pause-0022");
			// As a stopped API process leaves them: two with nothing in Azure
			// yet, one with its VM deallocated and a start in flight.
			for (const node of [requested, creating]) {
				await live.call("DELETE", `/nodes/${node.id}`);
			}
			await live.nodes.settle();
			expect(live.arm.resources.size).toBe(4);
			await Node.updateOne(
				{ _id: requested.id },
				{ $set: { releasedAt: null, status: "requested" } }
			);
			await Node.updateOne(
				{ _id: creating.id },
				{ $set: { releasedAt: null, status: "provisioning" } }
			);
			await Node.updateOne(
				{ _id: starting.id },
				{ $set: { status: "starting" } }
			);
			live.arm.calls.length = 0;

			const paused = azureWorld({ api: live.api, arm: live.arm, paused: true });
			await runEveryTimer(paused);
			expect(live.arm.calls).toEqual([]);
			expect((await stored(requested.id)).status).toBe("requested");
			expect((await stored(creating.id)).status).toBe("provisioning");
			// The start is given up, not kept for later: the node is stopped.
			expect((await stored(starting.id)).status).toBe("stopped");
			expect([...live.arm.powerStates.values()]).toEqual(["deallocated"]);

			// The pause ends: the two creates the callers asked for run; the
			// start that was given up needs a caller's new start.
			const resumed = azureWorld({ api: live.api, arm: live.arm });
			const later = new Date(Date.now() + STALE_OPERATION_MS + MINUTE);
			expect(await resumed.nodes.resume(later)).toBe(2);
			await resumed.nodes.settle();
			expect((await stored(requested.id)).status).toBe("running");
			expect((await stored(creating.id)).status).toBe("running");
			expect((await stored(starting.id)).status).toBe("stopped");
			expect(
				startsAndCreates(live.arm).filter((line) => line.endsWith("/start"))
			).toEqual([]);
		}
	);
});
