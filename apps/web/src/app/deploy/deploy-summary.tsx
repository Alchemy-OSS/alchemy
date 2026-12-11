"use client";

import type { GameEula } from "@alchemy/shared/game-eula";
import type { GameDefinition } from "@alchemy/shared/games";
import {
	formatCents,
	type LocationInfo,
	type Plan,
	STATIC_IP_ADDON,
} from "@alchemy/shared/plans";
import { Button } from "@alchemy/ui/components/button";
import { ArrowRight, Loader2 } from "lucide-react";

import { EulaCheckbox } from "@/components/eula-checkbox";
import { GameIcon } from "@/components/game-icon";
import { LocationName } from "@/components/location-flag";
import { planMemoryText } from "@/components/marketing/plain-copy";
import { PriceTag } from "@/components/price-tag";
import {
	BILLED_PER_STARTED_HOUR,
	USAGE_MINIMUM_NOTE,
	USAGE_MINIMUM_SHORT,
} from "@/lib/copy";
import { formatRate } from "@/lib/format";
import {
	type BillingMode,
	FREE_PRICE_LABEL,
	shortPlanName,
} from "@/lib/plans-view";
import { PAUSED_SHORT_TEXT } from "@/lib/starts-paused-view";
import {
	hibernatedHourlyCents,
	monthlyTotalCents,
	runningHourlyCents,
} from "@/lib/static-ip";

/** v5 B7: the EULA checkbox shown on the last step for games with an EULA. */
export interface EulaChoice {
	checked: boolean;
	error: string | null;
	eula: GameEula;
	onChange: (checked: boolean) => void;
}

export function DeploySummary({
	game,
	plan,
	location,
	name,
	billingMode,
	isLastStep,
	pending,
	submitLabel,
	onSubmit,
	staticIp,
	eula,
	error,
	paused,
}: {
	game: GameDefinition | undefined;
	plan: Plan | undefined;
	location: LocationInfo | undefined;
	name: string;
	billingMode: BillingMode;
	isLastStep: boolean;
	pending: boolean;
	/** Why the last create failed (`createFailureText`), shown under the button. */
	error: string | null;
	/** Starts are paused: the pause sentence replaces the button. */
	paused: boolean;
	submitLabel: string;
	onSubmit: () => void;
	/** v5 B2: the add-on choice; null when it isn't offered. */
	staticIp: boolean | null;
	/** v5 B7: shown on the last step for games with an EULA. */
	eula: EulaChoice | null;
}) {
	return (
		<aside
			aria-label="Order summary"
			className="lg:sticky lg:top-20 lg:self-start"
		>
			<div className="rounded-xl bg-card px-5 pt-4">
				<h2 className="pb-2 font-medium text-sm">Summary</h2>
				<dl className="text-sm">
					<SummaryRow label="Game">
						{game ? (
							<span className="flex items-center justify-end gap-1.5">
								<GameIcon
									className="size-5 text-muted-foreground"
									gameId={game.id}
								/>
								{game.shortName}
							</span>
						) : null}
					</SummaryRow>
					<SummaryRow label="Plan">
						{plan ? `${shortPlanName(plan)} · ${planMemoryText(plan)}` : null}
					</SummaryRow>
					<SummaryRow label="Region">
						{location ? <LocationName location={location} /> : null}
					</SummaryRow>
					<SummaryRow label="Name">{name.trim() || null}</SummaryRow>
					{staticIp === null ? null : (
						<SummaryRow label="Static IP">
							{staticIp ? "Included" : "No · address may change on wake"}
						</SummaryRow>
					)}
				</dl>
				<div className="py-4">
					<PriceBlock
						billingMode={billingMode}
						plan={plan}
						staticIp={staticIp === true}
					/>
					{isLastStep && eula ? (
						<div className="mt-4 pt-4">
							<EulaCheckbox
								checked={eula.checked}
								error={eula.error}
								eula={eula.eula}
								onCheckedChange={eula.onChange}
							/>
						</div>
					) : null}
					{isLastStep && paused ? (
						<p className="mt-4 hidden text-sm lg:block">{PAUSED_SHORT_TEXT}</p>
					) : null}
					{isLastStep && !paused ? (
						<Button
							className="mt-4 hidden w-full lg:inline-flex"
							disabled={pending}
							onClick={onSubmit}
							type="button"
						>
							{pending ? <Loader2 className="animate-spin" /> : null}
							{submitLabel}
						</Button>
					) : null}
					{isLastStep && !paused && error ? (
						<p className="mt-2 text-destructive text-sm" role="alert">
							{error}
						</p>
					) : null}
				</div>
			</div>
		</aside>
	);
}

function PriceBlock({
	plan,
	billingMode,
	staticIp,
}: {
	plan: Plan | undefined;
	billingMode: BillingMode;
	staticIp: boolean;
}) {
	if (!plan) {
		return (
			<p className="text-muted-foreground text-sm">
				Select a plan to see pricing.
			</p>
		);
	}
	if (billingMode === "free") {
		return (
			<div className="flex items-start justify-between gap-4">
				<span className="text-muted-foreground text-sm">Total</span>
				<PriceTag className="text-right" free showNote>
					<span className="font-medium text-sm">
						{formatCents(monthlyTotalCents(plan, staticIp))}/mo
					</span>
				</PriceTag>
			</div>
		);
	}
	if (billingMode === "usage") {
		return (
			<>
				<p className="flex items-baseline justify-between">
					<span className="text-muted-foreground text-sm">Running</span>
					<span className="font-semibold text-xl tabular-nums tracking-tight">
						{formatRate(runningHourlyCents(plan, staticIp))}/h
					</span>
				</p>
				<p className="mt-1 flex items-baseline justify-between text-[13px] text-muted-foreground tabular-nums">
					<span>Asleep</span>
					<span>{formatRate(hibernatedHourlyCents(plan, staticIp))}/h</span>
				</p>
				{staticIp ? (
					<p className="mt-1 text-[13px] text-muted-foreground">
						Includes the static IP at{" "}
						{formatRate(STATIC_IP_ADDON.priceHourlyCents)}/h.
					</p>
				) : null}
				<p className="mt-2 text-[13px] text-muted-foreground">
					Billed through Polar, plus local tax. {BILLED_PER_STARTED_HOUR}{" "}
					{USAGE_MINIMUM_NOTE}
				</p>
			</>
		);
	}
	return (
		<>
			<p className="flex items-baseline justify-between">
				<span className="text-muted-foreground text-sm">Total</span>
				<span>
					<span className="font-semibold text-xl tabular-nums tracking-tight">
						{formatCents(monthlyTotalCents(plan, staticIp))}
					</span>
					<span className="text-muted-foreground text-xs">/mo</span>
				</span>
			</p>
			{staticIp ? (
				<p className="mt-1 text-[13px] text-muted-foreground">
					{shortPlanName(plan)} {formatCents(plan.priceMonthlyCents)} + static
					IP {formatCents(STATIC_IP_ADDON.priceMonthlyCents)}.
				</p>
			) : null}
			<p className="mt-1 text-[13px] text-muted-foreground">
				Billed monthly through Polar, plus local tax. Cancel any time.
			</p>
		</>
	);
}

function SummaryRow({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex items-center justify-between gap-4 py-2.5 text-[13px]">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="min-w-0 truncate text-right">
				{children ?? (
					<span className="text-muted-foreground">Not chosen yet</span>
				)}
			</dd>
		</div>
	);
}

/** Short price for the mobile bar ("$14.99/mo", "$0.022/h · $3.00/mo min", "Free during the preview"). */
function shortPrice(
	plan: Plan,
	billingMode: BillingMode,
	staticIp: boolean
): string {
	if (billingMode === "free") {
		return FREE_PRICE_LABEL;
	}
	if (billingMode === "usage") {
		return `${formatRate(runningHourlyCents(plan, staticIp))}/h · ${USAGE_MINIMUM_SHORT}`;
	}
	return `${formatCents(monthlyTotalCents(plan, staticIp))}/mo`;
}

/**
 * Sticky bottom bar below `lg` (v3 U7): what is selected so far and the
 * Continue / Deploy action, which submits the wizard form by id.
 */
export function MobileDeployBar({
	game,
	plan,
	billingMode,
	canContinue,
	formId,
	isLastStep,
	paused,
	pending,
	submitLabel,
	staticIp,
}: {
	game: GameDefinition | undefined;
	plan: Plan | undefined;
	billingMode: BillingMode;
	staticIp: boolean;
	canContinue: boolean;
	formId: string;
	isLastStep: boolean;
	/** Starts are paused: on the last step the pause sentence replaces Deploy. */
	paused: boolean;
	pending: boolean;
	submitLabel: string;
}) {
	return (
		<div
			className="fixed inset-x-0 bottom-0 z-30 bg-card px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] lg:hidden"
			data-mobile-deploy-bar=""
		>
			<div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
				<div className="min-w-0 text-[13px]">
					<p className="truncate font-medium">
						{[game?.shortName, plan ? shortPlanName(plan) : undefined]
							.filter(Boolean)
							.join(" · ") || "Choose a game"}
					</p>
					<p className="truncate text-muted-foreground tabular-nums">
						{plan
							? shortPrice(plan, billingMode, staticIp)
							: "Pick a plan to see the price"}
					</p>
				</div>
				{isLastStep && paused ? (
					<p className="max-w-48 shrink-0 text-[13px]">{PAUSED_SHORT_TEXT}</p>
				) : (
					<Button
						className="shrink-0"
						disabled={isLastStep ? pending : !canContinue}
						form={formId}
						type="submit"
					>
						{isLastStep && pending ? (
							<Loader2 className="animate-spin" />
						) : null}
						{isLastStep ? (
							submitLabel
						) : (
							<>
								Continue <ArrowRight />
							</>
						)}
					</Button>
				)}
			</div>
		</div>
	);
}
