"use client";

import type {
	PlanAvailabilityResponse,
	SoldOutAlternative,
} from "@alchemy/shared/availability";
import type { GameDefinition } from "@alchemy/shared/games";
import type { LocationInfo, Plan } from "@alchemy/shared/plans";
import { Button } from "@alchemy/ui/components/button";
import { BellRing, PackageSearch } from "lucide-react";
import { useCallback, useState } from "react";

import { ChoiceCard } from "@/components/choice-card";
import { LocationName } from "@/components/location-flag";
import { WaitlistForm } from "@/components/waitlist-form";
import {
	comingSoonSummary,
	regionGroups,
	soldOutSuggestions,
} from "@/lib/availability";
import {
	type BillingMode,
	locationExtraLabel,
	shortPlanName,
} from "@/lib/plans-view";
import { useLivePrices } from "@/lib/use-billing";

import { StepHeading } from "./deploy-steps";
import {
	type PickAlternative,
	plansForGame,
	SoldOutOptions,
} from "./sold-out-options";

/** In-stock suggestions shown on a sold-out region's row. */
interface StockOptions {
	alternatives: readonly SoldOutAlternative[];
	billingMode: BillingMode;
	onPick: PickAlternative;
	/** Shown without a click (the region the draft already has). */
	openAtStart: boolean;
}

export function StepRegion({
	availability,
	billingMode,
	game,
	plan,
	selected,
	onPick,
	onSelect,
	onSwitchPlan,
}: {
	availability: PlanAvailabilityResponse | undefined;
	billingMode: BillingMode;
	game: GameDefinition | undefined;
	plan: Plan | undefined;
	selected: string | null;
	/** A sold-out region's suggestion was picked (plan and region switch to it). */
	onPick: PickAlternative;
	onSelect: (id: string) => void;
	onSwitchPlan: () => void;
}) {
	const gameId = game?.id;
	const { salePauses } = useLivePrices();
	const priceNote = (location: LocationInfo) =>
		plan ? locationExtraLabel(plan, location.id, billingMode) : undefined;
	const { comingSoon, open, unavailable } = regionGroups(plan, availability);
	const available = open.filter((option) => option.stock === "available");
	const soldOut = open.filter((option) => option.stock === "sold_out");
	// What is in stock instead of the plan, per sold-out region.
	const stockOptions: Partial<Record<string, StockOptions>> = plan
		? Object.fromEntries(
				soldOut.map(({ location }) => [
					location.id,
					{
						alternatives: soldOutSuggestions({
							availability,
							location: location.id,
							planId: plan.id,
							plans: plansForGame(game),
							salePauses,
						}),
						billingMode,
						onPick,
						openAtStart: selected === location.id,
					},
				])
			)
		: {};
	return (
		<fieldset>
			<legend className="contents">
				<StepHeading
					description="Pick the location closest to your players."
					title="Choose a region"
				/>
			</legend>
			{available.length > 0 ? (
				<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
					{available.map(({ location }) => (
						<RegionCard
							checked={selected === location.id}
							key={location.id}
							location={location}
							onSelect={onSelect}
							priceNote={priceNote(location)}
						/>
					))}
				</div>
			) : (
				<p className="text-muted-foreground text-sm">
					{plan
						? `${shortPlanName(plan)} is sold out in every open region right now. See what is in stock below, join a waitlist or switch plan.`
						: "No region is available right now."}
				</p>
			)}
			{plan && soldOut.length > 0 ? (
				<RegionWaitlistGroup
					description={`${shortPlanName(plan)} is sold out here right now. We'll email you when it's back.`}
					gameId={gameId}
					locations={soldOut.map((option) => option.location)}
					planId={plan.id}
					reason="sold_out"
					stockOptions={stockOptions}
					title="Sold out right now"
				/>
			) : null}
			{plan && unavailable.length > 0 ? (
				<div className="mt-8 pt-6">
					<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
						<p className="text-muted-foreground text-sm">
							Not available on {shortPlanName(plan)}
						</p>
						<Button
							onClick={onSwitchPlan}
							size="sm"
							type="button"
							variant="link"
						>
							Switch plan
						</Button>
					</div>
					<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
						{unavailable.map((loc) => (
							<RegionCard
								checked={false}
								disabledReason={`${shortPlanName(plan)} isn't offered in ${loc.city}. Switch to a plan sold in this region to deploy here.`}
								key={loc.id}
								location={loc}
								onSelect={onSelect}
							/>
						))}
					</div>
				</div>
			) : null}
			{comingSoon.length > 0 ? (
				<RegionWaitlistGroup
					description={`${comingSoonSummary()} are coming soon. We'll email you when a region opens.`}
					gameId={gameId}
					locations={comingSoon}
					priceNotes={Object.fromEntries(
						comingSoon.map((location) => [location.id, priceNote(location)])
					)}
					reason="region_coming_soon"
					title="US & Asia: coming soon"
				/>
			) : null}
		</fieldset>
	);
}

function RegionWaitlistGroup({
	title,
	description,
	locations,
	priceNotes,
	reason,
	planId,
	gameId,
	stockOptions,
}: {
	title: string;
	description: string;
	locations: LocationInfo[];
	/** What each region adds to the plan's Europe price, by location id. */
	priceNotes?: Partial<Record<string, string>>;
	reason: "sold_out" | "region_coming_soon";
	planId?: Plan["id"];
	gameId: GameDefinition["id"] | undefined;
	/** Sold out: what is in stock instead of the plan in each region. */
	stockOptions?: Partial<Record<string, StockOptions>>;
}) {
	return (
		<section aria-label={title} className="mt-8 pt-6">
			<h3 className="font-medium text-sm">{title}</h3>
			<p className="mt-1 mb-2 text-[13px] text-muted-foreground">
				{description}
			</p>
			<div className="divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4">
				{locations.map((location) => (
					<WaitlistRegionCard
						gameId={gameId}
						key={location.id}
						location={location}
						planId={planId}
						priceNote={priceNotes?.[location.id]}
						reason={reason}
						stockOptions={stockOptions?.[location.id]}
					/>
				))}
			</div>
		</section>
	);
}

/**
 * A region that can't be picked (sold out / coming soon) with an inline
 * waitlist and, when sold out, what is in stock instead.
 */
function WaitlistRegionCard({
	location,
	priceNote,
	reason,
	planId,
	gameId,
	stockOptions,
}: {
	location: LocationInfo;
	priceNote?: string;
	reason: "sold_out" | "region_coming_soon";
	planId?: Plan["id"];
	gameId: GameDefinition["id"] | undefined;
	stockOptions?: StockOptions;
}) {
	const [open, setOpen] = useState(false);
	const show = useCallback(() => setOpen(true), []);
	const [optionsOpen, setOptionsOpen] = useState(
		stockOptions?.openAtStart ?? false
	);
	const toggleOptions = useCallback(() => setOptionsOpen((was) => !was), []);
	// Same two lines as an open region card: city, then country, status and
	// what the region adds to the price ("USA · Coming soon · +$24.00/mo").
	const meta = [
		location.country === location.city ? null : location.country,
		reason === "sold_out" ? "Sold out" : "Coming soon",
		priceNote,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<div className="py-3">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<p className="flex flex-col text-sm">
					<LocationName className="font-medium" location={location} />
					<span className="pl-[27px] text-[13px] text-muted-foreground">
						{meta}
					</span>
				</p>
				<div className="flex flex-wrap items-center gap-2 sm:max-w-xs sm:justify-end">
					{stockOptions ? (
						<Button
							aria-expanded={optionsOpen}
							onClick={toggleOptions}
							size="sm"
							type="button"
							variant={optionsOpen ? "secondary" : "outline"}
						>
							<PackageSearch /> In stock instead
						</Button>
					) : null}
					{open ? (
						<WaitlistForm
							focusOnMount
							gameId={gameId}
							location={location.id}
							planId={planId}
							reason={reason}
							title={
								reason === "sold_out"
									? `Notify me when it's back in ${location.city}`
									: undefined
							}
						/>
					) : (
						<Button onClick={show} size="sm" type="button" variant="outline">
							<BellRing /> Notify me
						</Button>
					)}
				</div>
			</div>
			{stockOptions && optionsOpen ? (
				<div className="mt-3 pl-[27px]">
					<p className="text-[13px] text-muted-foreground">
						Our provider has no free machines of this size in {location.city}{" "}
						right now. These are in stock:
					</p>
					<SoldOutOptions
						alternatives={stockOptions.alternatives}
						billingMode={stockOptions.billingMode}
						onPick={stockOptions.onPick}
					/>
				</div>
			) : null}
		</div>
	);
}

function RegionCard({
	location,
	checked,
	disabledReason,
	onSelect,
	priceNote,
}: {
	location: LocationInfo;
	checked: boolean;
	disabledReason?: string;
	onSelect: (id: string) => void;
	/** What this region adds to the plan's Europe price ("+$24.00/mo"). */
	priceNote?: string;
}) {
	return (
		<ChoiceCard
			checked={checked}
			disabled={Boolean(disabledReason)}
			disabledReason={disabledReason}
			name="location"
			onSelect={onSelect}
			value={location.id}
		>
			<LocationName className="font-medium text-sm" location={location} />
			<span className="pl-[27px] text-[13px] text-muted-foreground">
				{location.country}
				{priceNote ? ` · ${priceNote}` : null}
			</span>
		</ChoiceCard>
	);
}
