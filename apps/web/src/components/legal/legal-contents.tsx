"use client";

import { cn } from "@alchemy/ui/lib/utils";
import type { MouseEvent } from "react";
import { useEffect, useState } from "react";
import "./legal-contents.css";

export interface LegalHeading {
	id: string;
	text: string;
}

/** The section nearest the top of the viewport. */
function useActiveHeading(ids: string[]): string {
	const [active, setActive] = useState(ids[0] ?? "");
	useEffect(() => {
		const visible = new Set<string>();
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						visible.add(entry.target.id);
					} else {
						visible.delete(entry.target.id);
					}
				}
				const first = ids.find((id) => visible.has(id));
				if (first) {
					setActive(first);
				}
			},
			{ rootMargin: "-96px 0px -55% 0px" }
		);
		for (const id of ids) {
			const element = document.getElementById(id);
			if (element) {
				observer.observe(element);
			}
		}
		return () => observer.disconnect();
	}, [ids]);
	return active;
}

/** Smooth-scroll to the section (instant with reduced motion) and keep the hash. */
function jumpToSection(event: MouseEvent<HTMLAnchorElement>) {
	const id = event.currentTarget.hash.slice(1);
	const element = document.getElementById(id);
	if (!element) {
		return;
	}
	event.preventDefault();
	const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	element.scrollIntoView({
		behavior: reduce ? "auto" : "smooth",
		block: "start",
	});
	window.history.replaceState(null, "", `#${id}`);
}

/** Contents list with a tick per section; the current section's tick is solid. */
export function LegalContents({
	className,
	headings,
}: {
	className?: string;
	headings: LegalHeading[];
}) {
	const active = useActiveHeading(headings.map((heading) => heading.id));

	return (
		<nav
			aria-label="On this page"
			className={cn("flex flex-col gap-1", className)}
		>
			{headings.map((heading) => {
				const isActive = heading.id === active;
				return (
					<a
						aria-current={isActive ? "location" : undefined}
						className="legal-toc-link group/tick relative flex min-h-5 rounded-sm py-0.5 pe-10 text-sm leading-snug outline-none focus-visible:ring-2 focus-visible:ring-ring"
						href={`#${heading.id}`}
						key={heading.id}
						onClick={jumpToSection}
					>
						<span
							aria-hidden
							className={cn(
								"legal-toc-tick absolute end-0 top-[11px] h-[2px] rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none",
								isActive
									? "bg-foreground"
									: "bg-muted-foreground/30 dark:bg-muted-foreground/50"
							)}
						/>
						<span
							className={cn(
								"font-medium transition-colors",
								isActive
									? "text-foreground"
									: "text-muted-foreground group-hover/tick:text-foreground"
							)}
						>
							{heading.text}
						</span>
					</a>
				);
			})}
		</nav>
	);
}
