import type { GameServerDto } from "@alchemy/shared/api";
import { formatCents, type Plan } from "@alchemy/shared/plans";

import { formatMemory, formatRate } from "@/lib/format";

import type { DiffDirection, PlanDiffRow } from "./plan-change";

/**
 * Plan card in plain words: memory, storage and price by default, the
 * technical figures only behind "Show specs".
 */

type PlanFigures = Pick<
	Plan,
	| "dedicatedCpu"
	| "diskGb"
	| "memoryMb"
	| "priceHourlyCents"
	| "priceMonthlyCents"
	| "vcpu"
	| "volumeGb"
>;

/** "4 GB memory · 15 GB storage": what a plan gives, without jargon. */
export function planPlainLine(
	plan: Pick<Plan, "memoryMb" | "volumeGb">
): string {
	return `${formatMemory(plan.memoryMb)} memory · ${plan.volumeGb} GB storage`;
}

/**
 * CPU of a plan for the specs view. Plans share the host's CPU; the few
 * retired plans that do not are shown as a plain count.
 */
export function planCpuSpec(plan: Pick<Plan, "dedicatedCpu" | "vcpu">): string {
	return plan.dedicatedCpu
		? `${plan.vcpu} vCPU`
		: `${plan.vcpu} shared vCPU`;
}

/** "2 shared vCPU · 40 GB system disk", shown only with "Show specs". */
export function planSpecsLine(
	plan: Pick<Plan, "dedicatedCpu" | "diskGb" | "vcpu">
): string {
	return `${planCpuSpec(plan)} · ${plan.diskGb} GB system disk`;
}

function direction(from: number, to: number): DiffDirection {
	if (to > from) {
		return "up";
	}
	return to < from ? "down" : "same";
}

/**
 * Current against new plan. Memory, storage and price always; CPU and the
 * system disk only when `specs` is on. Storage never shrinks: a move that
 * keeps the larger disk says so.
 */
export function planCompareRows(
	current: PlanFigures,
	target: PlanFigures,
	billingMode: GameServerDto["billing"]["mode"],
	options: { keepsLargerStorage?: boolean; specs?: boolean } = {}
): PlanDiffRow[] {
	const storageGb = options.keepsLargerStorage
		? Math.max(current.volumeGb, target.volumeGb)
		: target.volumeGb;
	const rows: PlanDiffRow[] = [
		{
			direction: direction(current.memoryMb, target.memoryMb),
			from: formatMemory(current.memoryMb),
			label: "Memory",
			to: formatMemory(target.memoryMb),
		},
		{
			direction: direction(current.volumeGb, storageGb),
			from: `${current.volumeGb} GB`,
			label: "Storage",
			to: options.keepsLargerStorage
				? `${storageGb} GB (kept)`
				: `${storageGb} GB`,
		},
	];
	if (options.specs) {
		rows.push(
			{
				direction: direction(current.vcpu, target.vcpu),
				from: planCpuSpec(current),
				label: "CPU",
				to: planCpuSpec(target),
			},
			{
				direction: direction(current.diskGb, target.diskGb),
				from: `${current.diskGb} GB`,
				label: "System disk",
				to: `${target.diskGb} GB`,
			}
		);
	}
	if (billingMode === "usage") {
		rows.push({
			direction: direction(current.priceHourlyCents, target.priceHourlyCents),
			from: `${formatRate(current.priceHourlyCents)}/h`,
			label: "Price while running",
			to: `${formatRate(target.priceHourlyCents)}/h`,
		});
	} else if (billingMode === "subscription") {
		rows.push({
			direction: direction(current.priceMonthlyCents, target.priceMonthlyCents),
			from: `${formatCents(current.priceMonthlyCents)}/mo`,
			label: "Price",
			to: `${formatCents(target.priceMonthlyCents)}/mo`,
		});
	}
	return rows;
}

/** Words for the arrow next to a new value, for screen readers. */
export const DIFF_DIRECTION_LABELS: Record<DiffDirection, string> = {
	down: "less",
	same: "same",
	up: "more",
};
