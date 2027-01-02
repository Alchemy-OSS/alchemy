"use client";

import { Button } from "@alchemy/ui/components/button";
import { classOf, DrawerCard, DrawerRoot } from "@alchemy/ui/components/drawer";
import { PhoneShape, usePhoneShape } from "@alchemy/ui/hooks/use-phone-shape";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import type { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import type * as React from "react";
import { use } from "react";

/**
 * `side` is the side of its SheetContent. On a phone a sheet from the bottom
 * is the shared drawer (drawer.tsx), so it is pulled up and down like one.
 */
function Sheet({
	side,
	...props
}: SheetPrimitive.Root.Props & { side?: "bottom" }) {
	const { onOpenChange, phone } = usePhoneShape(props);
	const root = { ...props, onOpenChange };
	const drawer = phone && side === "bottom";
	return (
		<PhoneShape value={drawer}>
			{drawer ? (
				<DrawerRoot {...(root as DrawerPrimitive.Root.Props)} />
			) : (
				<SheetPrimitive.Root data-slot="sheet" {...root} />
			)}
		</PhoneShape>
	);
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
	return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
	return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
	return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
	return (
		<SheetPrimitive.Backdrop
			className={cn(
				"fixed inset-0 z-50 bg-black/10 text-xs/relaxed transition-opacity duration-250 ease-smooth data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:duration-150 supports-backdrop-filter:backdrop-blur-xs",
				className
			)}
			data-slot="sheet-overlay"
			{...props}
		/>
	);
}

/**
 * Every sheet floats as a card: held off the window's edges by a gap (8px on
 * phones, 12px from md up) and clear of the phone's safe areas, with all four
 * corners rounded and a border all round. A bottom sheet keeps clear of the
 * left, right and bottom edges; a side sheet of the top, the bottom and its
 * own edge.
 */
const FLOATING =
	"overflow-hidden rounded-xl border [--sheet-gap:0.5rem] md:[--sheet-gap:0.75rem] data-[side=bottom]:inset-x-(--sheet-gap) data-[side=top]:inset-x-(--sheet-gap) data-[side=left]:left-(--sheet-gap) data-[side=right]:right-(--sheet-gap) data-[side=bottom]:bottom-[calc(var(--sheet-gap)+env(safe-area-inset-bottom))] data-[side=left]:bottom-[calc(var(--sheet-gap)+env(safe-area-inset-bottom))] data-[side=right]:bottom-[calc(var(--sheet-gap)+env(safe-area-inset-bottom))] data-[side=top]:top-[calc(var(--sheet-gap)+env(safe-area-inset-top))] data-[side=left]:top-[calc(var(--sheet-gap)+env(safe-area-inset-top))] data-[side=right]:top-[calc(var(--sheet-gap)+env(safe-area-inset-top))]";

/**
 * A sheet that rises from the bottom (or drops from the top) is never taller
 * than half the screen. Its content scrolls inside the card, in
 * `sheet-body`, while the header and footer stay pinned and the close button
 * stays put. A scroll that reaches the end stops there instead of moving the
 * page behind. Side sheets keep the full height and scroll the same way.
 */
const HALF_HEIGHT =
	"data-[side=bottom]:max-h-[50dvh] data-[side=top]:max-h-[50dvh]";

function SheetContent({
	className,
	children,
	side = "right",
	showCloseButton = true,
	...props
}: SheetPrimitive.Popup.Props & {
	side?: "top" | "right" | "bottom" | "left";
	showCloseButton?: boolean;
}) {
	const drawer = use(PhoneShape);
	if (drawer) {
		return (
			<DrawerCard
				bodyClassName={cn("flex flex-col p-0", classOf(className))}
				bodyProps={{ "data-slot": "sheet-body" }}
				showCloseButton={showCloseButton}
				{...(props as DrawerPrimitive.Popup.Props)}
			>
				{children}
			</DrawerCard>
		);
	}
	return (
		<SheetPortal>
			<SheetOverlay />
			<SheetPrimitive.Popup
				className={cn(
					"fixed z-50 flex flex-col bg-popover bg-clip-padding text-popover-foreground text-sm shadow-lg transition duration-400 ease-smooth data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem] data-[side=left]:w-3/4 data-[side=right]:w-3/4 data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:duration-350 data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm",
					FLOATING,
					HALF_HEIGHT,
					className
				)}
				data-side={side}
				data-slot="sheet-content"
				{...props}
			>
				<div
					className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
					data-slot="sheet-body"
				>
					{children}
				</div>
				{showCloseButton ? (
					<SheetPrimitive.Close
						data-slot="sheet-close"
						render={
							<Button
								className="absolute top-3 right-3 z-20"
								size="icon-sm"
								variant="ghost"
							/>
						}
					>
						<XIcon />
						<span className="sr-only">Close</span>
					</SheetPrimitive.Close>
				) : null}
			</SheetPrimitive.Popup>
		</SheetPortal>
	);
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"sticky top-0 z-10 flex shrink-0 flex-col gap-0.5 bg-popover p-4",
				className
			)}
			data-slot="sheet-header"
			{...props}
		/>
	);
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"sticky bottom-0 z-10 mt-auto flex shrink-0 flex-col gap-2 bg-popover p-4",
				className
			)}
			data-slot="sheet-footer"
			{...props}
		/>
	);
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
	return (
		<SheetPrimitive.Title
			className={cn("font-medium text-foreground text-sm", className)}
			data-slot="sheet-title"
			{...props}
		/>
	);
}

function SheetDescription({
	className,
	...props
}: SheetPrimitive.Description.Props) {
	return (
		<SheetPrimitive.Description
			className={cn("text-muted-foreground text-sm", className)}
			data-slot="sheet-description"
			{...props}
		/>
	);
}

export {
	Sheet,
	SheetClose,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
};
