"use client";

import { Button } from "@alchemy/ui/components/button";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";
import { XIcon } from "lucide-react";

/*
 * The phone's bottom drawer. Below `md` the shared dialog and alert dialog
 * open as this drawer (menus, popovers and selects take the same shape in
 * phone-drawers.css). It floats as a card like the shared sheet: held off
 * the left, right and bottom edges by an 8px gap and clear of the home bar,
 * all four corners rounded. It is never taller than half the screen: its
 * body scrolls inside the card while the close button, a dialog's header
 * and its footer stay pinned. A swipe down or a tap outside dismisses it,
 * and it rises above the phone keyboard while a field has focus.
 */

/** Off screen by the card's own height plus the gap under it. */
const HIDDEN =
	"data-ending-style:translate-y-[calc(100%+var(--drawer-gap)+env(safe-area-inset-bottom))] data-starting-style:translate-y-[calc(100%+var(--drawer-gap)+env(safe-area-inset-bottom))]";

const CARD =
	"relative flex max-h-[min(50dvh,calc(100dvh-var(--drawer-keyboard-inset,0px)-2*var(--drawer-gap)-env(safe-area-inset-top)))] w-full flex-col overflow-hidden rounded-xl border bg-popover bg-clip-padding text-popover-foreground text-sm shadow-2xl outline-none transition-transform duration-400 ease-smooth [translate:0_var(--drawer-swipe-movement-y,0px)] data-swiping:select-none data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*350ms)] data-swiping:duration-0";

function DrawerOverlay({
	className,
	...props
}: DrawerPrimitive.Backdrop.Props) {
	return (
		<DrawerPrimitive.Backdrop
			className={cn(
				"fixed inset-0 z-50 bg-black/10 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-400 ease-smooth data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*350ms)] data-swiping:duration-0 supports-backdrop-filter:backdrop-blur-xs",
				className
			)}
			data-slot="drawer-overlay"
			{...props}
		/>
	);
}

/**
 * The card and its scrolling body. `className` and `data-*` go to the body,
 * which takes over the role of the desktop popup's box; Base UI props (focus
 * targets, handlers) go to the card.
 */
function DrawerCard({
	bodyClassName,
	bodyProps,
	children,
	showCloseButton = true,
	...props
}: Omit<DrawerPrimitive.Popup.Props, "className"> & {
	bodyClassName?: string;
	bodyProps?: Record<string, string | undefined>;
	showCloseButton?: boolean;
}) {
	return (
		<DrawerPrimitive.Portal>
			<DrawerOverlay />
			<DrawerPrimitive.VirtualKeyboardProvider>
				<DrawerPrimitive.Viewport
					className="fixed inset-0 z-50 flex items-end justify-center px-(--drawer-gap) pb-[calc(var(--drawer-gap)+env(safe-area-inset-bottom)+var(--drawer-keyboard-inset,0px))] [--drawer-gap:0.5rem]"
					data-slot="drawer-viewport"
				>
					<DrawerPrimitive.Popup
						className={cn(CARD, HIDDEN)}
						data-slot="drawer-card"
						{...props}
					>
						<div
							aria-hidden
							className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-muted-foreground/30"
							data-slot="drawer-handle"
						/>
						<DrawerPrimitive.Content
							className={cn(
								"grid min-h-0 flex-1 gap-4 overflow-y-auto overscroll-contain p-5 pt-3",
								bodyClassName,
								"max-h-none! w-auto! max-w-none!"
							)}
							data-drawer-body=""
							{...bodyProps}
						>
							{children}
						</DrawerPrimitive.Content>
						{showCloseButton ? (
							<DrawerPrimitive.Close
								data-slot="drawer-close"
								render={
									<Button
										className="absolute top-2 right-2 z-20"
										size="icon-sm"
										variant="ghost"
									/>
								}
							>
								<XIcon />
								<span className="sr-only">Close</span>
							</DrawerPrimitive.Close>
						) : null}
					</DrawerPrimitive.Popup>
				</DrawerPrimitive.Viewport>
			</DrawerPrimitive.VirtualKeyboardProvider>
		</DrawerPrimitive.Portal>
	);
}

/** A string class name; Base UI's state function form has no state here. */
function classOf(className: unknown): string | undefined {
	return typeof className === "string" ? className : undefined;
}

/**
 * A drawer root for a component whose desktop root is a dialog root. The
 * dialog parts (trigger, close, title, description) work inside it
 * unchanged: Base UI's drawer is built on the same dialog context.
 */
function DrawerRoot(props: DrawerPrimitive.Root.Props) {
	return <DrawerPrimitive.Root {...props} />;
}

export { classOf, DrawerCard, DrawerOverlay, DrawerRoot };
