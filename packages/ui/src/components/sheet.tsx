"use client";

import { Button } from "@alchemy/ui/components/button";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import type * as React from "react";

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
	return <SheetPrimitive.Root data-slot="sheet" {...props} />;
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
	"rounded-xl border [--sheet-gap:0.5rem] md:[--sheet-gap:0.75rem] data-[side=bottom]:inset-x-(--sheet-gap) data-[side=top]:inset-x-(--sheet-gap) data-[side=left]:left-(--sheet-gap) data-[side=right]:right-(--sheet-gap) data-[side=bottom]:bottom-[calc(var(--sheet-gap)+env(safe-area-inset-bottom))] data-[side=left]:bottom-[calc(var(--sheet-gap)+env(safe-area-inset-bottom))] data-[side=right]:bottom-[calc(var(--sheet-gap)+env(safe-area-inset-bottom))] data-[side=top]:top-[calc(var(--sheet-gap)+env(safe-area-inset-top))] data-[side=left]:top-[calc(var(--sheet-gap)+env(safe-area-inset-top))] data-[side=right]:top-[calc(var(--sheet-gap)+env(safe-area-inset-top))]";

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
	return (
		<SheetPortal>
			<SheetOverlay />
			<SheetPrimitive.Popup
				className={cn(
					"fixed z-50 flex flex-col bg-popover bg-clip-padding text-popover-foreground text-sm shadow-lg transition duration-400 ease-smooth data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem] data-[side=left]:w-3/4 data-[side=right]:w-3/4 data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:duration-350 data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm",
					FLOATING,
					className
				)}
				data-side={side}
				data-slot="sheet-content"
				{...props}
			>
				{children}
				{showCloseButton ? (
					<SheetPrimitive.Close
						data-slot="sheet-close"
						render={
							<Button
								className="absolute top-3 right-3"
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
			className={cn("flex flex-col gap-0.5 p-4", className)}
			data-slot="sheet-header"
			{...props}
		/>
	);
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("mt-auto flex flex-col gap-2 p-4", className)}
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
