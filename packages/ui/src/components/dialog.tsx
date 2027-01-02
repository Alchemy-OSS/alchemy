"use client";

import { Button } from "@alchemy/ui/components/button";
import { classOf, DrawerCard, DrawerRoot } from "@alchemy/ui/components/drawer";
import { PhoneShape, usePhoneShape } from "@alchemy/ui/hooks/use-phone-shape";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import type { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import type * as React from "react";
import { use } from "react";

/**
 * A centred dialog from `md` up; on a phone the same dialog opens as the
 * bottom drawer (drawer.tsx). Trigger, close, title and description are the
 * dialog's own parts in both shapes. An open one keeps its shape
 * (use-phone-shape.ts).
 */
function Dialog({ ...props }: DialogPrimitive.Root.Props) {
	const { onOpenChange, phone } = usePhoneShape(props);
	const root = { ...props, onOpenChange };
	return (
		<PhoneShape value={phone}>
			{phone ? (
				<DrawerRoot {...(root as DrawerPrimitive.Root.Props)} />
			) : (
				<DialogPrimitive.Root data-slot="dialog" {...root} />
			)}
		</PhoneShape>
	);
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
	return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
	return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
	return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
	className,
	...props
}: DialogPrimitive.Backdrop.Props) {
	return (
		<DialogPrimitive.Backdrop
			className={cn(
				"data-open:fade-in-0 data-closed:fade-out-0 fixed inset-0 isolate z-50 bg-black/10 duration-250 ease-smooth data-closed:animate-out data-open:animate-in data-closed:duration-150 supports-backdrop-filter:backdrop-blur-xs",
				className
			)}
			data-slot="dialog-overlay"
			{...props}
		/>
	);
}

function DialogContent({
	className,
	children,
	showCloseButton = true,
	...props
}: DialogPrimitive.Popup.Props & {
	showCloseButton?: boolean;
}) {
	const phone = use(PhoneShape);
	if (phone) {
		return (
			<DrawerCard
				bodyClassName={cn("text-sm", classOf(className))}
				bodyProps={{ "data-slot": "dialog-content" }}
				showCloseButton={showCloseButton}
				{...(props as DrawerPrimitive.Popup.Props)}
			>
				{children}
			</DrawerCard>
		);
	}
	return (
		<DialogPortal>
			<DialogOverlay />
			<DialogPrimitive.Popup
				className={cn(
					"data-open:fade-in-0 data-open:zoom-in-96 data-closed:fade-out-0 data-closed:zoom-out-96 fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-popover p-5 text-popover-foreground text-sm shadow-2xl outline-none duration-250 ease-smooth data-closed:animate-out data-open:animate-in data-closed:duration-150 max-md:max-h-[calc(100dvh-2rem)] max-md:overflow-y-auto sm:max-w-sm",
					className
				)}
				data-slot="dialog-content"
				{...props}
			>
				{children}
				{showCloseButton ? (
					<DialogPrimitive.Close
						data-slot="dialog-close"
						render={
							<Button
								className="absolute top-2 right-2"
								size="icon-sm"
								variant="ghost"
							/>
						}
					>
						<XIcon />
						<span className="sr-only">Close</span>
					</DialogPrimitive.Close>
				) : null}
			</DialogPrimitive.Popup>
		</DialogPortal>
	);
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("flex flex-col gap-1 text-left", className)}
			data-slot="dialog-header"
			{...props}
		/>
	);
}

function DialogFooter({
	className,
	showCloseButton = false,
	children,
	...props
}: React.ComponentProps<"div"> & {
	showCloseButton?: boolean;
}) {
	return (
		<div
			className={cn(
				"flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
				className
			)}
			data-slot="dialog-footer"
			{...props}
		>
			{children}
			{showCloseButton ? (
				<DialogPrimitive.Close render={<Button variant="outline" />}>
					Close
				</DialogPrimitive.Close>
			) : null}
		</div>
	);
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
	return (
		<DialogPrimitive.Title
			className={cn("font-medium text-sm", className)}
			data-slot="dialog-title"
			{...props}
		/>
	);
}

function DialogDescription({
	className,
	...props
}: DialogPrimitive.Description.Props) {
	return (
		<DialogPrimitive.Description
			className={cn(
				"text-muted-foreground text-sm *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
				className
			)}
			data-slot="dialog-description"
			{...props}
		/>
	);
}

export {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogOverlay,
	DialogPortal,
	DialogTitle,
	DialogTrigger,
};
