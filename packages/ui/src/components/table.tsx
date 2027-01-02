"use client";

import { cn } from "cn";
import type * as React from "react";

/**
 * Rows are told apart by spacing and fills, never by lines: a soft fill
 * under the pointer, and a soft fill on every other row when `striped`.
 */
const ROW_ENDS =
	"[&_tbody_tr>*:first-child]:rounded-l-lg [&_tbody_tr>*:last-child]:rounded-r-lg";
const STRIPES =
	"[&_tbody_tr:nth-child(n):hover]:bg-foreground/[0.06] [&_tbody_tr:nth-child(odd)]:bg-foreground/[0.03]";

function Table({
	className,
	containerClassName,
	striped = false,
	...props
}: React.ComponentProps<"table"> & {
	/** For the scroll wrapper, such as a card fill with rounded corners. */
	containerClassName?: string;
	/** A soft fill on every other row, for wide tables that are read across. */
	striped?: boolean;
}) {
	return (
		<div
			className={cn("relative w-full overflow-x-auto", containerClassName)}
			data-slot="table-container"
		>
			<table
				className={cn(
					"w-full caption-bottom text-[13px]",
					ROW_ENDS,
					striped && STRIPES,
					className
				)}
				data-slot="table"
				{...props}
			/>
		</div>
	);
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
	return (
		<thead
			className={cn("[&_tr:hover]:bg-transparent", className)}
			data-slot="table-header"
			{...props}
		/>
	);
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
	return <tbody className={className} data-slot="table-body" {...props} />;
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
	return (
		<tfoot
			className={cn("bg-muted/50 font-medium", className)}
			data-slot="table-footer"
			{...props}
		/>
	);
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
	return (
		<tr
			className={cn(
				"transition-colors hover:bg-foreground/[0.03] has-aria-expanded:bg-foreground/[0.03] data-[state=selected]:bg-foreground/[0.05]",
				className
			)}
			data-slot="table-row"
			{...props}
		/>
	);
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
	return (
		<th
			className={cn(
				"h-10 whitespace-nowrap px-3 text-left align-middle font-normal text-muted-foreground text-xs [&:has([role=checkbox])]:pr-0",
				className
			)}
			data-slot="table-head"
			scope="col"
			{...props}
		/>
	);
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
	return (
		<td
			className={cn(
				"whitespace-nowrap px-3 py-3 align-middle [&:has([role=checkbox])]:pr-0",
				className
			)}
			data-slot="table-cell"
			{...props}
		/>
	);
}

function TableCaption({
	className,
	...props
}: React.ComponentProps<"caption">) {
	return (
		<caption
			className={cn("mt-4 text-muted-foreground text-xs", className)}
			data-slot="table-caption"
			{...props}
		/>
	);
}

export {
	Table,
	TableBody,
	TableCaption,
	TableCell,
	TableFooter,
	TableHead,
	TableHeader,
	TableRow,
};
