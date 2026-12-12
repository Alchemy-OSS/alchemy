import type { LucideIcon } from "lucide-react";

/*
 * What the phone's bottom bars share: the app's bar (mobile-bar.tsx) and a
 * panel's tab bar (panel-tab-bar.tsx) look and behave the same.
 */

/** One place in a bar: 56px high and an even share of the bar wide. */
export const BAR_ITEM =
	"relative flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-md text-[11px] text-muted-foreground leading-4 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

/** A row of a sheet: 48px high, icon first. */
export const SHEET_ROW =
	"flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left text-[15px] outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:font-medium [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";

/**
 * A sheet that rises from the bottom edge. The shared sheet floats it as a
 * card clear of the phone's home bar, caps it at half the screen and scrolls
 * its content under a pinned header, so it only needs room inside.
 */
export const BOTTOM_SHEET = "gap-0 pb-4";

/** The bar itself: fixed to the bottom edge, above the phone's home bar. */
export const BAR_NAV =
	"fixed inset-x-0 bottom-0 z-40 pb-[env(safe-area-inset-bottom)] md:hidden print:hidden";

/** Icon and label; the current page reads in full colour and a bolder line. */
export function BarItemBody({
	active,
	icon: Icon,
	label,
}: {
	active: boolean;
	icon: LucideIcon;
	label: string;
}) {
	return (
		<>
			<span className="flex h-7 w-12 items-center justify-center">
				<Icon aria-hidden className="size-5" strokeWidth={active ? 2 : 1.75} />
			</span>
			<span className="max-w-full truncate px-0.5">{label}</span>
		</>
	);
}

export function SheetDivider() {
	return <div className="mx-2 my-2 border-t" />;
}
