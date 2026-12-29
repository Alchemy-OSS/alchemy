"use client";

import type { Plan } from "@alchemy/shared/plans";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { cn } from "@alchemy/ui/lib/utils";
import { ChevronDown } from "lucide-react";
import { useState } from "react";

import {
	planAsSold,
	planRegionsLabel,
	plansOnSale,
	shortPlanName,
} from "@/lib/plans-view";
import { useOpenRegions } from "@/lib/use-billing";

import { PLAN_SPECS, planSpecsNotes } from "./plain-copy";

/**
 * The technical figures of one or more plans (memory, CPU, storage,
 * system disk, location) behind a small "Show specs" button. The pages say
 * what a plan means for players; this is for people who want the numbers.
 * A table when there is room, one block per plan when there is not.
 */
export function PlanSpecs({
	plans: given,
	className,
}: {
	plans: readonly Plan[];
	className?: string;
}) {
	const [open, setOpen] = useState(false);
	const openRegions = useOpenRegions();
	const plans = plansOnSale(given, openRegions);
	if (plans.length === 0) {
		return null;
	}
	const regionsOf = (plan: Plan) => planRegionsLabel(plan, openRegions);
	const regions = new Set(plans.map(regionsOf));
	const sharedRegions = regions.size === 1 ? [...regions][0] : null;
	const specs = sharedRegions
		? PLAN_SPECS
		: [...PLAN_SPECS, { label: "Location", value: regionsOf }];
	const many = plans.length > 1;
	const soldOf = (plan: Plan) => planAsSold(plan, openRegions);

	return (
		<Collapsible
			className={cn("@container", className)}
			onOpenChange={setOpen}
			open={open}
		>
			<CollapsibleTrigger className="inline-flex items-center gap-1 rounded-sm text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline">
				{open ? "Hide specs" : "Show specs"}
				<ChevronDown
					aria-hidden
					className={cn("size-3.5 transition-transform", open && "rotate-180")}
				/>
			</CollapsibleTrigger>
			<CollapsibleContent className="text-[13px]">
				<div className="pt-3">
					<table className="@max-xl:hidden w-full text-left tabular-nums [&_tbody_tr>*:first-child]:rounded-l-lg [&_tbody_tr>*:last-child]:rounded-r-lg [&_tr>*:first-child]:pl-3">
						<thead>
							<tr className="text-muted-foreground">
								<th className="py-2 pr-4 font-normal" scope="col">
									Plan
								</th>
								{specs.map((spec) => (
									<th
										className="py-2 pr-4 font-normal"
										key={spec.label}
										scope="col"
									>
										{spec.label}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{plans.map((plan) => (
								<tr className="odd:*:bg-card" key={plan.id}>
									<th className="py-2 pr-4 font-medium" scope="row">
										{shortPlanName(plan)}
									</th>
									{specs.map((spec) => (
										<td className="py-2 pr-4" key={spec.label}>
											{spec.value(plan, soldOf(plan))}
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
					<div className="@xl:hidden divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4">
						{plans.map((plan) => (
							<div className="py-3" key={plan.id}>
								<p className="font-medium">{shortPlanName(plan)}</p>
								<dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
									{specs.map((spec) => (
										<div className="contents" key={spec.label}>
											<dt className="text-muted-foreground">{spec.label}</dt>
											<dd>{spec.value(plan, soldOf(plan))}</dd>
										</div>
									))}
								</dl>
							</div>
						))}
					</div>
					<ul className="mt-3 max-w-2xl space-y-1 text-muted-foreground">
						{sharedRegions ? (
							<li>
								{many ? "Every plan runs in" : "Runs in"} {sharedRegions}.
							</li>
						) : null}
						{planSpecsNotes(plans.map(soldOf)).map((note) => (
							<li key={note}>{note}</li>
						))}
					</ul>
				</div>
			</CollapsibleContent>
		</Collapsible>
	);
}
