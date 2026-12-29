import { AZURE_SIZE_SPECS } from "./azure-sizes";
import type { Plan } from "./plans";

/**
 * How a CPU is described to customers (issue #113). "Shared" is said only
 * of machine types that share or throttle CPU time; it comes from the real
 * machine type, never from the plan's name. The panel and the pricing page
 * both use {@link cpuLabel}.
 */

/** The CPU of the machine a server really has. */
export interface MachineCpu {
	/** A burstable (Azure B series) or shared cloud type. */
	shared: boolean;
	/** Absent when only the kind of machine is known. */
	vcpu?: number;
}

const AZURE_SIZE = /^standard_/i;
const AZURE_BURSTABLE_SIZE = /^standard_b/i;
const HETZNER_DEDICATED_TYPE = /^ccx/i;

/**
 * Whether a machine type shares its CPU time: Azure's burstable B series,
 * and every Hetzner type but CCX. Azure's other sizes do not. A type this
 * does not know counts as shared, so nothing is promised by mistake.
 */
export function isSharedCpuSize(size: string): boolean {
	return AZURE_SIZE.test(size)
		? AZURE_BURSTABLE_SIZE.test(size)
		: !HETZNER_DEDICATED_TYPE.test(size);
}

/** The CPU of a machine type; `vcpu` wins over the size table. */
export function machineCpu(size: string, vcpu?: number | null): MachineCpu {
	const count = vcpu ?? AZURE_SIZE_SPECS[size]?.vcpu;
	return { shared: isSharedCpuSize(size), ...(count ? { vcpu: count } : {}) };
}

/**
 * "2 vCPU", or "2 shared vCPU" on a shared machine type. Pass the plan as
 * sold in its location (`planInLocation`), whose server type is the one a
 * server gets there. `machine` is the server's own CPU when its record
 * knows it (`GameServerDto.cpu`), such as an older burstable machine.
 */
export function cpuLabel(
	plan: Pick<Plan, "hetznerServerType" | "vcpu">,
	machine?: MachineCpu | null
): string {
	const shared = machine?.shared ?? isSharedCpuSize(plan.hetznerServerType);
	const vcpu = machine?.vcpu ?? plan.vcpu;
	return `${vcpu} ${shared ? "shared vCPU" : "vCPU"}`;
}
