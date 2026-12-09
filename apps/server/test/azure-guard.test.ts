import { describe, expect, test } from "bun:test";

import {
	type ArmClient,
	ArmError,
	type ArmRequest,
} from "../src/nodes/arm-client";
import { RESOURCE_GROUP_API_VERSION } from "../src/nodes/azure-guard";
import { azureNames, COMPUTE_API_VERSION } from "../src/nodes/azure-resources";
import { inAzureGroup, scopedArmClient } from "../src/nodes/azure-scope";
import { AzureVms } from "../src/nodes/azure-vm";
import type { NodeSpec } from "../src/nodes/node-spec";
import { ProviderRefusal } from "../src/nodes/provider-refusal";
import {
	FakeArm,
	nodeNsgAzureConfig,
	TEST_GROUP,
	TEST_SUBSCRIPTION,
	testAzureConfig,
} from "./helpers/fake-arm";

/**
 * The cost guard and the resource group scope of the Azure driver, on the
 * fake ARM (the real ARM client on top). The guard's contract: (a) a
 * create, a start and a restart read the resource group first and send
 * nothing while its tag says stopped, (b) a 404 on the resource group or
 * on a VM is "removed outside Alchemy" and nothing is recreated, (c) any
 * answer but a clean 200 refuses. Stop, deallocate and delete never ask.
 */

const SPEC: NodeSpec = {
	id: "65f0000000000000000000cc",
	kind: "ryu_node",
	ports: [],
	publicIp: true,
	size: "Standard_B2ats_v2",
	sources: [],
	tags: {},
};
const BOOT = { customData: "#!/bin/bash\n", userData: "AGENT_TOKEN=t1\n" };
const GROUP = `/subscriptions/${TEST_SUBSCRIPTION}/resourceGroups/${TEST_GROUP}`;
const VM = azureNames(SPEC).vm;

const world = (config = testAzureConfig()) => {
	const arm = new FakeArm(config);
	return { arm, config, vms: new AzureVms(arm.client(), config) };
};

/** A world with one deallocated VM and an empty call log. */
const stoppedVm = async (config = testAzureConfig()) => {
	const made = world(config);
	await made.vms.create(SPEC, BOOT);
	await made.vms.deallocate(SPEC);
	made.arm.calls.length = 0;
	return made;
};

/** The refusal a promise rejects with (fails the test when it resolves). */
const refusal = async (work: Promise<unknown>): Promise<ProviderRefusal> => {
	const error = await work.then(
		() => null,
		(caught: unknown) => caught
	);
	if (!(error instanceof ProviderRefusal)) {
		throw new Error(`expected a ProviderRefusal, got ${String(error)}`);
	}
	return error;
};

const GROUP_READ = { method: "GET", path: GROUP };

describe("cost guard: the tag", () => {
	test("tag stopped refuses a create: one read of the resource group, nothing sent after it", async () => {
		const { arm, vms } = world();
		arm.groupTags = { "ryu-guard-state": "stopped" };
		const error = await refusal(vms.create(SPEC, BOOT));
		expect(error.code).toBe("guard_stopped");
		expect(error.message).toContain("ryu-guard-state=stopped");
		expect(arm.calls).toEqual([
			expect.objectContaining({
				...GROUP_READ,
				apiVersion: RESOURCE_GROUP_API_VERSION,
			}),
		]);
		expect(arm.resources.size).toBe(0);
	});

	test("tag stopped refuses a start and a restart: no PATCH and no POST after the read", async () => {
		const { arm, vms } = await stoppedVm();
		arm.groupTags = { "ryu-guard-state": "stopped" };
		for (const work of [
			() => vms.start(SPEC, { userData: "AGENT_TOKEN=t2\n" }),
			() => vms.start(SPEC),
			() => vms.restart(SPEC, { userData: "AGENT_TOKEN=t2\n" }),
			() => vms.restart(SPEC),
			() => vms.assertGuardOpen("start a VM"),
		]) {
			expect((await refusal(work())).code).toBe("guard_stopped");
		}
		expect(arm.log()).toEqual(new Array(5).fill("GET group"));
		expect(await vms.powerState(SPEC)).toBe("deallocated");
		const vm = arm.resource("-vm")?.properties as { userData: string };
		expect(Buffer.from(vm.userData, "base64").toString()).toBe(BOOT.userData);
	});

	test("the value is compared trimmed and without case, the tag name without case; any other value is open", async () => {
		const stopped: Record<string, string>[] = [
			{ "ryu-guard-state": " Stopped " },
			{ "RYU-Guard-State": "STOPPED" },
		];
		for (const tags of stopped) {
			const { arm, vms } = world();
			arm.groupTags = tags;
			expect((await refusal(vms.create(SPEC, BOOT))).code).toBe(
				"guard_stopped"
			);
			expect(arm.writes()).toEqual([]);
		}
		const open: Record<string, string>[] = [
			{},
			{ "ryu-guard-state": "running" },
			{ "ryu-guard-state": "" },
			{ "other-tag": "stopped" },
		];
		for (const tags of open) {
			const { arm, vms } = world();
			arm.groupTags = tags;
			await vms.create(SPEC, BOOT);
			expect(arm.resource("-vm")).toBeDefined();
		}
	});

	test("AZURE_GUARD_TAG names another tag", async () => {
		const { arm, vms } = world(testAzureConfig({ guardTag: "budget-state" }));
		arm.groupTags = { "ryu-guard-state": "stopped" };
		await vms.create(SPEC, BOOT);
		await vms.deallocate(SPEC);
		arm.groupTags = { "budget-state": "stopped" };
		const error = await refusal(vms.start(SPEC));
		expect(error.message).toContain("budget-state=stopped");
		expect(await vms.powerState(SPEC)).toBe("deallocated");
	});

	test("stop, deallocate and delete never ask the guard and work while it says stopped", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		arm.groupTags = { "ryu-guard-state": "stopped" };
		arm.calls.length = 0;
		await vms.stop(SPEC);
		await vms.deallocate(SPEC);
		expect(await vms.powerState(SPEC)).toBe("deallocated");
		await vms.delete(SPEC);
		expect(arm.resources.size).toBe(0);
		expect(arm.log()).not.toContain("GET group");
	});
});

describe("cost guard: fail closed", () => {
	const failGroupRead = (arm: FakeArm, error: Error) => {
		arm.failWith = (request) =>
			request.method === "GET" && request.path === GROUP ? error : null;
	};

	test("a 500 on the resource group read refuses create and start (after the client's retries), nothing written", async () => {
		const { arm, vms } = await stoppedVm();
		failGroupRead(arm, new ArmError(500, "InternalServerError", "try later"));
		const created = await refusal(
			vms.create({ ...SPEC, id: "65f0000000000000000000dd" }, BOOT)
		);
		expect(created.code).toBe("guard_stopped");
		expect(created.message).toContain("could not be read");
		expect((await refusal(vms.start(SPEC))).code).toBe("guard_stopped");
		expect(arm.writes()).toEqual([]);
		expect(arm.log().every((line) => line === "GET group")).toBe(true);
		expect(await vms.powerState(SPEC)).toBe("deallocated");
	});

	test("a 403, a 429 that never ends and an empty 200 refuse too", async () => {
		for (const error of [
			new ArmError(403, "AuthorizationFailed", "no"),
			new ArmError(429, "TooManyRequests", "slow down"),
		]) {
			const { arm, vms } = world();
			failGroupRead(arm, error);
			expect((await refusal(vms.create(SPEC, BOOT))).code).toBe(
				"guard_stopped"
			);
			expect(arm.writes()).toEqual([]);
		}
		// A 200 without a body is not a clean read.
		const calls: ArmRequest[] = [];
		const empty: ArmClient = {
			call: (request) => {
				calls.push(request);
				return Promise.resolve(null);
			},
		};
		const vms = new AzureVms(empty, testAzureConfig());
		expect((await refusal(vms.create(SPEC, BOOT))).code).toBe("guard_stopped");
		expect(calls.map((call) => call.method)).toEqual(["GET"]);
	});

	test("a sign-in failure refuses, and the client secret is not in the message", async () => {
		const { arm, config, vms } = world();
		arm.tokenFailure = { body: { error: "invalid_client" }, status: 401 };
		const error = await refusal(vms.create(SPEC, BOOT));
		expect(error.code).toBe("guard_stopped");
		expect(error.message).not.toContain(config.clientSecret);
		expect(arm.calls).toEqual([]);
	});

	test("the guard closes between the network resources and the VM: no VM is written and what the create made is removed", async () => {
		const { arm, vms } = world(nodeNsgAzureConfig());
		arm.failWith = (request) => {
			if (request.method === "PUT" && request.path.endsWith("-nic")) {
				arm.groupTags = { "ryu-guard-state": "stopped" };
			}
			return null;
		};
		expect((await refusal(vms.create(SPEC, BOOT))).code).toBe("guard_stopped");
		expect(arm.log()).not.toContain(`PUT vm ${VM}`);
		expect([...arm.resources.keys()]).toEqual([]);
	});

	test("the same refusal on a resumed create leaves the VM of the earlier attempt alone", async () => {
		const { arm, vms } = world();
		await vms.create(SPEC, BOOT);
		arm.calls.length = 0;
		arm.failWith = (request) => {
			if (request.method === "PUT" && request.path.endsWith("-nic")) {
				arm.groupTags = { "ryu-guard-state": "stopped" };
			}
			return null;
		};
		expect((await refusal(vms.create(SPEC, BOOT))).code).toBe("guard_stopped");
		expect(arm.log()).not.toContain(`PUT vm ${VM}`);
		expect(arm.calls.some((call) => call.method === "DELETE")).toBe(false);
		expect(arm.resources.size).toBe(4);
	});

	test("the guard closes between the new agent env and the start: no start is sent", async () => {
		const { arm, vms } = await stoppedVm();
		arm.failWith = (request) => {
			if (request.method === "PATCH") {
				arm.groupTags = { "ryu-guard-state": "stopped" };
			}
			return null;
		};
		expect(
			(await refusal(vms.start(SPEC, { userData: "AGENT_TOKEN=t2\n" }))).code
		).toBe("guard_stopped");
		expect(arm.calls.some((call) => call.method === "POST")).toBe(false);
		expect(await vms.powerState(SPEC)).toBe("deallocated");
	});
});

describe("cost guard: 404 means removed outside Alchemy", () => {
	test("a resource group that is gone refuses create and start with resource_gone; nothing is written", async () => {
		const { arm, vms } = await stoppedVm();
		arm.groupExists = false;
		const created = await refusal(vms.create(SPEC, BOOT));
		expect(created.code).toBe("resource_gone");
		expect(created.message).toContain(TEST_GROUP);
		expect((await refusal(vms.start(SPEC))).code).toBe("resource_gone");
		expect((await refusal(vms.restart(SPEC))).code).toBe("resource_gone");
		expect(arm.log()).toEqual(["GET group", "GET group", "GET group"]);
	});

	test("a VM that is gone: start, restart, deallocate, stop and a new agent env answer resource_gone; no create follows", async () => {
		const { arm, vms } = await stoppedVm();
		const path = [...arm.resources.keys()].find((key) => key.endsWith("-vm"));
		await arm.client().call({
			apiVersion: COMPUTE_API_VERSION,
			method: "DELETE",
			path: path as string,
		});
		arm.calls.length = 0;
		for (const work of [
			() => vms.start(SPEC, { userData: "AGENT_TOKEN=t2\n" }),
			() => vms.start(SPEC),
			() => vms.restart(SPEC),
			() => vms.deallocate(SPEC),
			() => vms.stop(SPEC),
			() => vms.setUserData(SPEC, "AGENT_TOKEN=t2\n"),
		]) {
			const error = await refusal(work());
			expect(error.code).toBe("resource_gone");
			expect(error.message).toContain(VM);
		}
		expect(arm.calls.some((call) => call.method === "PUT")).toBe(false);
		expect(arm.resources.size).toBe(0);
		// Reads answer "not there" instead of throwing.
		expect(await vms.exists(SPEC)).toBe(false);
		expect(await vms.powerState(SPEC)).toBeNull();
	});

	test("the resource group goes away in the middle of a create: resource_gone, not a failure to retry", async () => {
		const { arm, vms } = world();
		arm.failWith = (request) => {
			if (request.method === "PUT" && request.path.endsWith("-ip")) {
				arm.groupExists = false;
				return new ArmError(404, "ResourceGroupNotFound", "gone");
			}
			return null;
		};
		expect((await refusal(vms.create(SPEC, BOOT))).code).toBe("resource_gone");
		// A delete in a missing resource group is a no-op, not an error.
		await vms.delete(SPEC);
	});
});

describe("resource group scope", () => {
	test("every call of a whole lifecycle, in both NSG modes, stays inside the resource group", async () => {
		for (const config of [testAzureConfig(), nodeNsgAzureConfig()]) {
			const { arm, vms } = world(config);
			arm.asyncOperations = true;
			await vms.create(SPEC, BOOT);
			await vms.ensureNsg(SPEC);
			await vms.exists(SPEC);
			await vms.powerState(SPEC);
			await vms.publicIpv4(SPEC);
			await vms.stop(SPEC);
			await vms.deallocate(SPEC);
			await vms.start(SPEC, { userData: "AGENT_TOKEN=t2\n" });
			await vms.restart(SPEC, { userData: "AGENT_TOKEN=t3\n" });
			await vms.delete(SPEC);
			expect(arm.calls.length).toBeGreaterThan(15);
			expect(arm.outOfScope).toEqual([]);
			for (const call of arm.calls) {
				expect(call.path === GROUP || call.path.startsWith(`${GROUP}/`)).toBe(
					true
				);
				// The group itself is only ever read: never created, tagged or deleted.
				if (call.path === GROUP) {
					expect(call.method).toBe("GET");
				}
			}
		}
	});

	test("the fake answers 403 to anything above the group and records it", async () => {
		const { arm } = world();
		const client = arm.client();
		const outside: ArmRequest[] = [
			{
				apiVersion: "2021-07-01",
				method: "GET",
				path: `/subscriptions/${TEST_SUBSCRIPTION}/providers/Microsoft.Compute/skus`,
			},
			{
				apiVersion: "2021-04-01",
				method: "GET",
				path: `/subscriptions/${TEST_SUBSCRIPTION}/resourcegroups`,
			},
			{
				apiVersion: "2021-04-01",
				body: { location: "southeastasia" },
				method: "PUT",
				path: GROUP,
			},
			{ apiVersion: "2021-04-01", method: "DELETE", path: GROUP },
			{
				apiVersion: COMPUTE_API_VERSION,
				method: "GET",
				path: `/subscriptions/${TEST_SUBSCRIPTION}/resourceGroups/another-group/providers/Microsoft.Compute/virtualMachines/x`,
			},
		];
		for (const request of outside) {
			await expect(client.call(request)).rejects.toThrow("AuthorizationFailed");
		}
		expect(arm.outOfScope).toHaveLength(outside.length);
	});

	test("the driver's client refuses a path outside the group before it is sent", async () => {
		const sent: ArmRequest[] = [];
		const inner: ArmClient = {
			call: (request) => {
				sent.push(request);
				return Promise.resolve(null);
			},
		};
		const scoped = scopedArmClient(inner, GROUP);
		for (const path of [
			`/subscriptions/${TEST_SUBSCRIPTION}`,
			`/subscriptions/${TEST_SUBSCRIPTION}/providers/Microsoft.Compute/skus`,
			`${GROUP}-other/providers/Microsoft.Compute/virtualMachines/x`,
			`${GROUP}/../other/providers/Microsoft.Compute/virtualMachines/x`,
			"/providers/Microsoft.Resources/tenants",
		]) {
			await expect(
				scoped.call({ apiVersion: "2021-04-01", method: "GET", path })
			).rejects.toThrow("OutsideResourceGroup");
			expect(inAzureGroup(path, GROUP)).toBe(false);
		}
		expect(sent).toEqual([]);
		await scoped.call({
			apiVersion: "2021-04-01",
			method: "GET",
			path: `${GROUP}/providers/Microsoft.Compute/virtualMachines/x`,
		});
		await scoped.call({
			apiVersion: "2021-04-01",
			method: "GET",
			path: GROUP,
		});
		expect(sent).toHaveLength(2);
	});
});
