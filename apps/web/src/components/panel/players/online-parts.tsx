"use client";

import type { GameId } from "@alchemy/shared/games";
import type { Player, PlayersSnapshot } from "@alchemy/shared/players";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { TableHead } from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useCallback, useState } from "react";

import { errorMessage } from "@/lib/errors";
import {
	avatarUrl,
	noPlayerListText,
	playersOnlineText,
	unnamedPlayersText,
} from "@/lib/panel/players";
import {
	capacityOf,
	type PlayerSort,
	type PlayerSortKey,
} from "@/lib/panel/players-pro";

/*
 * Pieces of the Players tab's online card: the avatar, the sortable column
 * head, the "3 of 20 players online" count and what the card says when it
 * has no rows.
 */

export function PlayerAvatar({
	gameId,
	player,
}: {
	gameId: GameId;
	player: Player;
}) {
	const url = avatarUrl(gameId, player);
	// A picture that does not load leaves the letter, not a broken image.
	const [failedUrl, setFailedUrl] = useState<string | null>(null);
	const onError = useCallback(() => setFailedUrl(url), [url]);
	if (url && url !== failedUrl) {
		return (
			// biome-ignore lint/performance/noImgElement: mc-heads.net isn't a configured next/image host; 24px avatars don't need optimization.
			// biome-ignore lint/a11y/noNoninteractiveElementInteractions: onError only notices that the picture did not load.
			<img
				alt={`${player.name}'s avatar`}
				className="size-6 shrink-0 rounded-[6px] [image-rendering:pixelated]"
				height={24}
				loading="lazy"
				onError={onError}
				src={url}
				width={24}
			/>
		);
	}
	return (
		<span
			aria-hidden
			className="flex size-6 shrink-0 items-center justify-center rounded-[6px] border font-medium text-[10px]"
		>
			{player.name.slice(0, 1).toUpperCase()}
		</span>
	);
}

export function SortHead({
	label,
	sortKey,
	sort,
	onSort,
	className,
	alignRight = false,
}: {
	label: string;
	sortKey: PlayerSortKey;
	sort: PlayerSort;
	onSort: (key: PlayerSortKey) => void;
	className?: string;
	alignRight?: boolean;
}) {
	const active = sort.key === sortKey;
	const onClick = useCallback(() => onSort(sortKey), [onSort, sortKey]);
	let ariaSort: "ascending" | "descending" | "none" = "none";
	if (active) {
		ariaSort = sort.descending ? "descending" : "ascending";
	}
	const Arrow = sort.descending ? ArrowDown : ArrowUp;
	return (
		<TableHead aria-sort={ariaSort} className={className}>
			<button
				className={cn(
					"inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
					alignRight && "flex-row-reverse",
					active && "text-foreground"
				)}
				onClick={onClick}
				type="button"
			>
				{label}
				<Arrow
					aria-hidden
					className={cn("size-3", active ? "opacity-100" : "opacity-0")}
				/>
			</button>
		</TableHead>
	);
}

/** "3 of 20 players online" with a thin bar; red when the server is full. */
export function OnlineCount({ online, max }: { online: number; max: number }) {
	const capacity = capacityOf(online, max);
	return (
		<>
			<span>
				{max > 0
					? `${online} of ${max} players online`
					: playersOnlineText(online)}
			</span>
			{max > 0 ? (
				<span
					aria-hidden
					className="h-1 w-16 overflow-hidden rounded-full bg-muted"
				>
					<span
						className={cn(
							"block h-full rounded-full",
							capacity.full ? "bg-destructive" : "bg-foreground/50"
						)}
						style={{ width: `${capacity.fraction * 100}%` }}
					/>
				</span>
			) : null}
			{capacity.full ? <span>Full</span> : null}
		</>
	);
}

/** What the card shows instead of the table, or null when there are rows. */
export function onlineNotice(
	gameId: GameId,
	playersQuery: UseQueryResult<PlayersSnapshot>,
	shown: number,
	query: string
): React.ReactNode {
	if (playersQuery.isPending) {
		return (
			<div className="space-y-2">
				<Skeleton className="h-9" />
				<Skeleton className="h-9" />
			</div>
		);
	}
	if (playersQuery.isError) {
		return (
			<p className="text-muted-foreground text-sm">
				Couldn't load players: {errorMessage(playersQuery.error)}
			</p>
		);
	}
	const snapshot = playersQuery.data;
	if (!snapshot.supported) {
		return (
			<p className="text-muted-foreground text-sm">
				{noPlayerListText(gameId)}
			</p>
		);
	}
	if (snapshot.players.length === 0) {
		// A count without names (Valheim sends blank names): no rows.
		const unnamed = unnamedPlayersText(snapshot.online, 0);
		return (
			<Empty className="py-10">
				<EmptyHeader>
					<EmptyTitle>
						{unnamed ? playersOnlineText(snapshot.online) : "Nobody's online"}
					</EmptyTitle>
					<EmptyDescription>
						{unnamed ?? "Players show up here as soon as they join."}
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		);
	}
	if (shown === 0) {
		return (
			<p className="py-6 text-center text-muted-foreground text-sm">
				Nobody online matches "{query.trim()}".
			</p>
		);
	}
	return null;
}
