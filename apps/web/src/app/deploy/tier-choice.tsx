"use client";

import { formatCents, type Plan } from "@alchemy/shared/plans";
import {
	type CapacityTier,
	CapacityTierSchema,
	isValueInStock,
	TIER_COPY,
	type ValueOfferDto,
	valueSoldWith,
} from "@alchemy/shared/value-tier";
import { type Dispatch, type SetStateAction, useCallback } from "react";

import { ChoiceCard } from "@/components/choice-card";
import { type BillingMode, planPriceLabel, serverPlan } from "@/lib/plans-view";
import { useValueStock } from "@/lib/use-billing";
import { chosenTier, valueOfferHere } from "@/lib/value-tier";

import type { DeployDraft } from "./deploy-state";

/** The tier choice of the draft's plan and region (issue #99). */
export interface TierState {
	/** The tier the draft deploys on; null where Value is not sold there. */
	chosen: CapacityTier | null;
	/** Value is in stock there right now. */
	inStock: boolean;
	/** The plan's Value offer there, or null. */
	offer: ValueOfferDto | null;
	onChange: (tier: string) => void;
}

/**
 * The draft's tier, from the live Value stock. Value is sold with monthly
 * subscriptions only, so other billing modes and trials get no choice. The
 * pick lives in the draft (and so in the address) and survives navigation.
 */
export function useCapacityTier(
	draft: DeployDraft,
	setDraft: Dispatch<SetStateAction<DeployDraft>>,
	billingMode: BillingMode
): TierState {
	const sold = valueSoldWith(billingMode) && !draft.trial;
	const { data } = useValueStock(sold);
	const onChange = useCallback(
		(value: string) => {
			const tier = CapacityTierSchema.safeParse(value);
			if (tier.success) {
				setDraft((d) => ({ ...d, capacityTier: tier.data }));
			}
		},
		[setDraft]
	);
	const stock = sold ? data : null;
	const { location, planId } = draft;
	const offer = valueOfferHere(stock, planId, location);
	return {
		chosen: chosenTier(draft.capacityTier, stock, planId, location),
		inStock: isValueInStock(stock, planId ?? "", location ?? ""),
		offer,
		onChange,
	};
}

/**
 * Value or Performance for the chosen plan and region. Value shows while it
 * is in stock there; otherwise Performance is the one choice, described
 * on its own merits.
 */
export function TierChoice({
	billingMode,
	location,
	plan,
	tier,
}: {
	billingMode: BillingMode;
	location: string | null;
	plan: Plan | undefined;
	tier: TierState;
}) {
	const { chosen, inStock, offer, onChange } = tier;
	if (!(chosen && offer && plan)) {
		return null;
	}
	const performance = serverPlan({ location, planId: plan.id }) ?? plan;
	return (
		<fieldset className="mt-8 pt-6">
			<legend className="mb-3 font-medium text-sm">Capacity</legend>
			<div className="grid gap-2 sm:grid-cols-2">
				{inStock ? (
					<TierCard
						checked={chosen === "value"}
						onSelect={onChange}
						price={`${formatCents(offer.priceMonthlyCents)}/mo`}
						tier="value"
					/>
				) : null}
				<TierCard
					checked={chosen === "performance"}
					onSelect={onChange}
					price={planPriceLabel(performance, billingMode)}
					tier="performance"
				/>
			</div>
		</fieldset>
	);
}

function TierCard({
	checked,
	onSelect,
	price,
	tier,
}: {
	checked: boolean;
	onSelect: (tier: string) => void;
	price: string;
	tier: CapacityTier;
}) {
	const { line, name } = TIER_COPY[tier];
	return (
		<ChoiceCard
			checked={checked}
			name="capacityTier"
			onSelect={onSelect}
			value={tier}
		>
			<span className="flex items-baseline justify-between gap-3 font-medium text-sm">
				{name}
				<span className="tabular-nums">{price}</span>
			</span>
			<span className="mt-1 text-[13px] text-muted-foreground">{line}</span>
		</ChoiceCard>
	);
}
