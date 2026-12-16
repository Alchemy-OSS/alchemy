"use client";

import type { LocationInfo } from "@alchemy/shared/plans";
import { CollapsibleTrigger } from "@alchemy/ui/components/collapsible";
import { ChevronDown } from "lucide-react";

import { LocationFlag } from "@/components/location-flag";

/**
 * The name of a group and how many servers it holds; click to fold it. It
 * sits inside the group's Collapsible (server-collection), so the servers
 * under it fold away on the same springs as every other fold-out.
 */
export function GroupHeader({
	label,
	count,
	location,
}: {
	label: string;
	count: number;
	/** Set when the servers are grouped by region: its flag leads the name. */
	location?: LocationInfo;
}) {
	return (
		<h2>
			<CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-sm px-3 py-2 text-left font-medium text-[13px] outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
				<ChevronDown className="size-3.5 -rotate-90 text-muted-foreground transition-transform group-data-[panel-open]:rotate-0" />
				{location ? <LocationFlag location={location} /> : null}
				{label}
				<span className="font-normal text-muted-foreground tabular-nums">
					{count}
				</span>
			</CollapsibleTrigger>
		</h2>
	);
}
