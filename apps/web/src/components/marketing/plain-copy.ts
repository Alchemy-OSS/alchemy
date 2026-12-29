import { cpuLabel, isSharedCpuSize } from "@alchemy/shared/cpu-label";
import { OFFERED_GAMES } from "@alchemy/shared/offered-games";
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

/** "80 GB storage": the space that keeps the world and the files. */
export function planStorageText(plan: Pick<Plan, "volumeGb">): string {
	return `${plan.volumeGb} GB storage`;
}

/**
 * What each plan suits, as a short phrase: the kinds of game that recommend
 * it, not every name (the games page and the table below list those).
 * Modest on purpose: no player counts, which depend on mods, view distance
 * and maps.
 */
const GOOD_FOR: Partial<Record<Plan["id"], string>> = {
	blaze: "CS2, big open worlds and modded Minecraft",
	colossus: "Big modpacks and busy servers",
	ember: "Minecraft, TF2, survival worlds and tactical shooters",
	spark: "Source and GoldSrc classics, arena shooters and small vanilla worlds",
};

/**
 * "Good for" line of a plan. A plan without its own phrase lists the games
 * whose recommended plan it is.
 */
export function planGoodFor(plan: Pick<Plan, "id">): string {
	const phrase = GOOD_FOR[plan.id];
	if (phrase) {
		return phrase;
	}
	return OFFERED_GAMES.filter((game) => game.recommendedPlan === plan.id)
		.map((game) => game.shortName)
		.join(", ");
}

/** One line for a plan in the default view ("8 GB memory, 80 GB storage"). */
export function planPlainLine(
	plan: Pick<Plan, "memoryMb" | "volumeGb">,
	separator = ", "
): string {
	return [planMemoryText(plan), planStorageText(plan)].join(separator);
}

export interface PlanSpec {
	label: string;
	/** `sold` is the plan as sold in an open region (`planAsSold`). */
	value: (plan: Plan, sold: Plan) => string;
}

/** The figures behind "Show specs", in reading order. */
export const PLAN_SPECS: readonly PlanSpec[] = [
	{ label: "Memory", value: (plan) => formatMemory(plan.memoryMb) },
	{ label: "For the game", value: (plan) => formatMemory(gameMemoryMb(plan)) },
	{ label: "CPU", value: (_plan, sold) => cpuLabel(sold) },
	{ label: "Storage", value: (plan) => `${plan.volumeGb} GB` },
	{ label: "System disk", value: (plan) => `${plan.diskGb} GB` },
];

/**
 * What the figures mean, shown once under the specs. Shared CPUs are
 * explained only when a plan listed there (as sold) has them.
 */
export function planSpecsNotes(
	sold: readonly Pick<Plan, "hetznerServerType">[]
): string[] {
	return [
		`${formatMemory(SYSTEM_RESERVED_MEMORY_MB)} of memory runs the system. The rest is for your game.`,
		...(sold.some((plan) => isSharedCpuSize(plan.hetznerServerType))
			? [
					"Shared CPUs share processor time with other machines on the same host, so speed can vary a little at busy times.",
				]
			: []),
		"Storage keeps your world and files, also while the server sleeps.",
	];
}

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
