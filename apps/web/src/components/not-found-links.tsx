"use client";

import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import Link from "next/link";

import { routes } from "@/lib/routes";

/**
 * The two ways on from the "not found" page. A client component on purpose:
 * Next sends the not-found page with every page, and a `next/link` straight
 * in it pointed at the home page's code, so every page (sign-in, dashboard)
 * also downloaded the whole home page (#56).
 */
export function NotFoundLinks() {
	return (
		<div className="mt-4 flex flex-wrap justify-center gap-2">
			<Link className={cn(buttonVariants())} href={routes.home}>
				Go home
			</Link>
			<Link
				className={cn(buttonVariants({ variant: "outline" }))}
				href={routes.dashboard}
			>
				Servers
			</Link>
		</div>
	);
}
