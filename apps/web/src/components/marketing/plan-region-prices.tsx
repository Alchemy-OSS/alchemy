import type { Plan } from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";

import { LocationFlag } from "@/components/location-flag";
import { citiesLabel, planZonePrices, zonePriceLabel } from "@/lib/plans-view";

/**
<<<<<<< a627ddc0
 * Where a plan runs, one row per open region with what the region adds to
 * the Europe price. Cities sit in the row's
 * tooltip and in the deploy wizard, so the card stays short as regions
 * are added.
=======
 * Where a plan runs, one row per region with what the region adds to the
 * Europe price ("United States +$19.00/mo"), and a short line where the
 * region's server differs ("3 vCPU (Europe 2)"). Cities sit in the row's
 * tooltip and in the deploy wizard, so the card stays short.
>>>>>>> 6a64a865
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
					const price = zonePriceLabel(row, billing);
					return (
						<li
							className="flex min-h-7 items-center gap-2.5 py-0.5 text-sm"
							key={row.zone.id}
							title={citiesLabel(row.locations)}
						>
							<FlagStack locations={row.locations} />
							<span className="flex min-w-0 flex-col">
								<span>{row.zone.name}</span>
								{row.specNotes.length > 0 ? (
									<span className="text-[11.5px] text-muted-foreground leading-tight">
										{row.specNotes.join(" · ")}
									</span>
								) : null}
							</span>
<<<<<<< a627ddc0
							<span className="ml-auto text-[13px] text-muted-foreground tabular-nums">
=======
							<span className="ml-auto shrink-0 text-[13px] text-muted-foreground tabular-nums">
>>>>>>> 6a64a865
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
