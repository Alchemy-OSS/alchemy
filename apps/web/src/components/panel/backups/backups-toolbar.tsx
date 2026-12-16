"use client";

import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { Search, Trash2, X } from "lucide-react";
import { type RefObject, useCallback } from "react";

import { Keys } from "@/components/keys";

/** Search over the list, and what can be done with the picked backups. */
export function BackupsToolbar({
	busy,
	onClearSelection,
	onDeleteSelected,
	onSearch,
	search,
	searchRef,
	selectedCount,
}: {
	busy: boolean;
	onClearSelection: () => void;
	onDeleteSelected: () => void;
	onSearch: (value: string) => void;
	search: string;
	searchRef: RefObject<HTMLInputElement | null>;
	selectedCount: number;
}) {
	const change = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onSearch(event.target.value),
		[onSearch]
	);
	const clear = useCallback(() => onSearch(""), [onSearch]);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key !== "Escape") {
				return;
			}
			if (event.currentTarget.value) {
				onSearch("");
			} else {
				event.currentTarget.blur();
			}
		},
		[onSearch]
	);
	return (
		<div className="flex min-h-8 flex-wrap items-center gap-2">
			<div className="relative w-full sm:w-64">
				<Search
					aria-hidden
					className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					aria-label="Search backups"
					className="h-8 pr-8 pl-8"
					onChange={change}
					onKeyDown={onKeyDown}
					placeholder="Search backups"
					ref={searchRef}
					value={search}
				/>
				{search ? (
					<button
						aria-label="Clear search"
						className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						onClick={clear}
						type="button"
					>
						<X className="size-3.5" />
					</button>
				) : (
					<Keys
						className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 sm:inline-flex"
						keys={["F"]}
					/>
				)}
			</div>
			{selectedCount > 0 ? (
				<div
					aria-live="polite"
					className="flex items-center gap-2 max-sm:w-full sm:ml-auto"
				>
					<span className="text-muted-foreground text-sm tabular-nums max-sm:mr-auto">
						{selectedCount} selected
					</span>
					<Button onClick={onClearSelection} size="sm" variant="ghost">
						Clear
					</Button>
					<Button
						disabled={busy}
						onClick={onDeleteSelected}
						size="sm"
						variant="destructive"
					>
						<Trash2 /> Delete
					</Button>
				</div>
			) : null}
		</div>
	);
}
