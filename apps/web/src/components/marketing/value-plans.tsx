import { formatCents } from "@alchemy/shared/plans";
import { TIER_COPY } from "@alchemy/shared/value-tier";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { Check } from "lucide-react";
import Link from "next/link";

import { PLUS_LOCAL_TAX } from "@/lib/copy";
import { routes } from "@/lib/routes";
import type { ValueCard } from "@/lib/value-tier";

import { planMemoryText } from "./plain-copy";
import { Section } from "./section";

const { performance } = TIER_COPY;

/** Where Value is sold, and what the regular plans are. */
const VALUE_NOTE = `Value is billed monthly and available in our Azure regions while spare capacity lasts. The plans above are ${performance.name}: ${performance.line}`;

/**
 * The Value plans of the pricing page (issue #99): Small and Medium on
 * spare cloud capacity, from the live offers. Nothing shows when the API
 * sells no Value.
 */
export function ValuePlans({ cards }: { cards: readonly ValueCard[] }) {
	if (cards.length === 0) {
		return null;
	}
	return (
		<Section className="pt-0 pb-12 sm:pt-0 sm:pb-16" id="value">
			<h2 className="mb-2 font-[450] text-2xl tracking-[-0.045em] sm:text-[32px]">
				Value plans
			</h2>
			<p className="mb-8 max-w-xl text-muted-foreground">
				{TIER_COPY.value.line}
			</p>
			<div className="grid gap-3 sm:grid-cols-2">
				{cards.map((card) => (
					<ValuePlanCard card={card} key={card.offer.planId} />
				))}
			</div>
			<p className="mt-4 max-w-2xl text-[13px] text-muted-foreground">
				{VALUE_NOTE} {PLUS_LOCAL_TAX}
			</p>
		</Section>
	);
}

function ValuePlanCard({ card }: { card: ValueCard }) {
	const { cities, offer, plan } = card;
	return (
		<div className="flex flex-col rounded-2xl bg-card p-6 sm:p-8">
			<h3 className="font-medium text-[15px]">{offer.name}</h3>
			<p className="mt-4">
				<span className="font-[450] text-5xl tracking-[-0.05em]">
					{formatCents(offer.priceMonthlyCents)}
				</span>
				<span className="ml-1.5 text-muted-foreground text-sm">/mo</span>
			</p>
			<ul className="mt-6 flex-1 space-y-2.5 pt-6 text-sm">
				{[
					planMemoryText(offer),
					`${offer.volumeGb} GB for your world and files`,
					`${offer.vcpu} vCPU`,
				].map((feature) => (
					<li className="flex items-start gap-2" key={feature}>
						<Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
						{feature}
					</li>
				))}
			</ul>
			<p className="mt-6 text-[13px] text-muted-foreground">
				In {cities.join(", ")}
			</p>
			<Link
				className={cn(
					buttonVariants({ variant: "outline" }),
					"mt-8 h-10 self-start rounded-full px-4"
				)}
				href={routes.deploy({ plan: plan.id })}
			>
				Deploy {offer.name}
			</Link>
		</div>
	);
}
