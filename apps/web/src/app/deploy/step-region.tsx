"use client";

import type {
	PlanAvailabilityResponse,
	SoldOutAlternative,
} from "@alchemy/shared/availability";
import type { GameDefinition } from "@alchemy/shared/games";
import type { LocationInfo, Plan } from "@alchemy/shared/plans";
import { Button } from "@alchemy/ui/components/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { BellRing, PackageSearch } from "lucide-react";
import { useCallback, useState } from "react";

import { ChoiceCard } from "@/components/choice-card";
import { LocationName } from "@/components/location-flag";
import { WaitlistForm } from "@/components/waitlist-form";
import { regionGroups, soldOutSuggestions } from "@/lib/availability";
import {
	type BillingMode,
	locationExtraLabel,
	shortPlanName,
} from "@/lib/plans-view";
import { closestLocation, pingText } from "@/lib/region-ping";
import { useLivePrices } from "@/lib/use-billing";
import { useRegionPings } from "@/lib/use-region-ping";

import { StepHeading } from "./deploy-steps";
import {
	type PickAlternative,
	plansForGame,
	SoldOutOptions,
} from "./sold-out-options";
import { TierChoice, type TierState } from "./tier-choice";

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
	tier,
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
	/** Value or Performance where the plan has a Value offer there (#99). */
	tier: TierState;
}) {
	const gameId = game?.id;
	const { salePauses } = useLivePrices();
	const priceNote = (location: LocationInfo) =>
		plan ? locationExtraLabel(plan, location.id, billingMode) : undefined;
	const { open, unavailable } = regionGroups(plan, availability);
	const available = open.filter((option) => option.stock === "available");
	const soldOut = open.filter((option) => option.stock === "sold_out");
	// #83: this browser's delay to each region shown, measured in the background.
	const shown = [...open.map((option) => option.location), ...unavailable];
	const pings = useRegionPings(shown);
	const closest = closestLocation(shown, pings);
	const pingOf = (location: LocationInfo): PingNoteProps => ({
		closest: closest === location.id,
		ms: location.pingUrl ? pings[location.pingUrl] : undefined,
	});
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
							ping={pingOf(location)}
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
			<TierChoice
				billingMode={billingMode}
				location={selected}
				plan={plan}
				tier={tier}
			/>
			{plan && soldOut.length > 0 ? (
				<RegionWaitlistGroup
					description={`${shortPlanName(plan)} is sold out here right now. We'll email you when it's back.`}
					gameId={gameId}
					locations={soldOut.map((option) => option.location)}
					pings={Object.fromEntries(
						soldOut.map(({ location }) => [location.id, pingOf(location)])
					)}
					planId={plan.id}
					priceNotes={Object.fromEntries(
						soldOut.map(({ location }) => [location.id, priceNote(location)])
					)}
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
								ping={pingOf(loc)}
							/>
						))}
					</div>
				</div>
			) : null}
		</fieldset>
	);
}

function RegionWaitlistGroup({
	title,
	description,
	locations,
	planId,
	gameId,
	pings,
	priceNotes,
	stockOptions,
}: {
	title: string;
	description: string;
	locations: LocationInfo[];
	planId: Plan["id"];
	/** This browser's delay to each region, by location id. */
	pings: Partial<Record<string, PingNoteProps>>;
	/** What each region adds to the plan's Europe price, by location id. */
	priceNotes?: Partial<Record<string, string>>;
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
						ping={pings[location.id]}
						planId={planId}
						priceNote={priceNotes?.[location.id]}
						stockOptions={stockOptions?.[location.id]}
					/>
				))}
			</div>
		</section>
	);
}

/**
 * An open region where the plan is sold out, with an inline waitlist and
 * what is in stock instead.
 */
function WaitlistRegionCard({
	location,
	planId,
	gameId,
	ping,
	priceNote,
	stockOptions,
}: {
	location: LocationInfo;
	ping?: PingNoteProps;
	planId: Plan["id"];
	/** What the region adds to the plan's Europe price ("+$19.00/mo"). */
	priceNote?: string;
	gameId: GameDefinition["id"] | undefined;
	stockOptions?: StockOptions;
}) {
	const [open, setOpen] = useState(false);
	const show = useCallback(() => setOpen(true), []);
	const [optionsOpen, setOptionsOpen] = useState(
		stockOptions?.openAtStart ?? false
	);
	// Same two lines as an open region card: city, then country, status and
	// what the region adds to the price ("USA · Sold out · +$19.00/mo").
	const meta = [
		location.country === location.city ? null : location.country,
		"Sold out",
		priceNote,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<Collapsible
			className="py-3"
			onOpenChange={setOptionsOpen}
			open={optionsOpen}
		>
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<p className="flex flex-col text-sm">
					<LocationName className="font-medium" location={location} />
					<span className="pl-[27px] text-[13px] text-muted-foreground">
						{meta}
						{ping ? <PingNote {...ping} /> : null}
					</span>
				</p>
				<div className="flex flex-wrap items-center gap-2 sm:max-w-xs sm:justify-end">
					{stockOptions ? (
						<CollapsibleTrigger
							render={
								<Button
									size="sm"
									variant={optionsOpen ? "secondary" : "outline"}
								/>
							}
						>
							<PackageSearch /> In stock instead
						</CollapsibleTrigger>
					) : null}
					{open ? (
						<WaitlistForm
							focusOnMount
							gameId={gameId}
							location={location.id}
							planId={planId}
							title={`Notify me when it's back in ${location.city}`}
						/>
					) : (
						<Button onClick={show} size="sm" type="button" variant="outline">
							<BellRing /> Notify me
						</Button>
					)}
				</div>
			</div>
			{stockOptions ? (
				<CollapsibleContent>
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
				</CollapsibleContent>
			) : null}
		</Collapsible>
	);
}

function RegionCard({
	location,
	checked,
	disabledReason,
	onSelect,
	ping,
	priceNote,
}: {
	location: LocationInfo;
	checked: boolean;
	disabledReason?: string;
	onSelect: (id: string) => void;
	ping: PingNoteProps;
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
				<PingNote {...ping} />
			</span>
		</ChoiceCard>
	);
}

interface PingNoteProps {
	/** The lowest delay of the regions shown. */
	closest: boolean;
	/** This browser's delay to the region; undefined hides the figure. */
	ms: number | undefined;
}

/** " · about 40 ms · Closest", or nothing until the region is measured. */
function PingNote({ closest, ms }: PingNoteProps) {
	if (ms === undefined) {
		return null;
	}
	return (
		<>
			{" · "}
			<span title="Delay from your browser to this region">{pingText(ms)}</span>
			{closest ? (
				<>
					{" · "}
					<span className="font-medium text-foreground">Closest</span>
				</>
			) : null}
		</>
	);
}
