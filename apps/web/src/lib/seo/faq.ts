import { currentCatalogPrices } from "@alchemy/shared/catalog-prices";
import type { GameDefinition } from "@alchemy/shared/games";
import { modTargetFor } from "@alchemy/shared/mods";
import {
	formatCents,
	gameVolumeGb,
	type Plan,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import { supportsWorlds } from "@alchemy/shared/worlds";

import {
	BILLED_PER_STARTED_HOUR,
	firstBootText,
	READY_IN,
	USAGE_MINIMUM_NOTE,
} from "@/lib/copy";
import { formatMemory } from "@/lib/format";
import { LEGAL_TEMPLATES } from "@/lib/legal-templates";
import { serverTypeName } from "@/lib/panel/versions";
import { showsHourly } from "@/lib/plans-view";

import { plansForGame } from "./pages";

/**
 * FAQ texts of the game and pricing pages. Plain strings, because the page
 * shows them in a collapsible list and the FAQPage JSON-LD repeats the same
 * text word for word. Built from the game catalog, the plan table and the
 * refund policy, so a new game or a changed price needs no edit here.
 */

export interface FaqEntry {
	answer: string;
	question: string;
}

/** "PAPER" to "Paper", as the settings list shows option values. */
function optionLabel(value: string): string {
	const name = serverTypeName(value);
	if (name) {
		return name;
	}
	const lower = value.toLowerCase().replaceAll("_", " ");
	return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** First server type that loads plugins and first that loads mods ("Paper", "Fabric"). */
function modServerTypes(game: GameDefinition): string[] {
	const typeVariable = game.variables.find(
		(variable) => variable.key === "TYPE"
	);
	const options = typeVariable?.options ?? [];
	const firstOf = (kind: "mod" | "plugin") =>
		options.find(
			(option) => modTargetFor(game.id, { TYPE: option })?.kind === kind
		);
	return [firstOf("plugin"), firstOf("mod")]
		.filter((option): option is string => option !== undefined)
		.map(optionLabel);
}

function hasVariableGroup(
	game: GameDefinition,
	group: "modpack" | "workshop"
): boolean {
	return game.variables.some((variable) => variable.group === group);
}

/** Answer about mods, or null when the game has no mod support to speak of. */
function modsAnswer(game: GameDefinition): string | null {
	const types = modServerTypes(game);
	if (types.length) {
		const modpacks = hasVariableGroup(game, "modpack")
			? " Whole modpacks can be installed from the same tab."
			: "";
		return `Yes. Set the server type to one that loads them, such as ${types.join(" or ")}, then install plugins and mods from the Mods tab of the panel or upload your own with the file manager.${modpacks}`;
	}
	if (hasVariableGroup(game, "workshop")) {
		return "Yes. Enter a Steam Workshop map or collection ID in the server settings and it is downloaded when the server starts. Other add-ons can be uploaded with the file manager.";
	}
	return null;
}

function sleepAnswer(game: GameDefinition, hourly: boolean): string {
	if (game.query === "none") {
		return `${game.shortName} does not report how many players are online, so the server does not go to sleep by itself. Put it to sleep from the panel when you are done playing. Your world and files are kept.`;
	}
	const kept = hourly
		? "Your world and files are kept, and on usage billing you only pay the lower sleeping rate."
		: "Your world and files are kept.";
	return `Yes, when auto-sleep is on. Once nobody has played for the idle time you choose, the game is stopped safely and the machine shuts down. ${kept} Waking it takes ${READY_IN}.`;
}

function planAnswer(game: GameDefinition, plans: readonly Plan[]): string {
	const fitting = plansForGame(game, plans);
	const [cheapest] = fitting;
	const recommended =
		fitting.find((plan) => plan.id === game.recommendedPlan) ?? cheapest;
	if (!(recommended && cheapest)) {
		return "";
	}
	const pick = `We recommend ${recommended.name} (${formatMemory(recommended.memoryMb)} memory, ${formatCents(recommended.priceMonthlyCents)} a month).`;
	// Part of a plan's memory is for the system, so the minimum is named as the
	// game's own; storage only where a plan has too little of it.
	const storageMatters = plans.some(
		(plan) => plan.volumeGb < gameVolumeGb(game)
	);
	const needs = `${formatMemory(game.minMemoryMb)} of memory for the game${storageMatters ? ` and ${gameVolumeGb(game)} GB of storage` : ""}`;
	const range =
		fitting.length > 1
			? ` ${game.shortName} needs at least ${needs}, so every plan from ${cheapest.name} (${formatCents(cheapest.priceMonthlyCents)} a month) up runs it. Pick a bigger plan for mods, big worlds or busy servers.`
			: "";
	return `${pick}${range}`;
}

function connectAnswer(game: GameDefinition): string {
	const gamePort = game.ports.find((candidate) => candidate.public);
	const port = gamePort
		? ` The game listens on port ${gamePort.port} (${gamePort.protocol.toUpperCase()}).`
		: "";
	// Hosted servers keep their address; only a platform that sells the add-on changes it.
	const changes = currentCatalogPrices().staticIpOffered
		? " Without the Static IP add-on the address may change each time the server wakes."
		: "";
	return `As soon as the server is ready, the panel shows its address. Share it with your players and they join from ${game.shortName} with it.${port}${changes}`;
}

function moveAnswer(game: GameDefinition): string {
	const worlds = supportsWorlds(game.id)
		? " To bring a world, import it as an archive in the Worlds tab of the panel."
		: "";
	return `Yes. Deploy a new ${game.shortName} server, then upload your config files and data with the file manager or over SFTP.${worlds} Take a backup first if the server already holds data you want to keep.`;
}

/**
 * Questions on a game page: start time, sleep, mods, plan, connecting,
 * moving. `hourly` (`showsHourly`) mentions the sleeping rate only where
 * the platform bills by the hour.
 */
export function gameFaq(
	game: GameDefinition,
	plans: readonly Plan[] = SELLABLE_PLAN_LIST,
	hourly = showsHourly()
): FaqEntry[] {
	const mods = modsAnswer(game);
	const plan = planAnswer(game, plans);
	const entries: (FaqEntry | null)[] = [
		{
			answer: `A new ${game.name} server is ready to join in ${firstBootText(game)}, game download included. Later starts are quicker because the game files stay on your storage.`,
			question: `How fast is my ${game.shortName} server online?`,
		},
		{
			answer: sleepAnswer(game, hourly),
			question: `Does my ${game.shortName} server sleep when nobody plays?`,
		},
		mods
			? {
					answer: mods,
					question: `Can I add mods, plugins or custom maps to ${game.shortName}?`,
				}
			: null,
		plan
			? {
					answer: plan,
					question: `Which plan should I pick for ${game.shortName}?`,
				}
			: null,
		{
			answer: connectAnswer(game),
			question: `How do players connect to my ${game.shortName} server?`,
		},
		{
			answer: moveAnswer(game),
			question: `Can I move my existing ${game.shortName} server to Alchemy?`,
		},
	];
	return entries.filter((entry): entry is FaqEntry => entry !== null);
}

/**
 * A section of the refund policy, found by the end of its heading ("Monthly
 * plans"). Null when the section is gone or still holds a placeholder that
 * only the legal page fills in.
 */
export function refundPolicyText(heading: string): string | null {
	const section = LEGAL_TEMPLATES.refunds.sections.find((candidate) =>
		candidate.heading.endsWith(heading)
	);
	const text = section?.paragraphs?.join(" ");
	return text && !text.includes("{{") ? text : null;
}

/**
 * Questions on the pricing page: billing, sleep, payments, refunds.
 * `hourly` (`showsHourly`) explains usage billing; without it the answers
 * speak of monthly plans only, as the hosted service sells.
 */
export function pricingFaq(hourly = showsHourly()): FaqEntry[] {
	const monthlyRefund = refundPolicyText("Monthly plans");
	const usageRefund = hourly ? refundPolicyText("Usage billing") : null;
	const refunds = [monthlyRefund, usageRefund].filter(
		(text): text is string => text !== null
	);
	const billing: FaqEntry = hourly
		? {
				answer: `Monthly plans are a fixed subscription. Usage billing charges every started hour your server runs at the running rate, and every hour it sleeps at the sleeping rate. While it sleeps only your world and files are kept. ${USAGE_MINIMUM_NOTE} ${BILLED_PER_STARTED_HOUR}`,
				question: "What is the difference between monthly and usage billing?",
			}
		: {
				answer:
					"Each server has its own monthly plan, a fixed subscription. The price is the same however much you play. There is no contract: cancel anytime from the billing portal.",
				question: "How does billing work?",
			};
	const entries: FaqEntry[] = [
		billing,
		{
			answer: `Asleep means the game is stopped and its machine is shut down, while your world, settings and mods are kept on storage.${hourly ? " That is why the sleeping rate is much lower than the running rate." : ""} Waking the server starts a fresh machine with the same data in ${READY_IN}.`,
			question: "What does asleep mean?",
		},
		{
			answer: hourly
				? "Yes. Sleep is available on every plan. On a monthly plan the price stays the same. On usage billing your cost drops to the sleeping rate."
				: "Yes. Sleep is available on every plan, and the price stays the same.",
			question: "Can my server sleep on a monthly plan?",
		},
		{
			answer:
				"Payments, invoices and cancellations are handled by Polar. Open the billing portal from your server list to manage them.",
			question: "Who processes payments?",
		},
	];
	if (refunds.length) {
		entries.push({
			answer: `${refunds.join(" ")} The full Refund Policy is under Refunds at the bottom of the page.`,
			question: "Can I get a refund?",
		});
	}
	return entries;
}
