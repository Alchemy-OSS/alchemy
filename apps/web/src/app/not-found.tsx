import type { Metadata } from "next";

import { NotFoundLinks } from "@/components/not-found-links";
import { NotFoundReference } from "@/components/not-found-reference";
import { NO_INDEX } from "@/lib/site";

export const metadata: Metadata = { robots: NO_INDEX, title: "Page not found" };

export default function NotFound() {
	return (
		<div className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
			<p className="text-muted-foreground text-sm tabular-nums">404</p>
			<h1 className="font-semibold text-3xl tracking-[-0.04em]">
				This page doesn't exist
			</h1>
			<p className="text-muted-foreground">
				The link may be broken, or the page was moved.
			</p>
			<NotFoundReference />
			<NotFoundLinks />
		</div>
	);
}
