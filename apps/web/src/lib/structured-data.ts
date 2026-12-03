import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";
import type { Plan } from "@alchemy/shared/plans";

import { BRAND } from "@/lib/branding";
import { gameNamesSentence } from "@/lib/copy";

/** JSON-LD for search engines (v5 H9): FAQ and plan offers. */

const LESS_THAN = /</g;

/** JSON for a `<script type="application/ld+json">` (no `</script>` breakout). */
export function serializeJsonLd(value: unknown): string {
	return JSON.stringify(value).replace(LESS_THAN, "\\u003c");
}

/** FAQPage from question/answer pairs; non-text answers are skipped. */
export function faqJsonLd(
	items: readonly { answer: unknown; question: string }[]
): Record<string, unknown> {
	const textItems = items.filter(
		(item): item is { answer: string; question: string } =>
			typeof item.answer === "string"
	);
	return {
		"@context": "https://schema.org",
		"@type": "FAQPage",
		mainEntity: textItems.map((item) => ({
			"@type": "Question",
			acceptedAnswer: { "@type": "Answer", text: item.answer },
			name: item.question,
		})),
	};
}

/** One `Product` with an `Offer` per plan on sale (monthly price, USD). */
export function plansJsonLd(
	plans: readonly Plan[],
	siteUrl: string | null
): Record<string, unknown> {
	const url = siteUrl ? `${siteUrl}/pricing` : undefined;
	return {
		"@context": "https://schema.org",
		"@type": "Product",
		description: `Game servers for ${gameNamesSentence(HOSTED_GAME_LIST, HOSTED_GAME_LIST.length)}, each on a machine of its own that sleeps when nobody plays.`,
		name: `${BRAND.name} game server hosting`,
		offers: plans.map((plan) => ({
			"@type": "Offer",
			name: plan.name,
			price: (plan.priceMonthlyCents / 100).toFixed(2),
			priceCurrency: "USD",
			...(url ? { url } : {}),
		})),
	};
}
