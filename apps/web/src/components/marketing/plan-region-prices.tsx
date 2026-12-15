import type { LocationId, Plan } from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";

import { LocationFlag } from "@/components/location-flag";
import { citiesLabel, planZonePrices, zonePriceLabel } from "@/lib/plans-view";

/**
 * Where a plan runs, one row per open region with what the region adds to
 * the Europe price ("United States +$19.00/mo"), and a short line where the
 * region's server differs ("3 vCPU (Europe 2)"). Cities sit in the row's
 * tooltip and in the deploy wizard, so the card stays short.
 */
export function PlanRegionPrices({
	plan,
	billing,
	className,
	open,
}: {
	plan: Plan;
	billing: "monthly" | "usage";
	className?: string;
	/** The open regions (`useOpenRegions`). */
	open: readonly LocationId[];
}) {
	const rows = planZonePrices(plan, open);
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
								<span className={cn(!row.open && "text-muted-foreground")}>
									{row.zone.name}
								</span>
								{row.specNotes.length > 0 ? (
									<span className="text-[11.5px] text-muted-foreground leading-tight">
										{row.specNotes.join(" · ")}
									</span>
								) : null}
							</span>
							<span className="ml-auto shrink-0 text-[13px] text-muted-foreground tabular-nums">
								{price}
							</span>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

/**
 * The flags of a region's first two countries, overlapping, so every row
 * keeps the same width (Asia-Pacific spans five; its cities are in the
 * row's tooltip and on the region step).
 */
function FlagStack({
	locations,
}: {
	locations: readonly { flag: string; id: string }[];
}) {
	const flags = [...new Set(locations.map((location) => location.flag))].slice(
		0,
		2
	);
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
