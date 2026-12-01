"use client";

import type { LocationInfo } from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";
import { ChevronDown } from "lucide-react";
import { useCallback } from "react";

import { LocationFlag } from "@/components/location-flag";

/** The name of a group and how many servers it holds; click to fold it. */
export function GroupHeader({
	id,
	label,
	count,
	collapsed,
	location,
	onToggle,
}: {
	id: string;
	label: string;
	count: number;
	collapsed: boolean;
	/** Set when the servers are grouped by region: its flag leads the name. */
	location?: LocationInfo;
	onToggle: (groupId: string) => void;
}) {
	const onClick = useCallback(() => onToggle(id), [id, onToggle]);
	return (
		<h2>
			<button
				aria-expanded={!collapsed}
				className="flex w-full items-center gap-1.5 rounded-sm px-2 py-2 text-left font-medium text-[13px] outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
				onClick={onClick}
				type="button"
			>
				<ChevronDown
					className={cn(
						"size-3.5 text-muted-foreground transition-transform",
						collapsed && "-rotate-90"
					)}
				/>
				{location ? <LocationFlag location={location} /> : null}
				{label}
				<span className="font-normal text-muted-foreground tabular-nums">
					{count}
				</span>
			</button>
		</h2>
	);
}
