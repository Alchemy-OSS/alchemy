import { GITHUB_REPO, LICENSE_NAME } from "@alchemy/shared/github";
import { formatCents, STATIC_IP_ADDON } from "@alchemy/shared/plans";

import { READY_IN } from "@/lib/copy";
import { formatRate } from "@/lib/format";
import { openPriceZones, regionCitiesSummary } from "@/lib/plans-view";
import { wakeGamesNote } from "@/lib/static-ip";

/**
 * Billing words of the home and pricing pages, for the platform's billing
 * mode (`hourly` is `showsHourly()`). The hosted service sells monthly
 * plans only, so its pages never promise paying by the hour; a platform on
 * usage billing keeps the hourly words.
 */

export interface BillingFaqEntry {
	answer: string;
	question: string;
}

/** The home hero line under the headline. */
export function homeHeroLine(hourly: boolean): string {
	return hourly
		? "Build servers with one click, the API or your AI agent. Each one sleeps when nobody plays, so you only pay for the hours you play"
		: "Build servers with one click, the API or your AI agent. Each one has a flat monthly price and sleeps when nobody plays";
}

/** The home section on sleep: its title and its billing docs link. */
export function homeSleepPillar(hourly: boolean): {
	billingLabel: string;
	title: string;
} {
	return hourly
		? { billingLabel: "Usage billing", title: "Pay for the hours people play" }
		: { billingLabel: "Billing", title: "Sleeps when nobody plays" };
}

/** The line under "Simple pricing" on the home page. */
export function pricingTeaser(hourly: boolean): string {
	return hourly
		? "A flat monthly plan, or pay by the running hour."
		: "One flat monthly price per server. No contract.";
}

/** The line under the pricing page heading. */
export function pricingIntro(hourly: boolean): string {
	return hourly
		? "Pay a flat monthly price, or by the running hour."
		: "One flat monthly price per server. No contract.";
}

/** The Static IP add-on price: "$4.00/mo", plus the hourly price on usage billing. */
export function staticIpPriceText(hourly: boolean): string {
	const monthly = `${formatCents(STATIC_IP_ADDON.priceMonthlyCents)}/mo`;
	return hourly
		? `${monthly}, or ${formatRate(STATIC_IP_ADDON.priceHourlyCents)}/h on usage billing`
		: monthly;
}

/**
 * The home page questions. Call at render: the regions and the add-on
 * price follow the live catalog. `staticIp` adds the add-on question where
 * the platform sells it.
 */
export function homeFaq({
	hourly,
	staticIp,
}: {
	hourly: boolean;
	staticIp: boolean;
}): BillingFaqEntry[] {
	const asleep = hourly
		? "Your world, settings and mods are kept, so you only pay the small sleeping rate."
		: "Your world, settings and mods are kept, and your monthly price stays the same.";
	const zones =
		openPriceZones().length > 1
			? " Europe has the base price; the other regions cost more because the machines there cost us more, and the pricing and deploy pages show each region's price."
			: "";
	const billing = hourly
		? "Pick a flat monthly plan or pay by the running hour."
		: "Each server has its own flat monthly plan.";
	const entries: (BillingFaqEntry | null)[] = [
		{
			answer: `When auto-sleep is on and nobody has played for the idle time you choose, we stop the game safely and shut the machine down. ${asleep} Waking the server brings it back with the same data in ${READY_IN}.`,
			question: "What happens when a server goes to sleep?",
		},
		{
			answer:
				"Each server gets a machine of its own, with its own memory and storage. Nobody else runs anything on it. The CPU is shared: your machine shares processor time with other machines on the same host, so speed can vary a little at busy times.",
			question: "Is my server shared with other customers?",
		},
		{
			answer:
				"Yes. The file manager gives you full access to your server's files. Upload plugins, Workshop collections, SourceMod, datapacks or whole modpacks. You can also switch server type (Paper, Fabric, Forge, NeoForge and more) in the server's settings.",
			question: "Can I install mods, plugins and custom maps?",
		},
		{
			answer: `New servers run in ${regionCitiesSummary()}.${zones} If a plan is sold out in one region, pick another region or join that plan's waitlist and we'll email you when it is back.`,
			question: "Which regions are available?",
		},
		{
			answer: `${billing} There is no contract: cancel anytime from the billing portal on your server list, where you can also upgrade and download invoices. Payments are handled by Polar. Deleting a server cancels its plan and removes its machine and storage.`,
			question: "How does billing work?",
		},
		{
			answer:
				"For Counter-Strike 2, yes. Without a Game Server Login Token (GSLT) nobody can join over the internet. For Team Fortress 2 players can join without one, but the server isn't listed reliably in the server browser. Create a token at steamcommunity.com/dev/managegameservers and paste it during setup or later in the server's settings.",
			question: "Do I need a Steam game server token?",
		},
		hourly
			? {
					answer:
						"Usage billing charges each started hour the machine runs, because our provider bills whole hours: a 10-minute session counts as one hour. Sleeping hours are charged at the much lower sleeping rate.",
					question: "How is usage billing rounded?",
				}
			: null,
		{
			answer: `Yes. The whole platform, the panel and the API included, is public at github.com/${GITHUB_REPO} under the ${LICENSE_NAME} license. You can read the code, report a problem, or run it on your own machines with the self-hosting guide in the docs.`,
			question: "Is Alchemy open source?",
		},
		staticIp
			? {
					answer: `It is an optional add-on (${staticIpPriceText(hourly)}) that gives the server a fixed address. The address stays the same after every sleep, and players can wake a sleeping server just by joining. ${wakeGamesNote()} Without it the address may change each time the server wakes.`,
					question: "What does the Static IP add-on do?",
				}
			: null,
	];
	return entries.filter((entry): entry is BillingFaqEntry => entry !== null);
}
