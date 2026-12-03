import { HOSTED_GAME_LIST } from "@alchemy/shared/game-templates";
import {
	formatCents,
	type Plan,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
	STATIC_IP_ADDON,
} from "@alchemy/shared/plans";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import { Check, Minus } from "lucide-react";
import type { Metadata } from "next";

import { BetaBadge } from "@/components/beta-badge";
import { GameIcon } from "@/components/game-icon";
import { JsonLd } from "@/components/json-ld";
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
import { SiteFooter } from "@/components/site-footer";
import { comingSoonSummary } from "@/lib/availability";
import { formatMemory, formatRate } from "@/lib/format";
import { loadLivePrices } from "@/lib/live-prices";
import { isRecommendedPlan, planRegionsLabel } from "@/lib/plans-view";
import { pricingFaq } from "@/lib/seo/faq";
import { faqPageJsonLd, pricingJsonLd } from "@/lib/seo/json-ld";
import { pageMetadata } from "@/lib/seo/metadata";
import { pricingSeo } from "@/lib/seo/pages";
import { SITE_URL } from "@/lib/site";
import { STATIC_IP_TITLE, wakeGamesNote } from "@/lib/static-ip";

export const metadata: Metadata = pageMetadata(pricingSeo());

/** Billing questions: shown on the page and repeated in the FAQPage JSON-LD. */
const PRICING_FAQ = pricingFaq();

interface Row {
	label: string;
	value: (plan: Plan) => React.ReactNode;
}

const ROWS: Row[] = [
	{ label: "Good for", value: (p) => planGoodFor(p) },
	{ label: "Monthly price", value: (p) => formatCents(p.priceMonthlyCents) },
	{
		label: "Usage: running",
		value: (p) => `${formatRate(p.priceHourlyCents)}/h`,
	},
	{
		label: "Usage: asleep",
		value: (p) => `${formatRate(p.priceHibernatedHourlyCents)}/h`,
	},
	{ label: "Memory", value: (p) => formatMemory(p.memoryMb) },
	{ label: "Storage for your world", value: (p) => `${p.volumeGb} GB` },
];

/** Regions as one note when every plan is sold in the same places. */
const REGION_LABELS = new Set(SELLABLE_PLAN_LIST.map(planRegionsLabel));
const SHARED_REGIONS =
	REGION_LABELS.size === 1 ? ([...REGION_LABELS][0] ?? null) : null;
const COMPARE_ROWS: Row[] = SHARED_REGIONS
	? ROWS
	: [...ROWS, { label: "Regions", value: (p) => planRegionsLabel(p) }];

/** First column stays put while the plan columns scroll on phones. */
const STICKY_CELL = "sticky left-0 z-10 bg-background";

/** Live prices from the API (see `@/lib/live-prices`). */
export const revalidate = 300;

export default async function PricingPage() {
	await loadLivePrices();
	return (
		<>
			<Section className="pb-12 sm:pb-16">
				<SectionHeading
					as="h1"
					className="pt-6 sm:pt-10"
					description="Pay a flat monthly price, or by the running hour."
					title="One machine per server. No surprises."
				/>
				<PlanCards />
			</Section>

			<Section className="pt-0 pb-12 sm:pt-0 sm:pb-16" id="estimate">
				<h2 className="mb-2 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
					What will it cost me?
				</h2>
				<p className="mb-8 max-w-xl text-muted-foreground">
					Pick a plan, then drag to how many hours a day your server is online.
				</p>
				<PriceEstimator />
			</Section>

			<HostCompare />

			<Section className="pt-0 pb-12 sm:pt-0 sm:pb-16">
				<h2 className="mb-6 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
					Compare plans
				</h2>
				<Table className="min-w-[640px]">
					<TableHeader>
						<TableRow>
							<TableHead
								className={cn(STICKY_CELL, "min-w-36 text-muted-foreground")}
							>
								Plan
							</TableHead>
							{SELLABLE_PLAN_LIST.map((plan) => (
								<TableHead
									className="min-w-28 py-4 font-[450] text-foreground text-lg tracking-[-0.03em]"
									key={plan.id}
								>
									{plan.name}
								</TableHead>
							))}
						</TableRow>
					</TableHeader>
					<TableBody>
						{COMPARE_ROWS.map((row) => (
							<TableRow key={row.label}>
								<TableCell className={cn(STICKY_CELL, "text-muted-foreground")}>
									{row.label}
								</TableCell>
								{SELLABLE_PLAN_LIST.map((plan) => (
									<TableCell className="tabular-nums" key={plan.id}>
										{row.value(plan)}
									</TableCell>
								))}
							</TableRow>
						))}
						{HOSTED_GAME_LIST.map((game) => (
							<TableRow key={game.id}>
								<TableCell className={STICKY_CELL}>
									<span className="flex items-center gap-2">
										<GameIcon
											className="size-5 text-muted-foreground"
											gameId={game.id}
										/>
										{game.name}
										<BetaBadge game={game} />
									</span>
								</TableCell>
								{SELLABLE_PLAN_LIST.map((plan) => {
									const supported = planSupportsGame(plan, game);
									const recommended =
										supported && isRecommendedPlan(plan, game);
									return (
										<TableCell key={plan.id}>
											<SupportCell
												recommended={recommended}
												supported={supported}
											/>
										</TableCell>
									);
								})}
							</TableRow>
						))}
					</TableBody>
				</Table>
				<p className="mt-4 text-[13px] text-muted-foreground">
					{SHARED_REGIONS ? `Every plan runs in ${SHARED_REGIONS}. ` : null}
					{comingSoonSummary()} are coming soon. Prices in USD, excluding tax.
				</p>
				<PlanSpecs className="mt-3" plans={SELLABLE_PLAN_LIST} />
			</Section>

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
						<p className="mt-1 text-[13px] text-muted-foreground">
							or {formatRate(STATIC_IP_ADDON.priceHourlyCents)}/h for every hour
							the server exists
						</p>
					</div>
				</div>
			</Section>

			<Section className="pt-0 sm:pt-0">
				<h2 className="mb-6 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
					Billing questions
				</h2>
				<Faq items={PRICING_FAQ} />
			</Section>
			<JsonLd data={pricingJsonLd(SELLABLE_PLAN_LIST, SITE_URL)} />
			<JsonLd data={faqPageJsonLd(PRICING_FAQ)} />
			<SiteFooter />
		</>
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
