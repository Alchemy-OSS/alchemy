"use client";

import { Button } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowUp, ChevronDown } from "lucide-react";
import { type ReactNode, useCallback, useId, useState } from "react";

/**
 * One link column of the footer. On phones the title is a disclosure button,
 * so the footer is a few short rows instead of one long list; from md up it
 * is a plain heading with its links always shown.
 */
export function FooterColumn({
	title,
	children,
}: {
	title: string;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const toggle = useCallback(() => setOpen((value) => !value), []);
	const listId = useId();
	return (
		<div className="max-md:border-b">
			<h3 className="font-medium text-sm md:mb-4">
				<button
					aria-controls={listId}
					aria-expanded={open}
					className="flex min-h-11 w-full items-center justify-between gap-4 text-start md:hidden"
					onClick={toggle}
					type="button"
				>
					{title}
					<ChevronDown
						aria-hidden="true"
						className={cn(
							"size-4 text-muted-foreground transition-transform",
							open && "rotate-180"
						)}
					/>
				</button>
				<span className="max-md:hidden">{title}</span>
			</h3>
			<ul
				className={cn(
					open ? "pb-4" : "hidden",
					"text-muted-foreground text-sm md:block md:pb-0 [&_a:hover]:text-foreground [&_a]:block [&_a]:py-2.5 [&_a]:transition-colors md:[&_a]:py-1.5"
				)}
				id={listId}
			>
				{children}
			</ul>
		</div>
	);
}

function scrollToTop() {
	const reduceMotion = window.matchMedia(
		"(prefers-reduced-motion: reduce)"
	).matches;
	window.scrollTo({ behavior: reduceMotion ? "auto" : "smooth", top: 0 });
}

/** Returns to the top of the page; sits beside the theme button. */
export function BackToTop() {
	return (
		<Button
			onClick={scrollToTop}
			size="icon"
			title="Back to top"
			variant="ghost"
		>
			<ArrowUp aria-hidden="true" className="size-4" />
			<span className="sr-only">Back to top</span>
		</Button>
	);
}
