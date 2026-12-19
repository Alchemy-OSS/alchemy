import type { AzureConfig } from "../config-azure";
import { type ArmClient, ArmError } from "./arm-client";
import { AzureGuard, isGroupNotFound } from "./azure-guard";
import {
	attachVmBody,
	azureNames,
	azureNodeTags,
	COMPUTE_API_VERSION,
} from "./azure-resources";
import { azureGroupPath, scopedArmClient } from "./azure-scope";
import type { NodeRestartBoot } from "./azure-vm";
import type { NodeSpec } from "./node-spec";
import { ProviderRefusal } from "./provider-refusal";

/**
 * Issue #99: Value servers on Azure Spot capacity. A Spot VM (see
 * `spotProperties` in ./azure-resources.ts) is deallocated when Azure
 * takes the capacity back (an eviction); the server then moves to regular
 * capacity. Azure cannot change the priority of a VM, so a move deletes
 * the VM with its OS disk and NIC kept and makes it again around them.
 */

/**
 * Why Azure refused Spot capacity, read from an ARM error:
 * - capacity: the region has no spare capacity of the size right now
 *   (SkuNotAvailable, the allocation failures);
 * - quota: the subscription's Spot (low-priority) vCPU quota is used up;
 * - policy: an Azure Policy forbids the request (a size not allowed).
 * Null for anything else, which is not a reason to fall back.
 */
export type SpotFailureKind = "capacity" | "policy" | "quota";

const CAPACITY_CODES = new Set([
	"AllocationFailed",
	"OverconstrainedAllocationRequest",
	"OverconstrainedZonalAllocationRequest",
	"SkuNotAvailable",
	"ZonalAllocationFailed",
]);

/** Azure names the Spot vCPU quota "LowPriorityCores". */
const LOW_PRIORITY = /low ?priority/i;

export function spotFailureKind(error: unknown): SpotFailureKind | null {
	if (!(error instanceof ArmError)) {
		return null;
	}
	const { code } = error;
	if (CAPACITY_CODES.has(code)) {
		return "capacity";
	}
	if (
		code === "QuotaExceeded" ||
		(code === "OperationNotAllowed" && LOW_PRIORITY.test(error.message))
	) {
		return "quota";
	}
	if (code === "RequestDisallowedByPolicy") {
		return "policy";
	}
	return null;
}

/** The Spot side of a node's VM, in the configured resource group. */
export class AzureSpotVms {
	private readonly arm: ArmClient;
	private readonly config: AzureConfig;
	private readonly guard: AzureGuard;
	private readonly groupPath: string;

	constructor(arm: ArmClient, config: AzureConfig) {
		this.groupPath = azureGroupPath(config);
		this.arm = scopedArmClient(arm, this.groupPath);
		this.config = config;
		this.guard = new AzureGuard(this.arm, this.groupPath, config);
	}

	private vmPath(spec: Pick<NodeSpec, "id" | "kind">): string {
		return `${this.groupPath}/providers/Microsoft.Compute/virtualMachines/${azureNames(spec).vm}`;
	}

	/** Whether the node's VM runs on Spot capacity; null when it does not exist. */
	async isSpot(spec: Pick<NodeSpec, "id" | "kind">): Promise<boolean | null> {
		const vm = await this.arm.call<{ properties?: { priority?: string } }>({
			apiVersion: COMPUTE_API_VERSION,
			method: "GET",
			notFoundOk: true,
			path: this.vmPath(spec),
		});
		return vm ? vm.properties?.priority === "Spot" : null;
	}

	/**
	 * Put the node on other capacity: `spec.size`, Spot when `spec.spot`,
	 * else regular. The VM is told to keep its NIC and OS disk
	 * (`deleteOption: Detach`), deleted, and made again around them
	 * (`attachVmBody`): the game data and the public IP stay. A node whose
	 * VM is already gone (a move cut short) only gets the new VM. The new
	 * VM boots with `boot.userData`. The cost guard is asked before the
	 * first write and again right before the VM is made, as for a create.
	 */
	async move(spec: NodeSpec, boot: NodeRestartBoot): Promise<void> {
		const action = "move a VM to other capacity";
		await this.guard.assertOpen(action);
		const names = azureNames(spec);
		const network = `${this.groupPath}/providers/Microsoft.Network`;
		const nicId = `${network}/networkInterfaces/${names.nic}`;
		const diskId = `${this.groupPath}/providers/Microsoft.Compute/disks/${names.osDisk}`;
		const vm = await this.arm.call({
			apiVersion: COMPUTE_API_VERSION,
			method: "GET",
			notFoundOk: true,
			path: this.vmPath(spec),
		});
		if (vm) {
			await this.arm.call({
				apiVersion: COMPUTE_API_VERSION,
				body: {
					properties: {
						networkProfile: {
							networkInterfaces: [
								{
									id: nicId,
									properties: { deleteOption: "Detach", primary: true },
								},
							],
						},
						storageProfile: {
							osDisk: { deleteOption: "Detach", name: names.osDisk },
						},
					},
				},
				method: "PATCH",
				path: this.vmPath(spec),
			});
			await this.arm.call({
				apiVersion: COMPUTE_API_VERSION,
				method: "DELETE",
				notFoundOk: true,
				path: this.vmPath(spec),
			});
		}
		await this.guard.assertOpen(action);
		const place = {
			location: spec.region ?? this.config.location,
			tags: azureNodeTags(this.config, spec),
		};
		try {
			await this.arm.call({
				apiVersion: COMPUTE_API_VERSION,
				body: attachVmBody(place, {
					diskId,
					nicId,
					spec,
					userData: boot.userData,
				}),
				method: "PUT",
				path: this.vmPath(spec),
			});
		} catch (error) {
			if (isGroupNotFound(error)) {
				throw new ProviderRefusal(
					"resource_gone",
					`The resource group ${this.config.resourceGroup} does not exist in Azure: it was removed outside Alchemy. Nothing is created`
				);
			}
			throw error;
		}
	}
}
