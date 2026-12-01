import {
	formatCents,
	planPricesInZone,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";

import { formatRate } from "@/lib/format";
import { PRICE_ZONE_REGIONS } from "@/lib/region-prices";

/** First column stays put while the region columns scroll on phones. */
const STICKY_CELL = "sticky left-0 z-10 bg-background";

/**
 * Every plan's price in every region (go-live: all six regions sell). One
 * column per price zone, with its cities; each cell shows the monthly
 * price and the running hour on usage billing.
 */
export function RegionPrices() {
	return (
		<Table className="min-w-[560px]">
			<TableHeader>
				<TableRow>
					<TableHead
						className={cn(STICKY_CELL, "min-w-28 text-muted-foreground")}
					>
						Plan
					</TableHead>
					{PRICE_ZONE_REGIONS.map(({ cities, zone }) => (
						<TableHead className="min-w-40 py-4 align-bottom" key={zone.id}>
							<span className="block font-[450] text-foreground text-lg tracking-[-0.03em]">
								{zone.name}
							</span>
							<span className="block font-normal text-[13px] text-muted-foreground">
								{cities}
							</span>
						</TableHead>
					))}
				</TableRow>
			</TableHeader>
			<TableBody>
				{SELLABLE_PLAN_LIST.map((plan) => (
					<TableRow key={plan.id}>
						<TableCell className={cn(STICKY_CELL, "font-medium")}>
							{plan.name}
						</TableCell>
						{PRICE_ZONE_REGIONS.map(({ zone }) => {
							const prices = planPricesInZone(plan, zone.id);
							return (
								<TableCell className="tabular-nums" key={zone.id}>
									{formatCents(prices.priceMonthlyCents)}
									<span className="text-muted-foreground">/mo</span>
									<span className="block text-[13px] text-muted-foreground">
										or {formatRate(prices.priceHourlyCents)}/h running
									</span>
								</TableCell>
							);
						})}
					</TableRow>
				))}
			</TableBody>
		</Table>
	);
}
