"use client";

import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { cn } from "@alchemy/ui/lib/utils";
import { Search } from "lucide-react";
import { type ChangeEvent, type KeyboardEvent, useCallback } from "react";

import { gameCountText } from "@/lib/game-search";

/**
 * The search box over a long list of games, as on the games page. Enter
 * never sends the form it sits in: it picks the first match when the list
 * offers `onEnter`, and does nothing otherwise.
 */
export function GameSearchField({
	className,
	count,
	onChange,
	onEnter,
	value,
}: {
	className?: string;
	/** Matches shown, read out to screen readers as the search changes. */
	count: number;
	onChange: (value: string) => void;
	onEnter?: () => void;
	value: string;
}) {
	const onInput = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
		[onChange]
	);
	const onKeyDown = useCallback(
		(event: KeyboardEvent<HTMLInputElement>) => {
			if (event.key !== "Enter") {
				return;
			}
			event.preventDefault();
			onEnter?.();
		},
		[onEnter]
	);
	return (
		<div className={cn("relative", className)}>
			<Search
				aria-hidden
				className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
			/>
			<Input
				aria-label="Search games"
				autoComplete="off"
				className="pl-8"
				enterKeyHint="search"
				maxLength={64}
				onChange={onInput}
				onKeyDown={onKeyDown}
				placeholder="Search games"
				type="search"
				value={value}
			/>
			<p aria-live="polite" className="sr-only">
				{value.trim() ? gameCountText(count) : ""}
			</p>
		</div>
	);
}

/** In place of the list when nothing matches: one way back to every game. */
export function NoGameMatch({
	className,
	onClear,
}: {
	className?: string;
	onClear: () => void;
}) {
	return (
		<div
			className={cn(
				"flex flex-col items-center gap-3 rounded-lg bg-card px-6 py-10 text-center",
				className
			)}
		>
			<p className="font-medium text-sm">No game matches your search</p>
			<Button onClick={onClear} size="sm" type="button" variant="secondary">
				Show all games
			</Button>
		</div>
	);
}
