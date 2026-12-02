import { formatCents, type Plan } from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";

import { LocationFlag } from "@/components/location-flag";
import { formatRate } from "@/lib/format";
import { citiesLabel, planZonePrices } from "@/lib/plans-view";

/**
 * Where a plan runs, one row per region with what the region adds to the
 * Europe price ("United States +$24.00/mo"). Cities sit in the row's
 * tooltip and in the deploy wizard, so the card stays short as regions
 * are added.
 */
export function PlanRegionPrices({
	plan,
	billing,
	className,
}: {
	plan: Plan;
	billing: "monthly" | "usage";
	className?: string;
}) {
	const rows = planZonePrices(plan);
	if (rows.length === 0) {
		return null;
	}
	return (
		<div className={cn("rounded-xl bg-background/70 px-3 py-2.5", className)}>
			<p className="pb-1 text-[12px] text-muted-foreground">Regions</p>
			<ul className="space-y-0.5">
				{rows.map((row) => {
					const extra =
						billing === "monthly"
							? row.extraMonthlyCents
							: row.extraHourlyCents;
					let price = "Base price";
					if (extra > 0) {
						price =
							billing === "monthly"
								? `+${formatCents(extra)}/mo`
								: `+${formatRate(extra)}/h`;
					}
					return (
						<li
							className="flex min-h-7 items-center gap-2.5 text-sm"
							key={row.zone.id}
							title={citiesLabel(row.locations)}
						>
							<FlagStack locations={row.locations} />
							<span className={cn(!row.open && "text-muted-foreground")}>
								{row.zone.name}
							</span>
							{row.open ? null : (
								<span className="rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground">
									Soon
								</span>
							)}
							<span className="ml-auto text-[13px] text-muted-foreground tabular-nums">
								{price}
							</span>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

/** One flag per country of a region, overlapping (Germany and Finland for Europe). */
function FlagStack({
	locations,
}: {
	locations: readonly { flag: string; id: string }[];
}) {
	const flags = [...new Set(locations.map((location) => location.flag))];
	return (
		<span className="flex w-[34px] shrink-0 items-center">
			{flags.map((flag, i) => (
				<LocationFlag
					className={cn(
						"rounded-[3px] ring-2 ring-background",
						i > 0 && "-ml-2"
					)}
					key={flag}
					location={{ flag }}
				/>
			))}
		</span>
	);
}
