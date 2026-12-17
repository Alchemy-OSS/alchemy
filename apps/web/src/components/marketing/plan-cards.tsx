"use client";

import { formatCents, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";
import {
	isPlanPausedInZone,
	SALE_PAUSED_LABEL,
} from "@alchemy/shared/sale-pauses";
import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { Check } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";

import { PriceTag } from "@/components/price-tag";
import {
	BILLED_PER_STARTED_HOUR,
	PLUS_LOCAL_TAX,
	USAGE_MINIMUM_NOTE,
} from "@/lib/copy";
import { formatRate, HOURS_PER_MONTH } from "@/lib/format";
import { type Billing, readBilling } from "@/lib/marketing-choices";
import {
	FREE_PRICE_LABEL,
	isFreeBilling,
	POPULAR_PLAN_ID,
	plansOnSale,
	SHOWN_ZONES,
	shortPlanName,
} from "@/lib/plans-view";
import { routes } from "@/lib/routes";
import { useCatalog, useLivePrices, useOpenRegions } from "@/lib/use-billing";
import { useUrlParam } from "@/lib/use-url-param";

import { planMemoryText } from "./plain-copy";
import { PlanRegionPrices } from "./plan-region-prices";

/** Monthly or hourly prices on the cards, where usage billing is sold. */
function BillingSwitch({
	billing,
	onChange,
}: {
	billing: Billing;
	onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
}) {
	return (
		<fieldset className="inline-flex rounded-full bg-muted p-1">
			<legend className="sr-only">Billing model</legend>
			{(
				[
					["monthly", "Monthly"],
					["usage", "Usage (hourly)"],
				] as const
			).map(([value, label]) => (
				<label
					className={cn(
						"cursor-pointer rounded-full px-4 py-1.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
						billing === value
							? "bg-background text-foreground shadow-sm"
							: "text-muted-foreground hover:text-foreground"
					)}
					key={value}
				>
					<input
						checked={billing === value}
						className="sr-only"
						name="billing"
						onChange={onChange}
						type="radio"
						value={value}
					/>
					{label}
				</label>
			))}
		</fieldset>
	);
}

/**
 * The pricing page's plan cards. `hourly` (`showsHourly`, read on the
 * server) adds the Monthly / Usage (hourly) switch; without it the cards
 * show monthly prices only, whatever the address says.
 */
export function PlanCards({ hourly }: { hourly: boolean }) {
	// In the address (`?billing=usage`), so reload and Back keep it.
	const [billingParam, setBilling] = useUrlParam<Billing>(
		"billing",
		readBilling,
		"monthly"
	);
	const billing: Billing = hourly ? billingParam : "monthly";
	const catalog = useCatalog();
	const free = isFreeBilling(catalog.data?.billingMode);
	// Live prices; plans the price watch paused show as unavailable there.
	const { salePauses } = useLivePrices();
	// Only plans with a server size in an open region (no dead Deploy button).
	const open = useOpenRegions();
	const plans = plansOnSale(SELLABLE_PLAN_LIST, open);
	const onBillingChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setBilling(readBilling(event.target.value)),
		[setBilling]
	);

	return (
		<div>
			{hourly || free ? (
				<div className="mb-8 flex flex-col items-start gap-3">
					{hourly ? (
						<BillingSwitch billing={billing} onChange={onBillingChange} />
					) : null}
					{free ? (
						<p className="text-[13px] text-muted-foreground">
							{FREE_PRICE_LABEL}.
						</p>
					) : null}
				</div>
			) : null}

			<div
				className={cn(
					"grid gap-3 sm:grid-cols-2",
					plans.length === 3 ? "lg:grid-cols-3" : "xl:grid-cols-4"
				)}
			>
				{plans.map((plan) => {
					const popular = plan.id === POPULAR_PLAN_ID;
					const pausedIn = SHOWN_ZONES.filter((zone) =>
						isPlanPausedInZone(salePauses, plan.id, zone.id)
					).map((zone) => zone.name);
					return (
						<div
							className={cn(
								"flex flex-col rounded-2xl p-6 sm:p-8",
								popular ? "bg-foreground/[0.06]" : "bg-card"
							)}
							key={plan.id}
						>
							<h3 className="flex items-center gap-2 font-medium text-[15px]">
								{plan.name}
								{popular ? (
									<span className="rounded-full bg-background px-2 py-0.5 font-medium text-xs">
										Popular
									</span>
								) : null}
								{pausedIn.length > 0 ? (
									<span className="rounded-full border px-2 py-0.5 font-medium text-xs">
										{SALE_PAUSED_LABEL}
									</span>
								) : null}
							</h3>
							{pausedIn.length > 0 ? (
								<p className="mt-1 text-[13px] text-muted-foreground">
									Not sold in {pausedIn.join(", ")} right now while we update
									its price.
								</p>
							) : null}
							<PriceTag className="mt-4" free={free}>
								{billing === "monthly" ? (
									<p>
										<span className="font-[450] text-5xl tracking-[-0.05em]">
											{formatCents(plan.priceMonthlyCents)}
										</span>
										<span className="ml-1.5 text-muted-foreground text-sm">
											/mo
										</span>
									</p>
								) : (
									<>
										<p>
											<span className="font-[450] text-5xl tracking-[-0.05em]">
												{formatRate(plan.priceHourlyCents)}
											</span>
											<span className="ml-1.5 text-muted-foreground text-sm">
												/h
											</span>
										</p>
										<p className="mt-1 text-[13px] text-muted-foreground">
											{formatRate(plan.priceHibernatedHourlyCents)}/h while
											asleep (≈
											{formatCents(
												plan.priceHibernatedHourlyCents * HOURS_PER_MONTH
											)}
											/mo)
										</p>
									</>
								)}
							</PriceTag>
							<ul className="mt-6 flex-1 space-y-2.5 pt-6 text-sm">
								{[
									planMemoryText(plan),
									`${plan.volumeGb} GB for your world and files`,
								].map((feature) => (
									<li className="flex items-start gap-2" key={feature}>
										<Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
										{feature}
									</li>
								))}
							</ul>
							<PlanRegionPrices
								billing={billing}
								className="mt-6"
								open={open}
								plan={plan}
							/>
							<Link
								className={cn(
									buttonVariants({
										variant: popular ? "default" : "outline",
									}),
									"mt-8 h-10 self-start rounded-full px-4"
								)}
								href={routes.deploy({ plan: plan.id })}
							>
								Deploy {shortPlanName(plan)}
							</Link>
						</div>
					);
				})}
			</div>
			<p className="mt-4 text-[13px] text-muted-foreground">
				{billing === "usage"
					? `${BILLED_PER_STARTED_HOUR} ${USAGE_MINIMUM_NOTE} `
					: null}
				{PLUS_LOCAL_TAX}
			</p>
		</div>
	);
}
