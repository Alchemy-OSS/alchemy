import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import {
	formatCents,
	type Plan,
	planSupportsGame,
	STATIC_IP_ADDON,
} from "@alchemy/shared/plans";
import { valueSoldWith } from "@alchemy/shared/value-tier";
import { Check, Minus } from "lucide-react";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { Fragment } from "react";

import { GameIcon } from "@/components/game-icon";
import { JsonLd } from "@/components/json-ld";
import {
	type ComparePlan,
	ComparePlansTable,
	type CompareRow,
} from "@/components/marketing/compare-plans-table";
import { Faq } from "@/components/marketing/faq";
import { HostCompare } from "@/components/marketing/host-compare";
import {
	planGoodFor,
	STATIC_IP_PLAIN,
	WITHOUT_STATIC_IP_PLAIN,
} from "@/components/marketing/plain-copy";
import { PlanCards } from "@/components/marketing/plan-cards";
import { PlanSpecs } from "@/components/marketing/plan-specs";
import { PriceEstimator } from "@/components/marketing/price-estimator";
import { Section, SectionHeading } from "@/components/marketing/section";
import { ValuePlans } from "@/components/marketing/value-plans";
import { OpenRegionsSeed } from "@/components/open-regions-seed";
import { SiteFooter } from "@/components/site-footer";
import { pricingIntro } from "@/lib/billing-copy";
import { PLUS_LOCAL_TAX } from "@/lib/copy";
import { formatMemory, formatRate } from "@/lib/format";
import { gameSearchText } from "@/lib/game-search";
import { loadLivePrices, loadValueStock } from "@/lib/live-prices";
import {
	isRecommendedPlan,
	openPriceZones,
	planRegionsLabel,
	plansOnSale,
	showsHourly,
} from "@/lib/plans-view";
import { routes } from "@/lib/routes";
import { pricingFaq } from "@/lib/seo/faq";
import { faqPageJsonLd, pricingJsonLd } from "@/lib/seo/json-ld";
import { pageMetadata } from "@/lib/seo/metadata";
import { pricingSeo } from "@/lib/seo/pages";
import { SITE_URL } from "@/lib/site";
import { STATIC_IP_TITLE, wakeGamesNote } from "@/lib/static-ip";
import { valueCards } from "@/lib/value-tier";

/** Title and description follow the live billing mode (see `@/lib/live-prices`). */
export async function generateMetadata(): Promise<Metadata> {
	const { billingMode } = await loadLivePrices();
	return pageMetadata(
		pricingSeo(undefined, undefined, showsHourly(billingMode))
	);
}

interface Row {
	/** Hidden where only monthly plans are sold. */
	hourlyOnly?: true;
	label: string;
	/** A link under the label, for a row that sums up a longer list. */
	more?: { href: Route; label: string };
	value: (plan: Plan) => React.ReactNode;
}

const ROWS: Row[] = [
	{
		label: "Good for",
		more: {
			href: routes.games,
			label: `All ${OFFERED_GAME_LIST.length} games`,
		},
		value: (p) => planGoodFor(p),
	},
	{ label: "Monthly price", value: (p) => formatCents(p.priceMonthlyCents) },
	{
		hourlyOnly: true,
		label: "Usage: running",
		value: (p) => `${formatRate(p.priceHourlyCents)}/h`,
	},
	{
		hourlyOnly: true,
		label: "Usage: asleep",
		value: (p) => `${formatRate(p.priceHibernatedHourlyCents)}/h`,
	},
	{ label: "Memory", value: (p) => formatMemory(p.memoryMb) },
	{ label: "Storage for your world", value: (p) => `${p.volumeGb} GB` },
];

/**
 * Regions as one note when every plan is sold in the same places, else a
 * "Regions" row. Read at render: the open regions follow the live catalog.
 */
function compareRows(
	plans: readonly Plan[],
	hourly: boolean
): {
	rows: Row[];
	sharedRegions: string | null;
} {
	const labels = new Set(plans.map((plan) => planRegionsLabel(plan)));
	const sharedRegions = labels.size === 1 ? ([...labels][0] ?? null) : null;
	const rows = ROWS.filter((row) => hourly || !row.hourlyOnly);
	return {
		rows: sharedRegions
			? rows
			: [...rows, { label: "Regions", value: (p) => planRegionsLabel(p) }],
		sharedRegions,
	};
}

/** The plan facts, then one row per game, ready for the compare table. */
function compareTableRows(
	plans: readonly Plan[],
	rows: readonly Row[]
): CompareRow[] {
	const facts: CompareRow[] = rows.map((row) => ({
		cells: plans.map((plan) => (
			<Fragment key={plan.id}>{row.value(plan)}</Fragment>
		)),
		key: row.label,
		label: row.more ? (
			<span className="flex flex-col gap-1">
				<span className="text-muted-foreground">{row.label}</span>
				<Link
					className="text-[13px] text-foreground underline underline-offset-4 hover:text-primary"
					href={row.more.href}
				>
					{row.more.label}
				</Link>
			</span>
		) : (
			<span className="text-muted-foreground">{row.label}</span>
		),
		numeric: true,
	}));
	const games: CompareRow[] = OFFERED_GAME_LIST.map((game) => ({
		cells: plans.map((plan) => {
			const supported = planSupportsGame(plan, game);
			return (
				<SupportCell
					key={plan.id}
					recommended={supported && isRecommendedPlan(plan, game)}
					supported={supported}
				/>
			);
		}),
		key: game.id,
		label: (
			<span className="flex items-center gap-2">
				<GameIcon
					className="size-5 shrink-0 text-muted-foreground"
					gameId={game.id}
				/>
				{game.name}
			</span>
		),
		search: gameSearchText(game),
	}));
	return [...facts, ...games];
}

/** Live prices from the API (see `@/lib/live-prices`). */
export const revalidate = 300;

export default async function PricingPage() {
	const [{ billingMode, openLocations, staticIpOffered }, valueStock] =
		await Promise.all([loadLivePrices(), loadValueStock()]);
	// No hourly prices, estimator or hourly claims where only monthly plans are sold.
	const hourly = showsHourly(billingMode);
	// Billing questions: shown on the page and repeated in the FAQPage JSON-LD.
	const faq = pricingFaq(hourly);
	// Plans with a server size in an open region (Extra Large has none on Azure).
	const plans = plansOnSale();
	const comparePlans: ComparePlan[] = plans.map((plan) => ({
		id: plan.id,
		name: plan.name,
	}));
	const { rows: compare, sharedRegions } = compareRows(plans, hourly);
	const zones = openPriceZones();
	// Value (#99) is sold with monthly subscriptions, from the live offers.
	const valuePlans = valueSoldWith(billingMode) ? valueCards(valueStock) : [];
	return (
		<>
			<Section className="pb-12 sm:pb-16">
				<SectionHeading
					as="h1"
					className="pt-6 sm:pt-10"
					description={pricingIntro(hourly)}
					title="One machine per server. No surprises."
				/>
				<OpenRegionsSeed locations={openLocations} />
				<PlanCards hourly={hourly} />
			</Section>

			<ValuePlans cards={valuePlans} />

			{hourly ? <PriceEstimator /> : null}

			<HostCompare hourly={hourly} />

			<Section className="pt-0 pb-12 sm:pt-0 sm:pb-16">
				<h2 className="mb-6 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
					Compare plans
				</h2>
				<ComparePlansTable
					plans={comparePlans}
					rows={compareTableRows(plans, compare)}
				/>
				<p className="mt-4 text-[13px] text-muted-foreground">
					{sharedRegions ? `Every plan runs in ${sharedRegions}. ` : null}
					{zones.length > 1
						? `Europe is the base price; each plan lists what ${zones
								.slice(1)
								.map((zone) => zone.name)
								.join(" and ")} add. `
						: null}
					{PLUS_LOCAL_TAX}
				</p>
				<PlanSpecs className="mt-3" plans={plans} />
			</Section>

			{staticIpOffered ? <StaticIpSection hourly={hourly} /> : null}

			<Section className="pt-0 sm:pt-0">
				<h2 className="mb-6 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
					Billing questions
				</h2>
				<Faq items={faq} />
			</Section>
			<JsonLd data={pricingJsonLd(plans, SITE_URL)} />
			<JsonLd data={faqPageJsonLd(faq)} />
			<SiteFooter />
		</>
	);
}

/** The Static IP add-on, where the platform sells it. */
function StaticIpSection({ hourly }: { hourly: boolean }) {
	return (
		<Section className="pt-0 pb-12 sm:pt-0 sm:pb-16">
			<h2 className="mb-6 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
				Add-ons
			</h2>
			<div className="grid gap-4 rounded-xl bg-card p-5 sm:grid-cols-[1fr_auto] sm:items-start">
				<div>
					<h3 className="font-medium text-[15px]">{STATIC_IP_TITLE}</h3>
					<p className="mt-1 max-w-2xl text-muted-foreground text-sm">
						{STATIC_IP_PLAIN} {wakeGamesNote()} {WITHOUT_STATIC_IP_PLAIN}
					</p>
				</div>
				<div className="tabular-nums sm:text-right">
					<p>
						<span className="font-semibold text-xl tracking-[-0.02em]">
							{formatCents(STATIC_IP_ADDON.priceMonthlyCents)}
						</span>
						<span className="text-muted-foreground text-sm">/mo</span>
					</p>
					{hourly ? (
						<p className="mt-1 text-[13px] text-muted-foreground">
							or {formatRate(STATIC_IP_ADDON.priceHourlyCents)}/h for every hour
							the server exists
						</p>
					) : null}
				</div>
			</div>
		</Section>
	);
}

function SupportCell({
	supported,
	recommended,
}: {
	supported: boolean;
	recommended: boolean;
}) {
	if (recommended) {
		return (
			<span className="flex items-center gap-1.5 text-muted-foreground">
				<Check aria-hidden className="size-3.5" />
				Recommended
			</span>
		);
	}
	if (supported) {
		return (
			<span className="text-muted-foreground">
				<Check aria-hidden className="size-3.5" />
				<span className="sr-only">Supported</span>
			</span>
		);
	}
	return (
		<span className="text-muted-foreground/50">
			<Minus aria-hidden className="size-3.5" />
			<span className="sr-only">Not supported</span>
		</span>
	);
}
