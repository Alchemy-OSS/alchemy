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
	type LocationId,
	type PlanId,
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

import { PriceTag } from "@/components/price-tag";
import { capacityMessage, soldOutSuggestions } from "@/lib/availability";
import { planNameFor } from "@/lib/plan-names";
import { type BillingMode, planPriceLabel } from "@/lib/plans-view";

/**
 * What to buy instead of a plan that is sold out in a region (v5 B3,
 * go-live): the same plan in the nearest region that has it, then the next
 * plan up in the same region, each with its price there. Shown on the
 * region step when a sold-out region is picked and after the API refuses a
 * create with 409 `capacity_unavailable`.
 */
export function SoldOutOptions({
	alternatives,
	billingMode,
	gameId,
	onPickLocation,
	onPickPlan,
}: {
	alternatives: readonly SoldOutAlternative[];
	billingMode: BillingMode;
	gameId: GameDefinition["id"] | undefined;
	onPickLocation: (location: LocationId) => void;
	onPickPlan: (planId: PlanId) => void;
}) {
	if (alternatives.length === 0) {
		return (
			<p className="text-[13px] text-muted-foreground">
				Nothing similar is in stock right now. New machines come in all the
				time, so please try again in a little while.
			</p>
		);
	}
	return (
		<ul aria-label="In stock instead" className="divide-y border-y">
			{alternatives.map((option) => (
				<SoldOutOption
					billingMode={billingMode}
					gameId={gameId}
					key={option.kind}
					onPickLocation={onPickLocation}
					onPickPlan={onPickPlan}
					option={option}
				/>
			))}
		</ul>
	);
}

function SoldOutOption({
	billingMode,
	gameId,
	onPickLocation,
	onPickPlan,
	option,
}: {
	billingMode: BillingMode;
	gameId: GameDefinition["id"] | undefined;
	onPickLocation: (location: LocationId) => void;
	onPickPlan: (planId: PlanId) => void;
	option: SoldOutAlternative;
}) {
	const samePlan = option.kind === "same_plan_elsewhere";
	const pick = useCallback(() => {
		if (samePlan) {
			onPickLocation(option.location);
		} else {
			onPickPlan(option.planId);
		}
	}, [onPickLocation, onPickPlan, option.location, option.planId, samePlan]);
	const plan = getPlan(option.planId);
	if (!plan) {
		return null;
	}
	const { city } = LOCATIONS[option.location];
	const name = planNameFor(plan, gameId);
	return (
		<li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
			<div className="text-sm">
				<p className="font-medium">
					{name} in {city}
				</p>
				<p className="text-[13px] text-muted-foreground">
					{samePlan
						? "The same plan in the nearest region that has it"
						: "The next bigger plan, in the region you picked"}
				</p>
			</div>
			<div className="flex items-center gap-3">
				<PriceTag className="font-medium text-sm" free={billingMode === "free"}>
					{planPriceLabel(option, billingMode)}
				</PriceTag>
				<Button onClick={pick} size="sm" type="button" variant="outline">
					{samePlan ? `Use ${city}` : `Switch to ${plan.name}`}
				</Button>
			</div>
		</li>
	);
}

/**
 * The API refused the create for capacity (v5 B3): say so plainly and,
 * when the plan is sold out, offer what is in stock instead. Picking a
 * suggestion switches the draft to it and hides the notice, so the user
 * can deploy again.
 */
export function CapacityNotice({
	availability,
	billingMode,
	details,
	game,
	onPickLocation,
	onPickPlan,
	onPicked,
}: {
	availability: PlanAvailabilityResponse | undefined;
	billingMode: BillingMode;
	details: CapacityUnavailableDetails | null;
	game: GameDefinition;
	onPickLocation: (location: LocationId) => void;
	onPickPlan: (planId: PlanId) => void;
	onPicked: () => void;
}) {
	const pickLocation = useCallback(
		(location: LocationId) => {
			onPickLocation(location);
			onPicked();
		},
		[onPickLocation, onPicked]
	);
	const pickPlan = useCallback(
		(planId: PlanId) => {
			onPickPlan(planId);
			onPicked();
		},
		[onPickPlan, onPicked]
	);
	if (!details) {
		return null;
	}
	return (
		<Alert className="mt-8" role="status">
			<PackageX />
			<AlertTitle>Not available right now</AlertTitle>
			<AlertDescription className="grid gap-3">
				<p>{capacityMessage(details)}</p>
				{details.reason === "sold_out" ? (
					<SoldOutOptions
						alternatives={soldOutSuggestions({
							availability,
							details,
							location: details.location,
							planId: details.planId,
							plans: SELLABLE_PLAN_LIST.filter((plan) =>
								planSupportsGame(plan, game)
							),
						})}
						billingMode={billingMode}
						gameId={game.id}
						onPickLocation={pickLocation}
						onPickPlan={pickPlan}
					/>
				) : null}
			</AlertDescription>
		</Alert>
	);
}
