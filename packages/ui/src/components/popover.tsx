"use client";

import { useIsMobile } from "@alchemy/ui/hooks/use-mobile";
import { phonePopup } from "@alchemy/ui/lib/phone-popup";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import type * as React from "react";

/*
 * On a phone the popover opens as a floating bottom card over a dimmer
 * (phone-drawers.css, data-phone-drawer) and holds the page still while it
 * is open, like a sheet; from md up it hangs off its trigger.
 */
function Popover({ modal, ...props }: PopoverPrimitive.Root.Props) {
	const phone = useIsMobile();
	return (
		<PopoverPrimitive.Root
			data-slot="popover"
			modal={phone ? true : modal}
			{...props}
		/>
	);
}

function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
	return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverContent({
	className,
	align = "center",
	alignOffset = 0,
	side = "bottom",
	sideOffset = 4,
	...props
}: PopoverPrimitive.Popup.Props &
	Pick<
		PopoverPrimitive.Positioner.Props,
		"align" | "alignOffset" | "side" | "sideOffset"
	>) {
	return (
		<PopoverPrimitive.Portal>
			<PopoverPrimitive.Backdrop data-phone-drawer="backdrop" />
			<PopoverPrimitive.Positioner
				align={align}
				alignOffset={alignOffset}
				className="isolate z-50"
				data-phone-drawer="positioner"
				ref={phonePopup}
				side={side}
				sideOffset={sideOffset}
			>
				<PopoverPrimitive.Popup
					className={cn(
						"data-[side=bottom]:slide-in-from-top-1 data-[side=inline-end]:slide-in-from-left-1 data-[side=inline-start]:slide-in-from-right-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 data-open:fade-in-0 data-open:zoom-in-97 data-closed:fade-out-0 data-closed:zoom-out-99 z-50 flex w-72 origin-(--transform-origin) flex-col gap-2.5 rounded-md border bg-popover p-3 text-popover-foreground text-sm shadow-lg outline-hidden duration-250 ease-smooth data-closed:animate-out data-open:animate-in data-closed:duration-150",
						className
					)}
					data-phone-drawer="popup"
					data-slot="popover-content"
					{...props}
				/>
			</PopoverPrimitive.Positioner>
		</PopoverPrimitive.Portal>
	);
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("flex flex-col gap-1 text-xs", className)}
			data-slot="popover-header"
			{...props}
		/>
	);
}

function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
	return (
		<PopoverPrimitive.Title
			className={cn("font-medium text-sm", className)}
			data-slot="popover-title"
			{...props}
		/>
	);
}

function PopoverDescription({
	className,
	...props
}: PopoverPrimitive.Description.Props) {
	return (
		<PopoverPrimitive.Description
			className={cn("text-muted-foreground text-sm", className)}
			data-slot="popover-description"
			{...props}
		/>
	);
}

export {
	Popover,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
};
