"use client";

import type { GameId } from "@alchemy/shared/games";
import {
	PLAYER_LIST_FILES,
	type Player,
	type PlayerAction,
	type PlayersSnapshot,
} from "@alchemy/shared/players";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Input } from "@alchemy/ui/components/input";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { cn } from "@alchemy/ui/lib/utils";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import {
	ArrowDown,
	ArrowUp,
	Loader2,
	Megaphone,
	MessageSquare,
	MoreHorizontal,
	RefreshCw,
	Search,
	UserPlus,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Keys } from "@/components/keys";
import { api } from "@/lib/api";
import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import { errorMessage } from "@/lib/errors";
import {
	actionInput,
	avatarUrl,
	DESTRUCTIVE_ACTIONS,
	formatConnected,
	PLAYER_ACTION_LABELS,
	PLAYER_LIST_UNAVAILABLE,
	playerListAvailable,
	rowActions,
} from "@/lib/panel/players";
import {
	capacityOf,
	filterPlayers,
	isOperator,
	isSourceGame,
	isWhitelisted,
	listAddAction,
	type Membership,
	membershipOf,
	nextPlayerSort,
	onlineRowActions,
	type PlayerSort,
	type PlayerSortKey,
	sortPlayers,
	supportsPrivateMessage,
} from "@/lib/panel/players-pro";
import { PLAYER_ACTION_SHORT } from "@/lib/panel/players-pro-actions";
import { selectionState, toggleSelected } from "@/lib/panel/players-pro-rows";
import { panelKeys } from "@/lib/panel/queries";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { shortcutStore } from "@/lib/shortcuts";

import { usePanel } from "../panel-context";
import { AgentGate, PermissionGate } from "../state-screens";
import { type PendingReason, PlayerReasonDialog } from "./player-action-dialog";
import { PlayerLists } from "./player-lists";
import {
	type MessageTarget,
	PlayerMessageDialog,
} from "./player-message-dialog";
import {
	type BatchProgress,
	usePlayerAction,
	usePlayerBatch,
} from "./use-player-action";
import { usePlayerKeys } from "./use-player-keys";

const REFETCH_MS = 30_000;
const LISTS_REFETCH_MS = 60_000;
const NO_SELECTION: ReadonlySet<string> = new Set();
const DEFAULT_SORT: PlayerSort = { descending: false, key: "name" };

function playerKey(player: Player): string {
	return `${player.name}-${player.userId ?? player.uuid ?? ""}`;
}

function PlayerAvatar({ gameId, player }: { gameId: GameId; player: Player }) {
	const url = avatarUrl(gameId, player);
	if (url) {
		return (
			// biome-ignore lint/performance/noImgElement: mc-heads.net isn't a configured next/image host; 24px avatars don't need optimization.
			<img
				alt={`${player.name}'s avatar`}
				className="size-6 shrink-0 rounded-[6px] [image-rendering:pixelated]"
				height={24}
				loading="lazy"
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

function ActionItem({
	action,
	onPick,
}: {
	action: PlayerAction;
	onPick: (action: PlayerAction) => void;
}) {
	const onClick = useCallback(() => onPick(action), [action, onPick]);
	return (
		<DropdownMenuItem
			onClick={onClick}
			variant={DESTRUCTIVE_ACTIONS.has(action) ? "destructive" : "default"}
		>
			{PLAYER_ACTION_LABELS[action]}
		</DropdownMenuItem>
	);
}

/** One action as a small button, for the row and for the selection bar. */
function ActionButton({
	action,
	disabled,
	label,
	onPick,
}: {
	action: PlayerAction;
	disabled: boolean;
	/** What screen readers and the tooltip say, e.g. "Kick Alex". */
	label: string;
	onPick: (action: PlayerAction) => void;
}) {
	const onClick = useCallback(() => onPick(action), [action, onPick]);
	return (
		<Button
			aria-label={label}
			className={
				DESTRUCTIVE_ACTIONS.has(action)
					? "hover:bg-destructive/10 hover:text-destructive"
					: undefined
			}
			disabled={disabled}
			onClick={onClick}
			size="xs"
			title={label}
			variant="ghost"
		>
			{PLAYER_ACTION_SHORT[action]}
		</Button>
	);
}

function SortHead({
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

function PlayerRow({
	player,
	isSource,
	membership,
	checked,
	busy,
	onToggle,
	onAction,
	onMessage,
}: {
	player: Player;
	isSource: boolean;
	membership: Membership;
	checked: boolean;
	busy: boolean;
	onToggle: (key: string) => void;
	onAction: (player: Player, action: PlayerAction) => void;
	/** Missing when the user may not write to the console. */
	onMessage?: (target: MessageTarget) => void;
}) {
	const { server } = usePanel();
	const key = playerKey(player);
	const actions = onlineRowActions(server.gameId, membership, player);
	const onPick = useCallback(
		(action: PlayerAction) => onAction(player, action),
		[onAction, player]
	);
	const onCheckedChange = useCallback(() => onToggle(key), [key, onToggle]);
	const message = useCallback(
		() => onMessage?.({ name: player.name }),
		[onMessage, player.name]
	);
	return (
		<TableRow data-state={checked ? "selected" : undefined}>
			<TableCell className="w-8 pr-0">
				<Checkbox
					aria-label={`Select ${player.name}`}
					checked={checked}
					onCheckedChange={onCheckedChange}
				/>
			</TableCell>
			<TableCell>
				<div className="flex min-w-0 items-center gap-2">
					<PlayerAvatar gameId={server.gameId} player={player} />
					<div className="min-w-0">
						<div className="flex min-w-0 items-center gap-1.5">
							<span className="truncate font-medium">{player.name}</span>
							{isOperator(membership, player) ? (
								<Badge variant="secondary">Operator</Badge>
							) : null}
							{isWhitelisted(membership, player) ? (
								<Badge className="hidden sm:inline-flex" variant="secondary">
									Whitelisted
								</Badge>
							) : null}
						</div>
						{player.uuid || player.steamId ? (
							<div className="truncate text-[11px] text-muted-foreground tabular-nums">
								{player.steamId ?? player.uuid}
							</div>
						) : null}
					</div>
				</div>
			</TableCell>
			{isSource ? (
				<>
					<TableCell className="hidden text-right tabular-nums sm:table-cell">
						{player.score ?? "—"}
					</TableCell>
					<TableCell className="hidden text-right tabular-nums sm:table-cell">
						{formatConnected(player.durationSeconds)}
					</TableCell>
				</>
			) : null}
			<TableCell className="hidden text-right tabular-nums md:table-cell">
				{player.pingMs === null ? "—" : `${player.pingMs} ms`}
			</TableCell>
			<TableCell className="text-right">
				<div className="hidden items-center justify-end gap-0.5 lg:flex">
					{onMessage ? (
						<Button
							aria-label={`Message ${player.name}`}
							onClick={message}
							size="icon-xs"
							title={`Message ${player.name}`}
							variant="ghost"
						>
							<MessageSquare />
						</Button>
					) : null}
					{actions.map((action) => (
						<ActionButton
							action={action}
							disabled={busy}
							key={action}
							label={`${PLAYER_ACTION_LABELS[action]}: ${player.name}`}
							onPick={onPick}
						/>
					))}
				</div>
				<div className="lg:hidden">
					<DropdownMenu>
						<DropdownMenuTrigger
							disabled={busy}
							render={
								<Button
									aria-label={`Actions for ${player.name}`}
									size="icon-xs"
									variant="ghost"
								/>
							}
						>
							<MoreHorizontal />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="w-48">
							{onMessage ? (
								<DropdownMenuItem onClick={message}>Message</DropdownMenuItem>
							) : null}
							{actions.map((action) => (
								<ActionItem action={action} key={action} onPick={onPick} />
							))}
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</TableCell>
		</TableRow>
	);
}

interface BulkItem {
	action: PlayerAction;
	players: Player[];
}

/** What can be done with the selected players, and how far a batch is. */
function SelectionBar({
	count,
	bulk,
	busy,
	progress,
	onBulk,
	onClear,
}: {
	count: number;
	bulk: BulkItem[];
	busy: boolean;
	progress: BatchProgress | null;
	onBulk: (action: PlayerAction) => void;
	onClear: () => void;
}) {
	return (
		<div
			aria-live="polite"
			className="flex flex-wrap items-center gap-1 rounded-lg bg-card px-3 py-1.5"
		>
			<span className="mr-2 font-medium text-xs">{count} selected</span>
			{bulk.map((item) => (
				<ActionButton
					action={item.action}
					disabled={busy}
					key={item.action}
					label={`${PLAYER_ACTION_LABELS[item.action]}: ${item.players.length} selected`}
					onPick={onBulk}
				/>
			))}
			{progress ? (
				<span className="flex items-center gap-1.5 text-muted-foreground text-xs tabular-nums">
					<Loader2 className="size-3 animate-spin" />
					{progress.done} of {progress.total}
				</span>
			) : null}
			<Button
				aria-label="Clear selection"
				className="ml-auto"
				disabled={busy}
				onClick={onClear}
				size="icon-xs"
				variant="ghost"
			>
				<X />
			</Button>
		</div>
	);
}

function OnlineTable({
	players,
	selected,
	sort,
	isSource,
	membership,
	busy,
	onAction,
	onMessage,
	onSort,
	onToggle,
	onToggleAll,
}: {
	players: Player[];
	selected: ReadonlySet<string>;
	sort: PlayerSort;
	isSource: boolean;
	membership: Membership;
	busy: boolean;
	onAction: (player: Player, action: PlayerAction) => void;
	onMessage?: (target: MessageTarget) => void;
	onSort: (key: PlayerSortKey) => void;
	onToggle: (key: string) => void;
	onToggleAll: () => void;
}) {
	const state = selectionState(selected, players.map(playerKey));
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead className="w-8">
						<Checkbox
							aria-label="Select all"
							checked={state === "all"}
							disabled={busy}
							indeterminate={state === "some"}
							onCheckedChange={onToggleAll}
						/>
					</TableHead>
					<SortHead label="Player" onSort={onSort} sort={sort} sortKey="name" />
					{isSource ? (
						<>
							<SortHead
								alignRight
								className="hidden text-right sm:table-cell"
								label="Score"
								onSort={onSort}
								sort={sort}
								sortKey="score"
							/>
							<SortHead
								alignRight
								className="hidden text-right sm:table-cell"
								label="Time"
								onSort={onSort}
								sort={sort}
								sortKey="time"
							/>
						</>
					) : null}
					<SortHead
						alignRight
						className="hidden text-right md:table-cell"
						label="Ping"
						onSort={onSort}
						sort={sort}
						sortKey="ping"
					/>
					<TableHead className="w-12 lg:w-auto">
						<span className="sr-only">Actions</span>
					</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{players.map((player) => (
					<PlayerRow
						busy={busy}
						checked={selected.has(playerKey(player))}
						isSource={isSource}
						key={playerKey(player)}
						membership={membership}
						onAction={onAction}
						onMessage={onMessage}
						onToggle={onToggle}
						player={player}
					/>
				))}
			</TableBody>
		</Table>
	);
}

/** "3 of 20 players online" with a thin bar; red when the server is full. */
function OnlineCount({ online, max }: { online: number; max: number }) {
	const capacity = capacityOf(online, max);
	return (
		<>
			<span>
				{online} of {max} players online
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
function onlineNotice(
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
				The player list is available while the game is running.
			</p>
		);
	}
	if (snapshot.players.length === 0) {
		return (
			<Empty className="py-10">
				<EmptyHeader>
					<EmptyTitle>Nobody's online</EmptyTitle>
					<EmptyDescription>
						{snapshot.online > 0
							? `${snapshot.online} player${snapshot.online === 1 ? " is" : "s are"} online, but the game doesn't report names.`
							: "Players show up here as soon as they join."}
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

interface PendingAction extends PendingReason {
	players: Player[];
}

function OnlinePlayers({
	query,
	onMessage,
}: {
	query: string;
	/** Missing when the user may not write to the console. */
	onMessage?: (target: MessageTarget) => void;
}) {
	const { server } = usePanel();
	const { gameId } = server;
	const { connected } = useServerSocket();
	const playersQuery = useQuery({
		queryFn: () => api.players.list(server.id),
		queryKey: panelKeys.players(server.id),
		// Live `players` frames keep the list current while the socket is up.
		refetchInterval: connected ? false : REFETCH_MS,
		refetchIntervalInBackground: false,
	});
	// Same cache entry as the Lists card: who is an operator or whitelisted.
	const listsQuery = useQuery({
		queryFn: () => api.players.lists(server.id),
		queryKey: panelKeys.playerLists(server.id),
		refetchInterval: LISTS_REFETCH_MS,
	});
	const membership = useMemo(
		() => membershipOf(listsQuery.data?.lists ?? []),
		[listsQuery.data]
	);
	const mutation = usePlayerAction();
	const batch = usePlayerBatch();
	const [reasonFor, setReasonFor] = useState<PendingAction | null>(null);
	const [sort, setSort] = useState(DEFAULT_SORT);
	const [selected, setSelected] = useState(NO_SELECTION);
	const isSource = isSourceGame(gameId);
	const busy = mutation.isPending || batch.running;

	const snapshot = playersQuery.data;
	const players = snapshot?.players;
	const visible = useMemo(
		() => sortPlayers(filterPlayers(players ?? [], query), sort),
		[players, query, sort]
	);
	const ids = useMemo(() => visible.map(playerKey), [visible]);
	const chosen = useMemo(
		() => visible.filter((player) => selected.has(playerKey(player))),
		[selected, visible]
	);
	// Per action, the selected players it makes sense for.
	const bulk = useMemo(
		() =>
			rowActions(gameId)
				.map((action) => ({
					action,
					players: chosen.filter((player) =>
						onlineRowActions(gameId, membership, player).includes(action)
					),
				}))
				.filter((item) => item.players.length > 0),
		[chosen, gameId, membership]
	);

	const onSort = useCallback(
		(key: PlayerSortKey) => setSort((current) => nextPlayerSort(current, key)),
		[]
	);
	const onToggle = useCallback(
		(key: string) => setSelected((current) => toggleSelected(current, key)),
		[]
	);
	const onToggleAll = useCallback(
		() =>
			setSelected((current) =>
				selectionState(current, ids) === "all" ? NO_SELECTION : new Set(ids)
			),
		[ids]
	);
	const clearSelection = useCallback(() => setSelected(NO_SELECTION), []);
	const onAction = useCallback(
		(player: Player, action: PlayerAction) => {
			if (DESTRUCTIVE_ACTIONS.has(action)) {
				setReasonFor({ action, name: player.name, players: [player] });
				return;
			}
			mutation.mutate(actionInput(gameId, action, player));
		},
		[gameId, mutation]
	);
	const onBulk = useCallback(
		(action: PlayerAction) => {
			const targets = bulk.find((item) => item.action === action)?.players;
			const [first] = targets ?? [];
			if (!(targets && first)) {
				return;
			}
			if (DESTRUCTIVE_ACTIONS.has(action)) {
				setReasonFor({
					action,
					name: targets.length === 1 ? first.name : `${targets.length} players`,
					players: targets,
				});
				return;
			}
			// Operator and whitelist changes can be taken back from the toast.
			batch
				.run(targets.map((player) => actionInput(gameId, action, player)))
				.finally(() => setSelected(NO_SELECTION));
		},
		[batch, bulk, gameId]
	);
	const cancelReason = useCallback(() => setReasonFor(null), []);
	const confirmReason = useCallback(
		(reason: string) => {
			if (!reasonFor) {
				return;
			}
			const inputs = reasonFor.players.map((player) =>
				actionInput(gameId, reasonFor.action, player, reason)
			);
			const [only] = inputs;
			if (only && inputs.length === 1) {
				mutation.mutate(only, { onSettled: () => setReasonFor(null) });
				return;
			}
			setReasonFor(null);
			batch.run(inputs).finally(() => setSelected(NO_SELECTION));
		},
		[batch, gameId, mutation, reasonFor]
	);
	const refetch = useCallback(() => playersQuery.refetch(), [playersQuery]);
	const messageEveryone = useCallback(
		() => onMessage?.({ name: null }),
		[onMessage]
	);
	const whisper = supportsPrivateMessage(gameId) ? onMessage : undefined;

	const notice = onlineNotice(playersQuery, visible.length, query);
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Online</CardTitle>
				<CardDescription className="flex items-center gap-2">
					{snapshot?.supported ? (
						<OnlineCount max={snapshot.max} online={snapshot.online} />
					) : (
						"Live player list"
					)}
				</CardDescription>
				<CardAction className="flex items-center gap-1">
					{onMessage ? (
						<Button
							disabled={!snapshot?.supported}
							onClick={messageEveryone}
							size="sm"
							variant="outline"
						>
							<Megaphone />
							<span className="hidden sm:inline">Message everyone</span>
							<span className="sm:hidden">Message</span>
							<Keys className="hidden lg:inline-flex" keys={["M"]} />
						</Button>
					) : null}
					<Button
						aria-label="Refresh players"
						disabled={playersQuery.isFetching}
						onClick={refetch}
						size="icon-sm"
						variant="ghost"
					>
						<RefreshCw
							className={playersQuery.isFetching ? "animate-spin" : undefined}
						/>
					</Button>
				</CardAction>
			</CardHeader>
			<CardContent className="py-4">
				{notice ?? (
					<div>
						{chosen.length > 0 ? (
							<SelectionBar
								bulk={bulk}
								busy={busy}
								count={chosen.length}
								onBulk={onBulk}
								onClear={clearSelection}
								progress={batch.progress}
							/>
						) : null}
						<OnlineTable
							busy={busy}
							isSource={isSource}
							membership={membership}
							onAction={onAction}
							onMessage={whisper}
							onSort={onSort}
							onToggle={onToggle}
							onToggleAll={onToggleAll}
							players={visible}
							selected={selected}
							sort={sort}
						/>
					</div>
				)}
			</CardContent>
			<PlayerReasonDialog
				busy={mutation.isPending}
				onCancel={cancelReason}
				onConfirm={confirmReason}
				pending={reasonFor}
			/>
		</Card>
	);
}

const SEARCH_LABEL = "Search players and lists";

/** Search, shortcuts and the two cards; inside the permission gates. */
function PlayersView() {
	const { can, server } = usePanel();
	const { gameId } = server;
	const { powerState } = useServerSocket();
	const [query, setQuery] = useState("");
	const [tab, setTab] = useState<string | null>(null);
	const [messageTo, setMessageTo] = useState<MessageTarget | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const addRef = useRef<HTMLInputElement>(null);
	const canMessage = can("console.write");
	const running = powerState === "running";

	const onSearch = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setQuery(event.target.value),
		[]
	);
	const clearSearch = useCallback(() => {
		setQuery("");
		searchRef.current?.focus();
	}, []);
	const onSearchKey = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key !== "Escape") {
				return;
			}
			if (event.currentTarget.value) {
				setQuery("");
			} else {
				event.currentTarget.blur();
			}
		},
		[]
	);
	const focusSearch = useCallback(() => {
		const input = searchRef.current;
		if (!input) {
			return false;
		}
		input.focus();
		input.select();
		return true;
	}, []);
	const focusAdd = useCallback(() => {
		const input = addRef.current;
		if (!input) {
			return false;
		}
		input.focus();
		input.scrollIntoView({ block: "center" });
		return true;
	}, []);
	const closeMessage = useCallback(() => setMessageTo(null), []);
	const messageEveryone = useCallback(() => {
		if (!(canMessage && running)) {
			return false;
		}
		setMessageTo({ name: null });
		return true;
	}, [canMessage, running]);

	usePlayerKeys({ f: focusSearch, m: messageEveryone, n: focusAdd });

	const shortcuts = useMemo(
		() => ({
			heading: "Players",
			id: "players",
			items: [
				{ keys: ["F"], label: SEARCH_LABEL },
				{ keys: ["N"], label: "Add a player to the open list" },
				...(canMessage ? [{ keys: ["M"], label: "Message everyone" }] : []),
				{ keys: ["Esc"], label: "Clear the search" },
			],
			order: 100,
		}),
		[canMessage]
	);
	useEffect(() => shortcutStore.register(shortcuts), [shortcuts]);

	const commands = useMemo<PaletteCommand[]>(() => {
		const list: PaletteCommand[] = [
			{
				icon: <Search />,
				id: "players-search",
				keywords: "find filter ban whitelist operator",
				label: SEARCH_LABEL,
				run: () => {
					// After the palette has closed and given the focus back.
					setTimeout(focusSearch, 50);
				},
				shortcut: ["F"],
			},
		];
		for (const file of PLAYER_LIST_FILES[gameId]) {
			const action = listAddAction(gameId, file.key);
			if (!action) {
				continue;
			}
			list.push({
				icon: <UserPlus />,
				id: `players-add-${file.key}`,
				keywords: `add name ${PLAYER_ACTION_LABELS[action]}`,
				label:
					action === "ban"
						? "Ban a player by name"
						: `Add a player to ${file.label.toLowerCase()}`,
				run: () => {
					setTab(file.key);
					setTimeout(focusAdd, 80);
				},
			});
		}
		if (canMessage) {
			list.push({
				disabled: !running,
				hint: running ? undefined : "The game is not running",
				icon: <Megaphone />,
				id: "players-broadcast",
				keywords: "say announce broadcast chat",
				label: "Message everyone",
				run: () => {
					messageEveryone();
				},
				shortcut: ["M"],
			});
		}
		return list;
	}, [canMessage, focusAdd, focusSearch, gameId, messageEveryone, running]);
	useEffect(
		() =>
			paletteStore.register({
				commands,
				heading: "Players",
				id: "players",
				order: 20,
			}),
		[commands]
	);

	return (
		<div className="grid gap-4">
			<div className="relative w-full sm:w-72">
				<Search
					aria-hidden
					className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					aria-label={SEARCH_LABEL}
					autoComplete="off"
					className="h-8 pr-8 pl-8"
					onChange={onSearch}
					onKeyDown={onSearchKey}
					placeholder={SEARCH_LABEL}
					ref={searchRef}
					spellCheck={false}
					value={query}
				/>
				{query ? (
					<button
						aria-label="Clear search"
						className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						onClick={clearSearch}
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
			<OnlinePlayers
				onMessage={canMessage ? setMessageTo : undefined}
				query={query}
			/>
			<PlayerLists addRef={addRef} onTab={setTab} query={query} tab={tab} />
			<PlayerMessageDialog onClose={closeMessage} target={messageTo} />
		</div>
	);
}

/** Games without a player list (generic family): no list and no actions. */
function PlayersUnavailable() {
	const { game } = usePanel();
	return (
		<Empty className="py-16">
			<EmptyHeader>
				<EmptyTitle>{PLAYER_LIST_UNAVAILABLE}</EmptyTitle>
				<EmptyDescription>
					Alchemy cannot read who is online in {game.shortName} yet, so there
					are no player actions here.
				</EmptyDescription>
			</EmptyHeader>
		</Empty>
	);
}

/** Players tab (F3): online players, actions and the ops/whitelist/ban lists. */
export function PlayersTab() {
	const { server } = usePanel();
	if (!playerListAvailable(server.gameId)) {
		return (
			<PermissionGate permission="players">
				<PlayersUnavailable />
			</PermissionGate>
		);
	}
	return (
		<PermissionGate permission="players">
			<AgentGate>
				<PlayersView />
			</AgentGate>
		</PermissionGate>
	);
}
