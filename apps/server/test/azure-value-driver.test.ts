import { describe, expect, test } from "bun:test";
import type { GameServerValueCapacity } from "@alchemy/db/models/game-server.model";
import type { ProvisionAction } from "@alchemy/shared/api";

import { ArmError } from "../src/nodes/arm-client";
import { azureNames } from "../src/nodes/azure-resources";
import { AzureVms } from "../src/nodes/azure-vm";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import type {
	DriverContext,
	DriverServer,
} from "../src/provisioner/drivers/types";
import type { ValueEventKind } from "../src/services/value-capacity";
import { FakeArm, nodeNsgAzureConfig } from "./helpers/fake-arm";

/**
 * Issue #99: a Value server on the Azure driver, with Azure faked at the
 * HTTP boundary. Its VM is a Spot VM of the stored size; when Azure refuses
 * Spot (no capacity, quota, policy) the server runs on regular capacity
 * instead, the refusal is recorded so Value pauses there, and the server's
 * record says regular from then on. A Spot VM whose record says regular is
 * moved with its disk and address kept.
 */

const SERVER_ID = "65f0000000000000000000bd";
const SPOT_SIZE = "Standard_D2als_v6";
const REGULAR_SIZE = "Standard_B2als_v2";
const names = azureNames({ id: SERVER_ID, kind: "game_server" });

const spotRecord = (): GameServerValueCapacity => ({
	evictedAt: null,
	evictions: 0,
	size: SPOT_SIZE,
	source: "azure-spot",
});

const world = () => {
	const config = nodeNsgAzureConfig();
	const arm = new FakeArm(config);
	const recorded: [string, string, ValueEventKind][] = [];
	const vms = new AzureVms(arm.client(), config);
	const driver = new AzureDriver({
		agentConnectTimeoutMs: 1000,
		azure: config,
		controlPlaneUrl: "https://api.example.com",
		sshKeys: null,
		startsPaused: false,
		value: {
			record: (region, size, kind) => {
				recorded.push([region, size, kind]);
				return Promise.resolve();
			},
		},
		vms,
	});
	// The server record, with the driver's updates applied as the queue does.
	const server = {
		_id: { toString: () => SERVER_ID },
		capacityTier: "value",
		extraPorts: [],
		gameId: "minecraft-java",
		location: "southeastasia",
		planId: "spark",
		sftpEnabled: false,
		slug: "castle",
		trial: false,
		valueCapacity: spotRecord(),
	} as unknown as DriverServer;
	const lines: string[] = [];
	const updates: Record<string, unknown>[] = [];
	const ctx = (action: ProvisionAction): DriverContext => ({
		action,
		agentToken: `tok_${action}_0123456789`,
		log: (line) => lines.push(line),
		scope: null,
		server,
		signal: new AbortController().signal,
		updateServer: (patch) => {
			updates.push(patch as Record<string, unknown>);
			Object.assign(server, patch);
			return Promise.resolve();
		},
		waitForAgent: () => Promise.resolve(true),
	});
	const vm = () =>
		arm.resource(`/${names.vm}`)?.properties as Record<string, any> | undefined;
	const spec = { id: SERVER_ID, kind: "game_server" as const };
	return { arm, ctx, driver, lines, recorded, server, spec, updates, vm, vms };
};

const refuse = (code: string) => new ArmError(409, code, `${code}: refused`);

describe("AzureDriver, Value servers (issue #99)", () => {
	test("a deploy creates a Spot VM of the stored size in the server's region", async () => {
		const { arm, ctx, driver, lines, recorded, vm } = world();
		expect(await driver.run(ctx("deploy"))).toEqual({ ipv4: "20.40.60.80" });
		expect(vm()?.priority).toBe("Spot");
		expect(vm()?.evictionPolicy).toBe("Deallocate");
		expect(vm()?.hardwareProfile).toEqual({ vmSize: SPOT_SIZE });
		expect(arm.resource(`/${names.vm}`)?.location).toBe("southeastasia");
		expect(lines.some((line) => line.includes("on spare capacity"))).toBe(true);
		expect(recorded).toEqual([]);
	});

	test("Azure refuses the Spot VM: the server is made on regular capacity and the refusal recorded", async () => {
		const { arm, ctx, driver, lines, recorded, server, vm } = world();
		arm.failWith = (request) =>
			request.method === "PUT" &&
			request.path.endsWith(`/${names.vm}`) &&
			(request.body as { properties?: { priority?: string } })?.properties
				?.priority === "Spot"
				? refuse("SkuNotAvailable")
				: null;
		expect(await driver.run(ctx("deploy"))).toEqual({ ipv4: "20.40.60.80" });
		expect(vm()?.priority).toBeUndefined();
		expect(vm()?.hardwareProfile).toEqual({ vmSize: REGULAR_SIZE });
		expect(recorded).toEqual([["southeastasia", SPOT_SIZE, "capacity"]]);
		expect(server.valueCapacity).toEqual({
			evictedAt: null,
			evictions: 0,
			size: REGULAR_SIZE,
			source: "azure-regular",
		});
		// The customer keeps the Value tier (and its price).
		expect(server.capacityTier).toBe("value");
		expect(lines.some((line) => line.includes("at the same price"))).toBe(
			true
		);
	});

	test("the Spot quota or a policy refuses: regular capacity, recorded as such", async () => {
		for (const [code, kind] of [
			["QuotaExceeded", "quota"],
			["RequestDisallowedByPolicy", "policy"],
		] as const) {
			const { arm, ctx, driver, recorded, vm } = world();
			arm.failWith = (request) =>
				request.method === "PUT" &&
				request.path.endsWith(`/${names.vm}`) &&
				(request.body as { properties?: { priority?: string } })?.properties
					?.priority === "Spot"
					? refuse(code)
					: null;
			await driver.run(ctx("deploy"));
			expect(vm()?.hardwareProfile).toEqual({ vmSize: REGULAR_SIZE });
			expect(recorded).toEqual([["southeastasia", SPOT_SIZE, kind]]);
		}
	});

	test("any other error fails the job: no fallback, nothing recorded", async () => {
		const { arm, ctx, driver, recorded, server } = world();
		arm.failWith = (request) =>
			request.method === "PUT" && request.path.endsWith(`/${names.vm}`)
				? new ArmError(400, "InvalidParameter", "bad request")
				: null;
		await expect(driver.run(ctx("deploy"))).rejects.toThrow();
		expect(recorded).toEqual([]);
		expect(server.valueCapacity).toEqual(spotRecord());
	});

	test("a wake that Azure has no Spot capacity for moves the server, keeping its disk and address", async () => {
		const { arm, ctx, driver, recorded, server, spec, vm, vms } = world();
		await driver.run(ctx("deploy"));
		await driver.run(ctx("hibernate"));
		const disk = arm.resource(`/disks/${names.osDisk}`);
		const ip = await vms.publicIpv4(spec);
		arm.failWith = (request) =>
			request.method === "POST" && request.path.endsWith("/start")
				? refuse("AllocationFailed")
				: null;
		await driver.run(ctx("wake"));
		expect(vm()?.priority).toBeUndefined();
		expect(vm()?.hardwareProfile).toEqual({ vmSize: REGULAR_SIZE });
		expect(Buffer.from(vm()?.userData, "base64").toString("utf8")).toContain(
			"AGENT_TOKEN=tok_wake_0123456789\n"
		);
		expect(arm.resource(`/disks/${names.osDisk}`)).toBe(disk);
		expect(await vms.publicIpv4(spec)).toBe(ip);
		expect(await vms.powerState(spec)).toBe("running");
		expect(recorded).toEqual([["southeastasia", SPOT_SIZE, "capacity"]]);
		expect(server.valueCapacity?.source).toBe("azure-regular");
	});

	test("a redeploy of a Spot VM whose record says regular (an eviction) moves it with the new token", async () => {
		const { arm, ctx, driver, recorded, server, spec, vm, vms } = world();
		await driver.run(ctx("deploy"));
		const disk = arm.resource(`/disks/${names.osDisk}`);
		const vmPath =
			[...arm.resources.keys()].find((path) =>
				path.endsWith(`/${names.vm}`)
			) ?? "";
		arm.powerStates.set(vmPath, "deallocated");
		// The eviction sweep moved the record (./value-evictions.ts).
		server.valueCapacity = {
			evictedAt: new Date("2026-12-19T10:00:00Z"),
			evictions: 1,
			size: REGULAR_SIZE,
			source: "azure-regular",
		};
		arm.calls.length = 0;
		await driver.run(ctx("redeploy"));
		expect(vm()?.priority).toBeUndefined();
		expect(vm()?.hardwareProfile).toEqual({ vmSize: REGULAR_SIZE });
		expect(Buffer.from(vm()?.userData, "base64").toString("utf8")).toContain(
			"AGENT_TOKEN=tok_redeploy_0123456789\n"
		);
		expect(arm.resource(`/disks/${names.osDisk}`)).toBe(disk);
		expect(await vms.powerState(spec)).toBe("running");
		// No start or reboot of the old VM: the move starts the new one.
		expect(arm.calls.filter((call) => call.method === "POST")).toEqual([]);
		expect(recorded).toEqual([]);
		// A later wake starts the regular VM as usual.
		await driver.run(ctx("hibernate"));
		await driver.run(ctx("wake"));
		expect(vm()?.hardwareProfile).toEqual({ vmSize: REGULAR_SIZE });
	});

	test("a regular VM whose record still says Spot gets its record fixed", async () => {
		const { ctx, driver, server, vm } = world();
		server.valueCapacity = {
			evictedAt: null,
			evictions: 0,
			size: REGULAR_SIZE,
			source: "azure-regular",
		};
		await driver.run(ctx("deploy"));
		expect(vm()?.priority).toBeUndefined();
		server.valueCapacity = spotRecord();
		await driver.run(ctx("redeploy"));
		expect(server.valueCapacity?.source).toBe("azure-regular");
		expect(server.valueCapacity?.size).toBe(REGULAR_SIZE);
	});

	test("a Value server never leaves the resource group", async () => {
		const { arm, ctx, driver, server } = world();
		await driver.run(ctx("deploy"));
		server.valueCapacity = {
			evictedAt: null,
			evictions: 0,
			size: REGULAR_SIZE,
			source: "azure-regular",
		};
		await driver.run(ctx("redeploy"));
		await driver.run(ctx("destroy"));
		expect(arm.resources.size).toBe(0);
		expect(arm.outOfScope).toEqual([]);
	});
});
