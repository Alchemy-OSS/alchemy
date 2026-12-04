"use client";

import type {
	CapacityUnavailableDetails,
	PlanAvailabilityResponse,
	SoldOutAlternative,
} from "@alchemy/shared/availability";
import type { GameDefinition } from "@alchemy/shared/games";
import {
	getPlan,
	LOCATIONS,
	type Plan,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { PackageX } from "lucide-react";
import { useCallback } from "react";

import { LocationName } from "@/components/location-flag";
import { PriceTag } from "@/components/price-tag";
import { WaitlistForm } from "@/components/waitlist-form";
import { capacityMessage, soldOutSuggestions } from "@/lib/availability";
import {
	type BillingMode,
	isFreeBilling,
	planPriceLabel,
	shortPlanName,
} from "@/lib/plans-view";
import { useLivePrices } from "@/lib/use-billing";

/** Picks one suggestion: the wizard switches its plan and region to it. */
export type PickAlternative = (alternative: SoldOutAlternative) => void;

/** The plans the wizard offers for `game` (all plans on sale when none is chosen). */
export function plansForGame(game: GameDefinition | undefined): Plan[] {
	return game
		? SELLABLE_PLAN_LIST.filter((plan) => planSupportsGame(plan, game))
		: SELLABLE_PLAN_LIST;
}

/**
 * What to buy instead of a plan that is sold out in a region (v5 B3): the
 * same plan in the nearest region that has it, then the next plan up in
 * the same region, each with its price there. Shown on the region step
 * for a sold-out region and after the API refuses a create with 409
 * `capacity_unavailable`.
 */
export function SoldOutOptions({
	alternatives,
	billingMode,
	onPick,
}: {
	alternatives: readonly SoldOutAlternative[];
	billingMode: BillingMode;
	onPick: PickAlternative;
}) {
	if (alternatives.length === 0) {
		return (
			<p className="text-[13px] text-muted-foreground">
				Nothing similar is in stock right now. New machines come in all the
				time, so try again in a little while or get notified.
			</p>
		);
	}
	return (
		<ul aria-label="In stock instead" className="divide-y divide-border">
			{alternatives.map((option) => (
				<SoldOutOption
					billingMode={billingMode}
					key={option.kind}
					onPick={onPick}
					option={option}
				/>
			))}
		</ul>
	);
}

function SoldOutOption({
	billingMode,
	onPick,
	option,
}: {
	billingMode: BillingMode;
	onPick: PickAlternative;
	option: SoldOutAlternative;
}) {
	const pick = useCallback(() => onPick(option), [onPick, option]);
	const plan = getPlan(option.planId);
	if (!plan) {
		return null;
	}
	const location = LOCATIONS[option.location];
	const samePlan = option.kind === "same_plan_elsewhere";
	const name = shortPlanName(plan);
	return (
		<li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
			<div className="min-w-0 text-sm">
				<p className="flex flex-wrap items-center gap-1 font-medium">
					{name} in <LocationName location={location} />
				</p>
				<p className="text-[13px] text-muted-foreground">
					{samePlan
						? "Same plan, in the nearest region that has it"
						: "Next plan up, in the same region"}
				</p>
			</div>
			<div className="flex shrink-0 items-center gap-3">
				<PriceTag
					className="font-medium text-sm"
					free={isFreeBilling(billingMode)}
				>
					{planPriceLabel(option, billingMode)}
				</PriceTag>
				<Button onClick={pick} size="sm" type="button" variant="outline">
					{samePlan ? `Use ${location.city}` : `Switch to ${name}`}
				</Button>
			</div>
		</li>
	);
}

/**
 * The API refused the create for capacity (v5 B3): say so plainly, offer
 * what is in stock instead when the plan is sold out, and keep the
 * waitlist. Picking a suggestion switches the draft to it and hides the
 * notice, so the user can deploy again.
 */
export function CapacityNotice({
	availability,
	billingMode,
	details,
	game,
	onPick,
}: {
	availability: PlanAvailabilityResponse | undefined;
	billingMode: BillingMode;
	details: CapacityUnavailableDetails | null;
	game: GameDefinition;
	onPick: PickAlternative;
}) {
	const { salePauses } = useLivePrices();
	if (!details) {
		return null;
	}
	const soldOut = details.reason === "sold_out";
	return (
		<Alert className="mt-8" role="status">
			<PackageX />
			<AlertTitle>Not available right now</AlertTitle>
			<AlertDescription className="grid gap-3">
				<p>{capacityMessage(details)}</p>
				{soldOut ? (
					<SoldOutOptions
						alternatives={soldOutSuggestions({
							availability,
							details,
							location: details.location,
							planId: details.planId,
							plans: plansForGame(game),
							salePauses,
						})}
						billingMode={billingMode}
						onPick={onPick}
					/>
				) : null}
				<WaitlistForm
					gameId={game.id}
					location={details.location}
					planId={soldOut ? details.planId : undefined}
					reason={
						details.reason === "region_closed"
							? "region_coming_soon"
							: "sold_out"
					}
					title="Get notified"
				/>
			</AlertDescription>
		</Alert>
	);
}
