"use client";

import { BouncyAccordion } from "@alchemy/ui/components/bouncy-accordion";
import { Button } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { ArrowUp, ChevronDown } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback, useId, useState } from "react";

import { authClient } from "@/lib/auth-client";
import { routes } from "@/lib/routes";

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
		<div>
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

export interface FooterNavColumn {
	id: string;
	/** `<li>` items with one link each. */
	links: ReactNode;
	title: string;
}

const FOOTER_LIST =
	"text-muted-foreground text-sm [&_a:hover]:text-foreground [&_a]:block [&_a]:transition-colors";

/**
 * The footer's link columns: side by side from md up, and on phones one
 * bouncy accordion (the same one as the FAQ) so the footer is a few short
 * rows instead of one long list.
 */
export function FooterNav({
	columns,
	className,
}: {
	columns: FooterNavColumn[];
	/** Grid classes for the columns from md up. */
	className?: string;
}) {
	return (
		<>
			<div className="py-8 md:hidden">
				<BouncyAccordion
					classNames={{ title: "text-[15px]" }}
					items={columns.map((column) => ({
						description: (
							<ul className={cn(FOOTER_LIST, "[&_a]:py-2")}>{column.links}</ul>
						),
						id: column.id,
						title: column.title,
					}))}
				/>
			</div>
			<div className={cn("max-md:hidden", className)}>
				{columns.map((column) => (
					<div key={column.id}>
						<h3 className="mb-4 font-medium text-sm">{column.title}</h3>
						<ul className={cn(FOOTER_LIST, "[&_a]:py-1.5")}>{column.links}</ul>
					</div>
				))}
			</div>
		</>
	);
}

function scrollToTop() {
	const reduceMotion = window.matchMedia(
		"(prefers-reduced-motion: reduce)"
	).matches;
	window.scrollTo({ behavior: reduceMotion ? "auto" : "smooth", top: 0 });
}

/**
 * The account button of the footer's lead row: "Sign in" when signed out,
 * "Dashboard" when signed in, the same choice the header makes.
 */
export function FooterAccountLink({ className }: { className?: string }) {
	const { data: session } = authClient.useSession();
	return session ? (
		<Link className={className} href={routes.dashboard}>
			Dashboard
		</Link>
	) : (
		<Link className={className} href={routes.login()}>
			Sign in
		</Link>
	);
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
