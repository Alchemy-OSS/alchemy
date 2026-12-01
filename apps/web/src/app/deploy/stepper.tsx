"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { Check } from "lucide-react";
import { type ReactNode, useCallback } from "react";

import { LocationName } from "@/components/location-flag";
import { shortPlanName } from "@/lib/plans-view";

import { DEPLOY_STEPS, type DeployStep } from "./deploy-state";

/** The deploy step bar: each step's name, and what was picked in it once done. */
export function Stepper({
	current,
	maxReachable,
	onGoTo,
	values,
}: {
	current: DeployStep;
	maxReachable: DeployStep;
	onGoTo: (step: DeployStep) => void;
	/** What was picked in each step ("Helsinki"), shown under its name. */
	values: readonly ReactNode[];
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
						value={values[i]}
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
	value,
}: {
	index: DeployStep;
	label: string;
	current: DeployStep;
	disabled: boolean;
	onGoTo: (step: DeployStep) => void;
	value: ReactNode;
}) {
	const done = index < current;
	const active = index === current;
	const onClick = useCallback(() => onGoTo(index), [onGoTo, index]);
	return (
		<li>
			<button
				aria-current={active ? "step" : undefined}
				className={cn(
					"relative flex w-full flex-col gap-1 pt-3 text-left text-[13px] transition-colors before:absolute before:inset-x-0 before:top-0 before:h-1 before:rounded-full disabled:cursor-not-allowed",
					active && "text-foreground before:bg-foreground",
					done && "text-foreground before:bg-foreground/40",
					!(active || done) && "text-muted-foreground before:bg-foreground/10"
				)}
				disabled={disabled}
				onClick={onClick}
				type="button"
			>
				{/* Step name small on top; what was picked under it, or the name again until then. */}
				<span className="flex items-center gap-1.5 text-muted-foreground text-xs tabular-nums leading-4">
					{done ? (
						<Check aria-hidden className="size-3.5" />
					) : (
						<span className="w-3.5">{index + 1}</span>
					)}
					{value ? label : null}
				</span>
				<span
					className={cn(
						"truncate font-medium",
						!(value || active) && "text-muted-foreground"
					)}
				>
					{value ?? label}
				</span>
			</button>
		</li>
	);
}

/**
 * What each step bar item shows under its name once picked: the game (short name), the
 * plan, the city and, on the last step, the server's name.
 */
export function stepValues(input: {
	game: { shortName: string } | undefined;
	location: { city: string; flag: string } | undefined;
	name: string;
	plan: Parameters<typeof shortPlanName>[0] | undefined;
	step: DeployStep;
}): ReactNode[] {
	const name = input.name.trim();
	return [
		input.game?.shortName,
		input.plan ? shortPlanName(input.plan) : undefined,
		input.location ? (
			<LocationName
				className="max-w-full"
				key="location"
				location={input.location}
			/>
		) : undefined,
		input.step === 3 && name ? name : undefined,
	];
}

/** The first step whose field failed validation, to send the user back to it. */
export function stepForErrors(
	errors: Record<string, string>
): DeployStep | null {
	if (errors.gameId) {
		return 0;
	}
	if (errors.planId) {
		return 1;
	}
	if (errors.location) {
		return 2;
	}
	return null;
}
