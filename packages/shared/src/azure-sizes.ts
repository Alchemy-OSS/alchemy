import type { PlanId } from "./plans";

/**
 * Azure VM sizes: the specs of the sizes an operator may allow, and the
 * size each plan runs on in an Azure region (`SERVER_CLOUD=azure`).
 * Runtime-independent of `plans.ts`, so the plan table can use it.
 */

/**
 * vCPU and memory of the Azure sizes an operator may allow (x64): the
 * B-series, and the AMD D v6 sizes Performance plans run on (Value
 * servers run D v6 as Spot VMs, `@alchemy/shared/value-tier`).
 */
export const AZURE_SIZE_SPECS: Readonly<
	Record<string, { memoryMb: number; vcpu: number }>
> = {
	Standard_B2als_v2: { memoryMb: 4096, vcpu: 2 },
	Standard_B2as_v2: { memoryMb: 8192, vcpu: 2 },
	Standard_B2ms: { memoryMb: 8192, vcpu: 2 },
	Standard_B2s: { memoryMb: 4096, vcpu: 2 },
	Standard_B4als_v2: { memoryMb: 8192, vcpu: 4 },
	Standard_B4as_v2: { memoryMb: 16_384, vcpu: 4 },
	Standard_B4ms: { memoryMb: 16_384, vcpu: 4 },
	Standard_B8als_v2: { memoryMb: 16_384, vcpu: 8 },
	Standard_B8as_v2: { memoryMb: 32_768, vcpu: 8 },
	Standard_B8ms: { memoryMb: 32_768, vcpu: 8 },
	Standard_D2als_v6: { memoryMb: 4096, vcpu: 2 },
	Standard_D2as_v6: { memoryMb: 8192, vcpu: 2 },
	Standard_D4als_v6: { memoryMb: 8192, vcpu: 4 },
	Standard_D4as_v6: { memoryMb: 16_384, vcpu: 4 },
};

/**
 * The Azure size of each plan: AMD D v6 (non-burstable) with exactly the
 * plan's memory and vCPU count, from the sizes the subscription's size
 * policy allows. Issue #101: replayed against a busy live TF2 server's
 * CPU, the burstable B v2 sizes run out of CPU credits and are then held
 * to 30% of each core, so Performance plans no longer use them. A plan
 * without a size here (Extra Large: the policy allows no 32 GB size; the
 * retired dedicated-vCPU plans) is not sold in Azure regions.
 */
export const AZURE_PLAN_SIZES: Readonly<Partial<Record<PlanId, string>>> = {
	blaze: "Standard_D4as_v6",
	ember: "Standard_D4als_v6",
	spark: "Standard_D2als_v6",
};

/** The Azure size a plan runs on; null when the plan is not sold on Azure. */
export function azurePlanSize(plan: { id: PlanId }): string | null {
	return AZURE_PLAN_SIZES[plan.id] ?? null;
}

/**
 * The system part of an Azure VM's OS disk, GiB. A customer server's OS
 * disk is this plus its plan's Volume size: Azure servers keep game data
 * on the OS disk (there is no separate Volume).
 */
export const AZURE_SYSTEM_DISK_GB = 32;

/** The OS disk size of a customer server's VM, GiB. */
export function azureServerDiskGb(volumeGb: number): number {
	return AZURE_SYSTEM_DISK_GB + volumeGb;
}
