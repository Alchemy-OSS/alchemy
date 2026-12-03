import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";
import {
	gameMemoryMb,
	type Plan,
	SYSTEM_RESERVED_MEMORY_MB,
} from "@alchemy/shared/plans";

import { formatMemory } from "@/lib/format";
import type { BillingMode } from "@/lib/plans-view";

/**
 * Plain wording for the customer pages (home, pricing, games, deploy). The
 * default view says what a plan gives a player in everyday words; the
 * technical figures sit behind the "Show specs" disclosure
 * (`plan-specs.tsx`). No provider names, no machine type names.
 */

/** "8 GB memory". */
export function planMemoryText(plan: Pick<Plan, "memoryMb">): string {
	return `${formatMemory(plan.memoryMb)} memory`;
}

/** "30 GB storage": the space that keeps the world and the files. */
export function planStorageText(plan: Pick<Plan, "volumeGb">): string {
	return `${plan.volumeGb} GB storage`;
}

/**
 * What each plan suits beyond the games that recommend it. Modest on
 * purpose: no player counts, which depend on mods, view distance and maps.
 */
const GOOD_FOR_EXTRA: Partial<Record<Plan["id"], string>> = {
	blaze: "modded Minecraft",
	colossus: "big modpacks and busy servers",
	ember: "worlds with a few plugins",
	spark: "small vanilla worlds",
};

/**
 * "Good for" line of a plan: the games whose recommended plan it is, then a
 * general use ("Minecraft: Java, Team Fortress 2, worlds with a few plugins").
 */
export function planGoodFor(plan: Pick<Plan, "id">): string {
	const games = HOSTED_GAME_LIST.filter(
		(game) => game.recommendedPlan === plan.id
	).map((game) => game.shortName);
	const extra = GOOD_FOR_EXTRA[plan.id];
	const parts = extra ? [...games, extra] : games;
	const line = parts.join(", ");
	return line.charAt(0).toUpperCase() + line.slice(1);
}

/** One line for a plan in the default view ("8 GB memory, 30 GB storage"). */
export function planPlainLine(
	plan: Pick<Plan, "memoryMb" | "volumeGb">,
	separator = ", "
): string {
	return [planMemoryText(plan), planStorageText(plan)].join(separator);
}

/**
 * CPU count as the catalog has it ("4 shared"). The plans on sale share
 * processor time with other machines, and the label always says so.
 */
export function planCpuText(plan: Pick<Plan, "dedicatedCpu" | "vcpu">): string {
	return `${plan.vcpu} ${plan.dedicatedCpu ? "dedicated" : "shared"}`;
}

export interface PlanSpec {
	label: string;
	value: (plan: Plan) => string;
}

/** The figures behind "Show specs", in reading order. */
export const PLAN_SPECS: readonly PlanSpec[] = [
	{ label: "Memory", value: (plan) => formatMemory(plan.memoryMb) },
	{ label: "For the game", value: (plan) => formatMemory(gameMemoryMb(plan)) },
	{ label: "CPUs", value: planCpuText },
	{ label: "Storage", value: (plan) => `${plan.volumeGb} GB` },
	{ label: "System disk", value: (plan) => `${plan.diskGb} GB` },
];

/** What the figures mean, shown once under the specs. */
export const PLAN_SPECS_NOTES = [
	`${formatMemory(SYSTEM_RESERVED_MEMORY_MB)} of memory runs the system. The rest is for your game.`,
	"Shared CPUs share processor time with other machines on the same host, so speed can vary a little at busy times.",
	"Storage keeps your world and files, also while the server sleeps.",
] as const;

/**
 * Static IP add-on wording with "sleep" and "wake" (the shared strings in
 * `@/lib/static-ip` still say "hibernation").
 */
export const STATIC_IP_PLAIN =
	"Keeps the same address after every sleep and lets players wake the server just by joining.";

export const WITHOUT_STATIC_IP_PLAIN =
	"Without it the server's address may change each time it wakes, and players cannot wake it by joining.";

/** How the add-on is billed, per billing mode. */
export function staticIpBillingPlain(billingMode: BillingMode): string | null {
	if (billingMode === "free") {
		return null;
	}
	if (billingMode === "usage") {
		return "Billed for every hour the server exists, running or asleep.";
	}
	return "Billed monthly with the plan.";
}
