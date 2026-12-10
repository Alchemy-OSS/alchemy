import { describe, expect, test } from "bun:test";

import { ProviderRefusal } from "../src/nodes/provider-refusal";
import { LIVE_TEST_SIZE, runLiveNode } from "./helpers/azure-live-run";
import {
	FakeArm,
	nodeNsgAzureConfig,
	testAzureConfig,
} from "./helpers/fake-arm";

/**
 * The steps of the real Azure run (`bun run live:azure`,
 * azure-live.live.ts) against the fake ARM: the script itself is proven
 * here, so the day it runs against Azure only Azure is new. It must do
 * create, running, deallocate, start and release, find nothing left, stay
 * inside the resource group, obey the cost guard and use the cheapest
 * allowed size.
 */

const FAST = { intervalMs: 1, timeoutMs: 1000 };
/** The path of a node's network security group; group 1 is the node id. */
const NSG_PATH = /alch-ryu-([0-9a-f]+)-nsg$/;

const world = (config = testAzureConfig()) => {
	const arm = new FakeArm(config);
	const lines: string[] = [];
	const run = (size?: string) =>
		runLiveNode({
			arm: arm.client(),
			config,
			listWait: FAST,
			log: (line) => lines.push(line),
			size,
		});
	return { arm, lines, run };
};

describe("the real Azure run, on the fake ARM", () => {
	test("create, running, deallocate, start, release, nothing left; only calls inside the resource group", async () => {
		const { arm, lines, run } = world();
		const id = await run();
		const vm = `alch-ryu-${id}-vm`;
		expect(arm.writes()).toEqual([
			`PUT ip alch-ryu-${id}-ip`,
			`PUT nic alch-ryu-${id}-nic`,
			`PUT vm ${vm}`,
			`POST vm ${vm}/deallocate`,
			`PATCH vm ${vm}`,
			`POST vm ${vm}/start`,
			`DELETE vm ${vm}`,
			`DELETE nic alch-ryu-${id}-nic`,
			`DELETE disk alch-ryu-${id}-osdisk`,
			`DELETE ip alch-ryu-${id}-ip`,
			`DELETE nsg alch-ryu-${id}-nsg`,
		]);
		expect(arm.resources.size).toBe(0);
		expect(arm.outOfScope).toEqual([]);
		// The guard is read before the create, before the VM and before the start.
		expect(arm.log().filter((line) => line === "GET group").length).toBe(5);
		const created = arm.calls.find(
			(call) => call.method === "PUT" && call.path.endsWith(vm)
		)?.body as { properties: { hardwareProfile: { vmSize: string } } };
		expect(created.properties.hardwareProfile.vmSize).toBe(LIVE_TEST_SIZE);
		expect(LIVE_TEST_SIZE).toBe("Standard_B2ats_v2");
		expect(lines.at(-1)).toContain("PASSED");
		expect(lines.join("\n")).not.toContain("20.40.60.80");
	});

	test("with a node NSG (AZURE_NODE_NSG=node) the NSG is made and removed too", async () => {
		const { arm, run } = world(nodeNsgAzureConfig());
		const id = await run();
		expect(arm.writes()).toContain(`PUT nsg alch-ryu-${id}-nsg`);
		expect(arm.resources.size).toBe(0);
	});

	test("the cost guard stopped: the run is refused and nothing is written", async () => {
		const { arm, lines, run } = world();
		arm.groupTags = { "ryu-guard-state": "stopped" };
		const error = await run().catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ProviderRefusal);
		expect(arm.writes()).toEqual([]);
		expect(lines.join("\n")).not.toContain("PASSED");
	});

	test("a size the config does not allow is refused before any call", async () => {
		const { arm, run } = world(
			testAzureConfig({ sizes: ["Standard_B2s"], vmSize: "Standard_B2s" })
		);
		await expect(run()).rejects.toThrow("Standard_B2ats_v2 is not allowed");
		expect(arm.calls).toEqual([]);
		await run("Standard_B2s");
		expect(arm.resources.size).toBe(0);
	});

	test("a delete Azure refuses fails the run", async () => {
		const { arm, lines, run } = world();
		arm.failWith = (request) =>
			request.method === "DELETE" ? new Error("delete refused") : null;
		await expect(run()).rejects.toThrow("delete refused");
		expect(arm.resources.size).toBeGreaterThan(0);
		expect(lines.join("\n")).not.toContain("PASSED");
	});

	test("a resource of the node left in the group's list fails the run", async () => {
		const { arm, lines, run } = world();
		// Something tagged with the node's id that no delete of the node names.
		arm.failWith = (request) => {
			const nsg = NSG_PATH.exec(request.path);
			if (request.method === "DELETE" && nsg) {
				arm.resources.set(`${request.path}-extra`, {
					tags: { "alchemy-node-id": nsg[1] as string },
				});
			}
			return null;
		};
		await expect(run()).rejects.toThrow(
			"no resource of the node left in the group"
		);
		expect(lines.join("\n")).not.toContain("PASSED");
	});
});
