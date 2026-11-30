import type { GameDefinition } from "@alchemy/shared/games";
import { GITHUB_URL, TAGLINE } from "@alchemy/shared/github";
import { type Plan, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import { planPlainLine } from "@/components/marketing/plain-copy";
import { routes } from "@/lib/routes";
import { SITE_URL } from "@/lib/site";

import { absoluteUrl, SITE_NAME } from "./metadata";
import { homeSeo, plansForGame } from "./pages";

/**
 * JSON-LD builders for the public pages. Every block describes what the page
 * shows: names, prices and FAQ text come from the same data the page
 * renders. No ratings or reviews: we have none (Google penalises made-up
 * ones). Rendered with `components/json-ld.tsx`, which escapes "<".
 */

type JsonLdObject = Record<string, unknown>;

const CONTEXT = "https://schema.org";

/** Price of an Offer: dollars with two decimals, from cents. */
export function offerPrice(cents: number): string {
	return (cents / 100).toFixed(2);
}

function organizationId(siteUrl: string | null): string {
	return `${absoluteUrl(routes.home, siteUrl)}#organization`;
}

/** The Organization node, referenced by id from the other blocks. */
export function organizationNode(siteUrl: string | null): JsonLdObject {
	return {
		"@id": organizationId(siteUrl),
		"@type": "Organization",
		logo: absoluteUrl("/icon-512.png", siteUrl),
		name: SITE_NAME,
		sameAs: [GITHUB_URL],
		url: absoluteUrl(routes.home, siteUrl),
	};
}

/** Root layout: Organization and WebSite (every page). */
export function siteJsonLd(siteUrl: string | null): JsonLdObject {
	return {
		"@context": CONTEXT,
		"@graph": [
			organizationNode(siteUrl),
			{
				"@id": `${absoluteUrl(routes.home, siteUrl)}#website`,
				"@type": "WebSite",
				description: TAGLINE,
				name: SITE_NAME,
				publisher: { "@id": organizationId(siteUrl) },
				url: absoluteUrl(routes.home, siteUrl),
			},
		],
	};
}

/** One monthly Offer per plan, linked to a page where it can be bought. */
export function planOffers(
	plans: readonly Plan[],
	url: string
): JsonLdObject[] {
	return plans.map((plan) => ({
		"@type": "Offer",
		name: plan.name,
		price: offerPrice(plan.priceMonthlyCents),
		priceCurrency: "USD",
		priceSpecification: {
			"@type": "UnitPriceSpecification",
			price: offerPrice(plan.priceMonthlyCents),
			priceCurrency: "USD",
			unitText: "MONTH",
		},
		url,
	}));
}

/** Home: the platform as a web app sold by plan. */
export function softwareApplicationJsonLd(input: {
	description: string;
	plans: readonly Plan[];
	siteUrl: string | null;
}): JsonLdObject {
	const { siteUrl } = input;
	return {
		"@context": CONTEXT,
		"@type": "SoftwareApplication",
		applicationCategory: "GameApplication",
		description: input.description,
		isAccessibleForFree: false,
		name: SITE_NAME,
		offers: planOffers(input.plans, absoluteUrl(routes.pricing, siteUrl)),
		operatingSystem: "Web",
		publisher: { "@id": organizationId(siteUrl) },
		url: absoluteUrl(routes.home, siteUrl),
	};
}

/**
 * {@link softwareApplicationJsonLd} for this deployment's home page, with the
 * plans the home page shows.
 */
export function homeAppJsonLd(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): JsonLdObject {
	return softwareApplicationJsonLd({
		description: homeSeo().description,
		plans,
		siteUrl: SITE_URL,
	});
}

/** Pricing: one Product per plan on sale, each with its monthly Offer. */
export function pricingJsonLd(
	plans: readonly Plan[],
	siteUrl: string | null
): JsonLdObject {
	const url = absoluteUrl(routes.pricing, siteUrl);
	return {
		"@context": CONTEXT,
		"@graph": plans.map((plan) => ({
			"@type": "Product",
			brand: { "@id": organizationId(siteUrl) },
			description: `${plan.name} game server plan: ${planPlainLine(plan)}.`,
			name: `${SITE_NAME} ${plan.name} plan`,
			offers: planOffers([plan], url)[0],
		})),
	};
}

/** Game page: "<Game> server hosting" with the plans that can run it, and its breadcrumbs. */
export function gameJsonLd(input: {
	game: GameDefinition;
	plans: readonly Plan[];
	siteUrl: string | null;
}): JsonLdObject {
	const { game, siteUrl } = input;
	const url = absoluteUrl(routes.game(game.id), siteUrl);
	return {
		"@context": CONTEXT,
		"@graph": [
			{
				"@type": "Product",
				brand: { "@id": organizationId(siteUrl) },
				description: game.description,
				name: `${game.name} server hosting`,
				offers: planOffers(plansForGame(game, input.plans), url),
				url,
			},
			breadcrumbNode(gameBreadcrumbs(game), siteUrl),
		],
	};
}

export interface Crumb {
	label: string;
	/** Path from the site root; the last crumb is the page itself. */
	path: string;
}

/** Home > Games > <Game>, as the visible breadcrumb shows it. */
export function gameBreadcrumbs(game: Pick<GameDefinition, "id" | "name">) {
	return [
		{ label: "Home", path: routes.home },
		{ label: "Games", path: `${routes.home}#games` },
		{ label: game.name, path: routes.game(game.id) },
	] as const satisfies readonly Crumb[];
}

export function breadcrumbNode(
	crumbs: readonly Crumb[],
	siteUrl: string | null
): JsonLdObject {
	return {
		"@type": "BreadcrumbList",
		itemListElement: crumbs.map((crumb, index) => ({
			"@type": "ListItem",
			item: absoluteUrl(crumb.path, siteUrl),
			name: crumb.label,
			position: index + 1,
		})),
	};
}

/** FAQPage from the question and answer texts the page shows. */
export function faqPageJsonLd(
	items: readonly { answer: string; question: string }[]
): JsonLdObject {
	return {
		"@context": CONTEXT,
		"@type": "FAQPage",
		mainEntity: items.map((item) => ({
			"@type": "Question",
			acceptedAnswer: { "@type": "Answer", text: item.answer },
			name: item.question,
		})),
	};
}
