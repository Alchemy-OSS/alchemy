"use client";

import { Button } from "@alchemy/ui/components/button";
import { RefreshCw } from "lucide-react";
import { PullToRefresh } from "./pull-to-refresh";

/** Loads a page's list again. On a phone, pulling the page down does it too. */
export function RefreshButton({
	busy,
	className,
	label = "Refresh",
	onPull,
	onRefresh,
	title,
}: {
	busy: boolean;
	className?: string;
	label?: string;
	/** When a pull at the top of the page loads more than this one list. */
	onPull?: () => unknown;
	onRefresh: () => unknown;
	title?: string;
}) {
	return (
		<>
			<Button
				aria-label={label}
				className={className}
				disabled={busy}
				onClick={onRefresh}
				size="icon-sm"
				title={title}
				variant="ghost"
			>
				<RefreshCw className={busy ? "animate-spin" : undefined} />
			</Button>
			<PullToRefresh onRefresh={onPull ?? onRefresh} />
		</>
	);
}
