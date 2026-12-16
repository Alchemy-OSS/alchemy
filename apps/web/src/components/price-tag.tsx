import { cn } from "@alchemy/ui/lib/utils";

import { FREE_PRICE_LABEL } from "@/lib/plans-view";

/**
 * A plan price. The real price is always shown once, in tabular figures.
 * Where nothing is charged (`billingMode === "free"`) the page says so once, as
 * a single quiet line: pass `showNote` on the one PriceTag that should carry
 * it, rather than repeating it on every row.
 */
export function PriceTag({
	free,
	children,
	className,
	showNote = false,
}: {
	free: boolean;
	children: React.ReactNode;
	className?: string;
	/** Say under this price that nothing is charged. */
	showNote?: boolean;
}) {
	const showFreeLine = free && showNote;
	return (
		<div className={cn("tabular-nums", className)}>
			{children}
			{showFreeLine ? (
				<p className="mt-1 font-normal text-muted-foreground text-sm">
					{FREE_PRICE_LABEL}
				</p>
			) : null}
		</div>
	);
}
