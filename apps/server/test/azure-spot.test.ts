import { describe, expect, test } from "bun:test";

import { ArmError } from "../src/nodes/arm-client";
import { azureNames } from "../src/nodes/azure-resources";
import { AzureSpotVms, spotFailureKind } from "../src/nodes/azure-spot";
import { AzureVms } from "../src/nodes/azure-vm";
import type { NodeSpec } from "../src/nodes/node-spec";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";

/**
 * Issue #99: Value servers on Azure Spot capacity, against Azure faked at
 * the HTTP boundary. A Spot VM is deallocated on eviction, and a move to
 * regular capacity keeps the OS disk (the game data) and the NIC with its
 * public IP.
 */

const SPOT: NodeSpec = {
	diskGb: 82,
	id: "65f0000000000000000000bb",
	kind: "ryu_node",
	ports: [{ port: 25_565, protocol: "tcp" }],
	publicIp: true,
	size: "Standard_D2als_v6",
	sources: [],
	spot: true,
	tags: {},
};
const REGULAR: NodeSpec = { ...SPOT, size: "Standard_B2als_v2", spot: false };
const BOOT = { customData: "#!/bin/bash\n", userData: "AGENT_TOKEN=t1\n" };
const names = azureNames(SPOT);

const world = () => {
	const config = testAzureConfig();
	const arm = new FakeArm(config);
	return {
		arm,
		config,
		spot: new AzureSpotVms(arm.client(), config),
		vms: new AzureVms(arm.client(), config),
	};
};
const vmProperties = (arm: FakeArm) =>
	arm.resource(`/${names.vm}`)?.properties as Record<string, any>;
const vmPath = (arm: FakeArm) =>
	[...arm.resources.keys()].find((path) => path.endsWith(`/${names.vm}`)) ??
	"";

describe("Spot VMs (issue #99)", () => {
	test("a Spot node's VM is Spot, deallocated on eviction, never above pay-as-you-go, on NVMe", async () => {
		const { arm, spot, vms } = world();
		await vms.create(SPOT, BOOT);
		const vm = vmProperties(arm);
		expect(vm.priority).toBe("Spot");
		expect(vm.evictionPolicy).toBe("Deallocate");
		expect(vm.billingProfile).toEqual({ maxPrice: -1 });
		expect(vm.storageProfile.diskControllerType).toBe("NVMe");
		expect(await spot.isSpot(SPOT)).toBe(true);
	});

	test("a regular node's VM has no Spot settings and Azure's default disk controller", async () => {
		const { arm, spot, vms } = world();
		await vms.create(REGULAR, BOOT);
		const vm = vmProperties(arm);
		expect(vm.priority).toBeUndefined();
		expect(vm.evictionPolicy).toBeUndefined();
		expect(vm.storageProfile.diskControllerType).toBeUndefined();
		expect(await spot.isSpot(REGULAR)).toBe(false);
		expect(await spot.isSpot({ id: "65f0000000000000000000cc", kind: "ryu_node" })).toBeNull();
	});

	test("Azure refuses to change an existing VM's priority (why a move recreates it)", async () => {
		const { arm, vms } = world();
		await vms.create(SPOT, BOOT);
		await expect(vms.create(REGULAR, BOOT)).rejects.toThrow(
			"priority"
		);
		expect(arm.resources.has(vmPath(arm))).toBe(true);
	});

	test("an evicted Spot VM moves to regular capacity with its disk, NIC and public IP", async () => {
		const { arm, spot, vms } = world();
		await vms.create(SPOT, BOOT);
		const ip = await vms.publicIpv4(SPOT);
		const disk = arm.resource(`/disks/${names.osDisk}`);
		arm.powerStates.set(vmPath(arm), "deallocated");
		arm.calls.length = 0;

		await spot.move(REGULAR, { userData: "AGENT_TOKEN=t2\n" });

		expect(arm.log()).toEqual([
			"GET group",
			`GET vm ${names.vm}`,
			`PATCH vm ${names.vm}`,
			`DELETE vm ${names.vm}`,
			"GET group",
			`PUT vm ${names.vm}`,
		]);
		const vm = vmProperties(arm);
		expect(vm.priority).toBeUndefined();
		expect(vm.hardwareProfile).toEqual({ vmSize: "Standard_B2als_v2" });
		expect(vm.osProfile).toBeUndefined();
		expect(vm.storageProfile.osDisk).toMatchObject({
			createOption: "Attach",
			deleteOption: "Delete",
			name: names.osDisk,
			osType: "Linux",
		});
		expect(vm.networkProfile.networkInterfaces[0].properties).toEqual({
			deleteOption: "Delete",
			primary: true,
		});
		expect(Buffer.from(vm.userData, "base64").toString("utf8")).toBe(
			"AGENT_TOKEN=t2\n"
		);
		// The same disk (not a new one), the same address.
		expect(arm.resource(`/disks/${names.osDisk}`)).toBe(disk);
		expect(await vms.publicIpv4(SPOT)).toBe(ip);
		expect(await vms.powerState(SPOT)).toBe("running");
		expect(await spot.isSpot(SPOT)).toBe(false);
	});

	test("a move cut short after the delete only makes the new VM", async () => {
		const { arm, spot, vms } = world();
		await vms.create(SPOT, BOOT);
		arm.failWith = (request) =>
			request.method === "PUT" ? new Error("network down") : null;
		await expect(spot.move(REGULAR, BOOT)).rejects.toThrow();
		expect(arm.resources.has(vmPath(arm))).toBe(false);
		arm.failWith = null;
		arm.calls.length = 0;

		await spot.move(REGULAR, BOOT);

		expect(arm.writes()).toEqual([`PUT vm ${names.vm}`]);
		expect(await spot.isSpot(SPOT)).toBe(false);
	});

	test("a move asks the cost guard first: refused, nothing is touched", async () => {
		const { arm, config, spot, vms } = world();
		await vms.create(SPOT, BOOT);
		arm.groupTags[config.guardTag] = "stopped";
		arm.calls.length = 0;
		await expect(spot.move(REGULAR, BOOT)).rejects.toThrow();
		expect(arm.writes()).toEqual([]);
		expect(await spot.isSpot(SPOT)).toBe(true);
	});

	test("a move never leaves the resource group", async () => {
		const { arm, spot, vms } = world();
		await vms.create(SPOT, BOOT);
		await spot.move(REGULAR, BOOT);
		expect(arm.outOfScope).toEqual([]);
	});
});

describe("spotFailureKind (issue #99)", () => {
	const armError = (code: string, message = "refused") =>
		new ArmError(409, code, message);

	test("no spare capacity of the size", () => {
		for (const code of [
			"SkuNotAvailable",
			"AllocationFailed",
			"ZonalAllocationFailed",
			"OverconstrainedAllocationRequest",
			"OverconstrainedZonalAllocationRequest",
		]) {
			expect(spotFailureKind(armError(code))).toBe("capacity");
		}
	});

	test("the Spot vCPU quota is used up", () => {
		expect(spotFailureKind(armError("QuotaExceeded"))).toBe("quota");
		expect(
			spotFailureKind(
				armError(
					"OperationNotAllowed",
					"Operation could not be completed as it results in exceeding approved LowPriorityCores quota."
				)
			)
		).toBe("quota");
	});

	test("an Azure Policy forbids it", () => {
		expect(spotFailureKind(armError("RequestDisallowedByPolicy"))).toBe(
			"policy"
		);
	});

	test("anything else is not a reason to fall back", () => {
		expect(spotFailureKind(armError("OperationNotAllowed", "busy"))).toBeNull();
		expect(spotFailureKind(armError("InternalServerError"))).toBeNull();
		expect(spotFailureKind(new Error("SkuNotAvailable"))).toBeNull();
		expect(spotFailureKind(null)).toBeNull();
	});
});
