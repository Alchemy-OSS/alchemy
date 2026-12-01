"use client";

import type { PlanAvailabilityResponse } from "@alchemy/shared/availability";
import {
	GAME_LIST,
	type GameDefinition,
	type GameVariable,
} from "@alchemy/shared/games";
import {
	formatCents,
	gameMemoryMb,
	LOCATIONS,
	type LocationId,
	type LocationInfo,
	type Plan,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
	STATIC_IP_ADDON,
} from "@alchemy/shared/plans";
import {
	isAddonPaused,
	isPlanPaused,
	isPlanPausedAnywhere,
	SALE_PAUSED_LABEL,
	type SalePauses,
	salePausedMessage,
} from "@alchemy/shared/sale-pauses";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { Switch } from "@alchemy/ui/components/switch";
import { cn } from "@alchemy/ui/lib/utils";
import { BellRing, Check, ChevronDown, Eye, EyeOff, Lock } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";

import { ChoiceCard } from "@/components/choice-card";
import { GameIcon } from "@/components/game-icon";
import {
	planPlainLine,
	STATIC_IP_PLAIN,
	staticIpBillingPlain,
	WITHOUT_STATIC_IP_PLAIN,
} from "@/components/marketing/plain-copy";
import { PlanSpecs } from "@/components/marketing/plan-specs";
import { PriceTag } from "@/components/price-tag";
import { PublicPlayAlert } from "@/components/public-play-alert";
import { WaitlistForm } from "@/components/waitlist-form";
import {
	comingSoonSummary,
	planInStockAnywhere,
	planStock,
	regionGroups,
} from "@/lib/availability";
import {
	BILLED_PER_STARTED_HOUR,
	firstBootText,
	USAGE_MINIMUM_NOTE,
} from "@/lib/copy";
import { formatMemory, formatRate } from "@/lib/format";
import { gamePlanName, planNameFor } from "@/lib/plan-names";
import {
	type BillingMode,
	isFreeBilling,
	isRecommendedPlan,
	shortPlanName,
} from "@/lib/plans-view";
import { STATIC_IP_TITLE, staticIpPriceLabel } from "@/lib/static-ip";
import { useLivePrices } from "@/lib/use-billing";

import { DEPLOY_STEPS, type DeployStep, STEP_HEADING_ID } from "./deploy-state";

export function Stepper({
	current,
	maxReachable,
	onGoTo,
}: {
	current: DeployStep;
	maxReachable: DeployStep;
	onGoTo: (step: DeployStep) => void;
}) {
	return (
		<nav aria-label="Deploy progress">
			<ol className="grid grid-cols-4 gap-2 sm:gap-4">
				{DEPLOY_STEPS.map((label, i) => (
					<StepperItem
						current={current}
						disabled={i > maxReachable}
						index={i as DeployStep}
						key={label}
						label={label}
						onGoTo={onGoTo}
					/>
				))}
			</ol>
		</nav>
	);
}

function StepperItem({
	index,
	label,
	current,
	disabled,
	onGoTo,
}: {
	index: DeployStep;
	label: string;
	current: DeployStep;
	disabled: boolean;
	onGoTo: (step: DeployStep) => void;
}) {
	const done = index < current;
	const active = index === current;
	const onClick = useCallback(() => onGoTo(index), [onGoTo, index]);
	return (
		<li>
			<button
				aria-current={active ? "step" : undefined}
				className={cn(
					"flex w-full flex-col gap-1 border-t pt-3 text-left text-[13px] transition-colors disabled:cursor-not-allowed",
					active && "border-foreground text-foreground",
					done && "border-foreground/40 text-foreground",
					!(active || done) && "border-border text-muted-foreground"
				)}
				disabled={disabled}
				onClick={onClick}
				type="button"
			>
				<span className="flex size-4 items-center text-muted-foreground text-xs tabular-nums leading-4">
					{done ? <Check aria-hidden className="size-3.5" /> : `${index + 1}`}
				</span>
				<span className="truncate font-medium">{label}</span>
			</button>
		</li>
	);
}

function StepHeading({
	title,
	description,
}: {
	title: string;
	description?: string;
}) {
	return (
		<div className="mb-5">
			<h2
				className="scroll-mt-4 font-semibold text-lg tracking-tight outline-none"
				id={STEP_HEADING_ID}
				tabIndex={-1}
			>
				{title}
			</h2>
			{description ? (
				<p className="mt-1 text-muted-foreground text-sm">{description}</p>
			) : null}
		</div>
	);
}

export function StepGame({
	selected,
	onSelect,
}: {
	selected: string | null;
	onSelect: (id: string) => void;
}) {
	return (
		<fieldset>
			<legend className="contents">
				<StepHeading
					description="Every setting can be changed later."
					title="Choose a game"
				/>
			</legend>
			<div className="grid gap-2 sm:grid-cols-2">
				{GAME_LIST.map((game) => (
					<ChoiceCard
						checked={selected === game.id}
						key={game.id}
						name="game"
						onSelect={onSelect}
						value={game.id}
					>
						<p className="flex items-center gap-2 font-medium text-sm">
							<GameIcon
								className="size-6 shrink-0 text-muted-foreground"
								gameId={game.id}
							/>
							{game.name}
						</p>
						<p className="mt-1 text-[13px] text-muted-foreground tabular-nums">
							Needs {formatMemory(game.minMemoryMb)} memory · online in{" "}
							{firstBootText(game)}
						</p>
					</ChoiceCard>
				))}
			</div>
		</fieldset>
	);
}

function unsupportedReason(plan: Plan, game: GameDefinition): string | null {
	if (gameMemoryMb(plan) < game.minMemoryMb) {
		return `${game.shortName} needs ${formatMemory(game.minMemoryMb)} of memory for the game`;
	}
	const neededVolume = Math.ceil(game.installSizeGb * 1.25);
	if (plan.volumeGb < neededVolume) {
		return `${game.shortName} needs at least ${neededVolume} GB of storage`;
	}
	return null;
}

function planReason(input: {
	game: GameDefinition;
	plan: Plan;
	region: LocationInfo | undefined;
	availability: PlanAvailabilityResponse | undefined;
	salePauses: SalePauses;
}): string | null {
	const { availability, game, plan, region } = input;
	if (!planSupportsGame(plan, game)) {
		return unsupportedReason(plan, game);
	}
	if (!region) {
		return null;
	}
	if (isPlanPaused(input.salePauses, plan.id, region.id)) {
		return `${SALE_PAUSED_LABEL} in ${region.city} while we update its price. Pick another region to use this plan.`;
	}
	const stock = planStock(plan, region.id, availability);
	if (stock === "sold_out") {
		return `Sold out in ${region.city} right now. Pick another region to use this plan.`;
	}
	if (stock !== "available") {
		return `Not available in ${region.city}. Pick another region to use this plan.`;
	}
	return null;
}

export function StepPlan({
	availability,
	billingMode,
	game,
	location,
	selected,
	onSelect,
}: {
	/** Live stock (v5 B3); undefined = unknown, everything counts as in stock. */
	availability: PlanAvailabilityResponse | undefined;
	billingMode: BillingMode;
	game: GameDefinition;
	location: LocationId | null;
	selected: string | null;
	onSelect: (id: string) => void;
}) {
	const region = location ? LOCATIONS[location] : undefined;
	const free = isFreeBilling(billingMode);
	// Live prices and sale pauses (re-renders when the catalog changes them).
	const { salePauses } = useLivePrices();
	const pick = SELLABLE_PLAN_LIST.find(
		(plan) => isRecommendedPlan(plan, game) && planSupportsGame(plan, game)
	);
	return (
		<fieldset>
			<legend className="contents">
				<StepHeading
					description={`Every plan gives your server a machine of its own. Plans too small for ${game.name} cannot be picked.`}
					title="Choose a plan"
				/>
			</legend>
			{pick ? (
				<p className="-mt-2 mb-4 flex gap-2 text-[13px] text-muted-foreground">
					<Check className="mt-0.5 size-3.5 shrink-0 text-success" />
					<span>
						<span className="font-medium text-foreground">
							We picked {planNameFor(pick, game.id)} for {game.shortName}.
						</span>{" "}
						It gives the game {formatMemory(gameMemoryMb(pick))} of memory, and{" "}
						{game.shortName} needs at least {formatMemory(game.minMemoryMb)}.
						Any other plan that fits can be picked below.
					</span>
				</p>
			) : null}
			<div className="grid gap-2">
				{SELLABLE_PLAN_LIST.map((plan) => {
					const supported = planSupportsGame(plan, game);
					const reason = planReason({
						availability,
						game,
						plan,
						region,
						salePauses,
					});
					const paused = region
						? isPlanPaused(salePauses, plan.id, region.id)
						: isPlanPausedAnywhere(salePauses, plan.id);
					const soldOutEverywhere =
						supported && !planInStockAnywhere(plan, availability);
					const recommended = supported && isRecommendedPlan(plan, game);
					return (
						<ChoiceCard
							checked={selected === plan.id}
							disabled={reason !== null}
							disabledReason={reason}
							key={plan.id}
							name="plan"
							onSelect={onSelect}
							value={plan.id}
						>
							<div className="flex items-start justify-between gap-4">
								<div className="min-w-0">
									<p className="flex flex-wrap items-center gap-2 font-medium text-sm">
										{planNameFor(plan, game.id)}
										{gamePlanName(plan, game.id) ? (
											<span className="font-normal text-muted-foreground">
												{plan.name} plan
											</span>
										) : null}
										{soldOutEverywhere ? (
											<Badge variant="outline">Sold out · waitlist</Badge>
										) : null}
										{paused ? (
											<Badge variant="outline">{SALE_PAUSED_LABEL}</Badge>
										) : null}
									</p>
									<p className="mt-1 text-[13px] text-muted-foreground tabular-nums">
										{planPlainLine(plan, " · ")}
										{recommended ? " · Recommended" : null}
									</p>
								</div>
								<PriceTag
									className="shrink-0 text-right font-medium text-sm tabular-nums"
									free={free}
								>
									{billingMode === "usage"
										? `${formatRate(plan.priceHourlyCents)}/h`
										: `${formatCents(plan.priceMonthlyCents)}/mo`}
								</PriceTag>
							</div>
						</ChoiceCard>
					);
				})}
			</div>
			{billingMode === "usage" ? (
				<p className="mt-3 text-[13px] text-muted-foreground">
					{BILLED_PER_STARTED_HOUR} {USAGE_MINIMUM_NOTE}
				</p>
			) : null}
			<PlanSpecs className="mt-3" plans={SELLABLE_PLAN_LIST} />
		</fieldset>
	);
}

export function StepRegion({
	availability,
	gameId,
	plan,
	selected,
	onSelect,
	onSwitchPlan,
}: {
	availability: PlanAvailabilityResponse | undefined;
	gameId: GameDefinition["id"] | undefined;
	plan: Plan | undefined;
	selected: string | null;
	onSelect: (id: string) => void;
	onSwitchPlan: () => void;
}) {
	const { comingSoon, open, unavailable } = regionGroups(plan, availability);
	const available = open.filter((option) => option.stock === "available");
	const soldOut = open.filter((option) => option.stock === "sold_out");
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
						/>
					))}
				</div>
			) : (
				<p className="text-muted-foreground text-sm">
					{plan
						? `${shortPlanName(plan)} is sold out in every open region right now. Join a waitlist below or switch plan.`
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
					title="Sold out right now"
				/>
			) : null}
			{plan && unavailable.length > 0 ? (
				<div className="mt-8 border-t pt-6">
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
	reason,
	planId,
	gameId,
}: {
	title: string;
	description: string;
	locations: LocationInfo[];
	reason: "sold_out" | "region_coming_soon";
	planId?: Plan["id"];
	gameId: GameDefinition["id"] | undefined;
}) {
	return (
		<section aria-label={title} className="mt-8 border-t pt-6">
			<h3 className="font-medium text-sm">{title}</h3>
			<p className="mt-1 mb-2 text-[13px] text-muted-foreground">
				{description}
			</p>
			<div className="divide-y border-y">
				{locations.map((location) => (
					<WaitlistRegionCard
						gameId={gameId}
						key={location.id}
						location={location}
						planId={planId}
						reason={reason}
					/>
				))}
			</div>
		</section>
	);
}

/** A region that can't be picked (sold out / coming soon) with an inline waitlist. */
function WaitlistRegionCard({
	location,
	reason,
	planId,
	gameId,
}: {
	location: LocationInfo;
	reason: "sold_out" | "region_coming_soon";
	planId?: Plan["id"];
	gameId: GameDefinition["id"] | undefined;
}) {
	const [open, setOpen] = useState(false);
	const show = useCallback(() => setOpen(true), []);
	return (
		<div className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between">
			<p className="text-sm">
				<span className="font-medium">{location.city}</span>
				<span className="text-muted-foreground">
					{" "}
					· {location.country} ·{" "}
					{reason === "sold_out" ? "Sold out" : "Coming soon"}
				</span>
			</p>
			<div className="sm:max-w-xs">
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
	);
}

function RegionCard({
	location,
	checked,
	disabledReason,
	onSelect,
}: {
	location: LocationInfo;
	checked: boolean;
	disabledReason?: string;
	onSelect: (id: string) => void;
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
			<span className="font-medium text-sm">{location.city}</span>
			<span className="text-[13px] text-muted-foreground">
				{location.country}
			</span>
		</ChoiceCard>
	);
}

const STATIC_IP_ON_NOTE =
	"You can turn it off later in Settings; the address changes once when you do.";

/** v5 B2: the Static IP add-on toggle on the Configure step. */
export interface StaticIpChoice {
	billingMode: BillingMode;
	checked: boolean;
	onChange: (checked: boolean) => void;
}

function StaticIpOption({ choice }: { choice: StaticIpChoice }) {
	const id = useId();
	// The price watch paused new sales of the add-on: it cannot be chosen.
	const { salePauses } = useLivePrices();
	const paused = isAddonPaused(salePauses, STATIC_IP_ADDON.id);
	const { checked, onChange } = choice;
	useEffect(() => {
		if (paused && checked) {
			onChange(false);
		}
	}, [checked, onChange, paused]);
	let note = choice.checked ? STATIC_IP_ON_NOTE : WITHOUT_STATIC_IP_PLAIN;
	if (paused) {
		note = salePausedMessage(STATIC_IP_TITLE);
	}
	const noteId = `${id}-note`;
	return (
		<div className="mt-8 border-t pt-6">
			<h3 className="mb-4 font-medium text-sm">Add-ons</h3>
			<div className="flex items-start gap-3">
				<Switch
					aria-describedby={noteId}
					checked={choice.checked && !paused}
					disabled={paused}
					id={id}
					onCheckedChange={choice.onChange}
				/>
				<div className="grid min-w-0 flex-1 gap-1">
					<div className="flex flex-wrap items-baseline justify-between gap-2">
						<label className="font-medium text-sm" htmlFor={id}>
							{STATIC_IP_TITLE}
						</label>
						<PriceTag
							className="text-[13px] text-muted-foreground"
							free={isFreeBilling(choice.billingMode)}
						>
							{staticIpPriceLabel(choice.billingMode)}
						</PriceTag>
					</div>
					<p className="text-[13px] text-muted-foreground">
						{STATIC_IP_PLAIN} {staticIpBillingPlain(choice.billingMode)}
					</p>
					<p className="text-[13px] text-muted-foreground" id={noteId}>
						{note}
					</p>
				</div>
			</div>
		</div>
	);
}

export function StepConfigure({
	game,
	name,
	variables,
	errors,
	onNameChange,
	onVariableChange,
	staticIp,
}: {
	game: GameDefinition;
	name: string;
	variables: Record<string, string>;
	errors: Partial<Record<string, string>>;
	onNameChange: (name: string) => void;
	onVariableChange: (key: string, value: string) => void;
	/** Shown when the add-on can be bought. */
	staticIp: StaticIpChoice | null;
}) {
	const nameId = useId();
	const onNameInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onNameChange(event.target.value),
		[onNameChange]
	);
	// The settings' technical names (MAX_PLAYERS) stay out of the way by default.
	const [showKeys, setShowKeys] = useState(false);
	const toggleKeys = useCallback(() => setShowKeys((shown) => !shown), []);
	return (
		<div>
			<StepHeading
				description="Name your server and check its settings. You can change them later in the panel."
				title="Name and settings"
			/>
			<div className="space-y-2">
				<Label htmlFor={nameId}>Server name</Label>
				<Input
					aria-describedby={`${nameId}-hint`}
					aria-invalid={errors.name ? true : undefined}
					autoComplete="off"
					id={nameId}
					maxLength={48}
					onChange={onNameInput}
					placeholder="My awesome server"
					value={name}
				/>
				<p
					className={cn(
						"text-xs",
						errors.name ? "text-destructive" : "text-muted-foreground"
					)}
					id={`${nameId}-hint`}
				>
					{errors.name ?? "Only you see this name. 2–48 characters."}
				</p>
			</div>

			<div className="mt-8 mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t pt-6">
				<h3 className="font-medium text-sm">Game settings</h3>
				<button
					aria-expanded={showKeys}
					className="inline-flex items-center gap-1 rounded-sm text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline"
					onClick={toggleKeys}
					type="button"
				>
					{showKeys ? "Hide technical names" : "Show technical names"}
					<ChevronDown
						aria-hidden
						className={cn(
							"size-3.5 transition-transform duration-200",
							showKeys && "rotate-180"
						)}
					/>
				</button>
			</div>
			<PublicPlayAlert
				className="mb-5 grid gap-2"
				game={game}
				values={variables}
			/>
			<div className="grid gap-5 sm:grid-cols-2">
				{game.variables
					.filter((v) => v.userEditable)
					.map((variable) => (
						<VariableField
							error={errors[variable.key]}
							key={variable.key}
							onChange={onVariableChange}
							showKey={showKeys}
							value={variables[variable.key] ?? variable.default}
							variable={variable}
						/>
					))}
			</div>
			{staticIp ? <StaticIpOption choice={staticIp} /> : null}
		</div>
	);
}

interface ControlProps {
	/** Id of the hint / error text, for aria-describedby. */
	describedBy?: string;
	error?: string;
	id: string;
	onChange: (key: string, value: string) => void;
	value: string;
	variable: GameVariable;
}

function VariableField({
	variable,
	value,
	error,
	onChange,
	showKey,
}: {
	variable: GameVariable;
	value: string;
	error?: string;
	onChange: (key: string, value: string) => void;
	/** Show the setting's technical name next to its label. */
	showKey: boolean;
}) {
	const id = useId();
	const hint =
		error ??
		(variable.generate
			? "Leave empty and a strong random password is generated for you."
			: variable.description);
	const hintId = `${id}-hint`;
	const props: ControlProps = {
		describedBy: hint ? hintId : undefined,
		error,
		id,
		onChange,
		value,
		variable,
	};
	return (
		<div className="space-y-2">
			<Label className="flex items-center gap-1.5" htmlFor={id}>
				{variable.type === "secret" ? (
					<Lock className="size-3 text-muted-foreground" />
				) : null}
				{variable.label}
				{showKey ? (
					<span className="font-mono font-normal text-[11px] text-muted-foreground">
						{variable.key}
					</span>
				) : null}
			</Label>
			<VariableControl {...props} />
			{hint ? (
				<p
					className={cn(
						"text-xs",
						error ? "text-destructive" : "text-muted-foreground"
					)}
					id={hintId}
				>
					{hint}
				</p>
			) : null}
		</div>
	);
}

function VariableControl(props: ControlProps) {
	if (props.variable.type === "enum" && props.variable.options) {
		return <EnumControl {...props} options={props.variable.options} />;
	}
	if (props.variable.type === "boolean") {
		return <BooleanControl {...props} />;
	}
	if (props.variable.type === "secret") {
		return <SecretControl {...props} />;
	}
	return <TextControl {...props} />;
}

function EnumControl({
	describedBy,
	id,
	value,
	error,
	variable,
	onChange,
	options,
}: ControlProps & { options: string[] }) {
	const onValueChange = useCallback(
		(next: string | null) => onChange(variable.key, next ?? variable.default),
		[onChange, variable]
	);
	return (
		<Select onValueChange={onValueChange} value={value}>
			<SelectTrigger
				aria-describedby={describedBy}
				aria-invalid={error ? true : undefined}
				className="w-full"
				id={id}
			>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((option) => (
					<SelectItem key={option} value={option}>
						{option}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function BooleanControl({
	describedBy,
	id,
	value,
	variable,
	onChange,
}: ControlProps) {
	const onCheckedChange = useCallback(
		(checked: boolean) => onChange(variable.key, checked ? "true" : "false"),
		[onChange, variable.key]
	);
	return (
		<div className="flex h-8 items-center gap-2">
			<Switch
				aria-describedby={describedBy}
				checked={value === "true"}
				id={id}
				onCheckedChange={onCheckedChange}
			/>
			<span className="text-muted-foreground text-xs">
				{value === "true" ? "On" : "Off"}
			</span>
		</div>
	);
}

function SecretControl({
	describedBy,
	id,
	value,
	error,
	variable,
	onChange,
}: ControlProps) {
	const [reveal, setReveal] = useState(false);
	const toggle = useCallback(() => setReveal((r) => !r), []);
	const onInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange(variable.key, event.target.value),
		[onChange, variable.key]
	);
	return (
		<div className="relative">
			<Input
				aria-describedby={describedBy}
				aria-invalid={error ? true : undefined}
				autoComplete="new-password"
				className="pr-9"
				id={id}
				onChange={onInput}
				placeholder={variable.generate ? "Generated automatically" : "Optional"}
				type={reveal ? "text" : "password"}
				value={value}
			/>
			<button
				aria-label={reveal ? "Hide value" : "Show value"}
				className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground"
				onClick={toggle}
				type="button"
			>
				{reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
			</button>
		</div>
	);
}

function TextControl({
	describedBy,
	id,
	value,
	error,
	variable,
	onChange,
}: ControlProps) {
	const onInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange(variable.key, event.target.value),
		[onChange, variable.key]
	);
	return (
		<Input
			aria-describedby={describedBy}
			aria-invalid={error ? true : undefined}
			id={id}
			inputMode={variable.type === "number" ? "numeric" : undefined}
			onChange={onInput}
			placeholder={variable.default}
			value={value}
		/>
	);
}
