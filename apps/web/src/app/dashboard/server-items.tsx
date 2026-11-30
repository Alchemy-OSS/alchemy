"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { getGame } from "@alchemy/shared/games";
import { hasPermission, serverAccess } from "@alchemy/shared/permissions";
import { formatCents, getPlan, LOCATIONS } from "@alchemy/shared/plans";
import type { Stats } from "@alchemy/shared/protocol";
import { Badge } from "@alchemy/ui/components/badge";
import { Button, buttonVariants } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { cn } from "@alchemy/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	ChevronDown,
	CreditCard,
	Loader2,
	Pin,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { CopyButton } from "@/components/copy-button";
import { GameIcon } from "@/components/game-icon";
import { ServerPowerActions } from "@/components/server-power-actions";
import { ServerStatusBadge } from "@/components/server-status-badge";
import { api } from "@/lib/api";
import { cardFooterText, wantsPlayerCount } from "@/lib/dashboard";
import {
	memoryUseText,
	nextSort,
	playersText,
	type SortDir,
	type SortKey,
} from "@/lib/dashboard-fleet";
import { formatMemory, formatRate, formatRelativeTime } from "@/lib/format";
import { createHoverIntent, prefetchPanelTab } from "@/lib/panel/prefetch";
import { panelKeys } from "@/lib/panel/queries";
import { routes } from "@/lib/routes";
import { DASHBOARD_IDLE_POLL_MS } from "@/lib/server-status";
import { formatFreeHours } from "@/lib/trial";
import { useWakerAvailable } from "@/lib/use-billing";
import { useCompleteCheckout } from "@/lib/use-checkout";

/** The live numbers of one running server, shared by cards, rows and sorting. */
export function statsSummaryQuery(id: string) {
	return {
		queryFn: () => api.stats(id),
		queryKey: panelKeys.statsSummary(id),
		refetchInterval: DASHBOARD_IDLE_POLL_MS,
		refetchIntervalInBackground: false,
		retry: false,
		staleTime: 30_000,
	};
}

/** What every server row or card needs to be selected, pinned and pointed at. */
export interface ServerItemProps {
	/** The keyboard cursor is on this server. */
	cursor: boolean;
	onPin: (id: string) => void;
	onSelect: (id: string, range: boolean) => void;
	pinned: boolean;
	selected: boolean;
	server: GameServerDto;
}

/** Columns of the list from md up; the header and every row share them. */
const LIST_COLUMNS =
	"md:grid-cols-[minmax(0,1fr)_180px_110px_auto] lg:grid-cols-[minmax(0,1fr)_200px_110px_64px_96px_auto]";

/** Player count (U10): one cheap stats read per running card, refreshed slowly. */
function CardFooterStatus({ server }: { server: GameServerDto }) {
	const wakerAvailable = useWakerAvailable(server.location);
	const wanted = wantsPlayerCount(server);
	const stats = useQuery({
		...statsSummaryQuery(server.id),
		enabled: wanted,
	});
	const text = cardFooterText(
		server,
		wanted ? (stats.data?.stats?.players ?? null) : null,
		wakerAvailable
	);
	return (
		<span className="text-[13px] text-muted-foreground tabular-nums">
			{text ??
				(server.lastSeenAt
					? `Seen ${formatRelativeTime(server.lastSeenAt)}`
					: `Created ${formatRelativeTime(server.createdAt)}`)}
		</span>
	);
}

function serverMeta(server: GameServerDto) {
	const plan = getPlan(server.planId);
	const location = LOCATIONS[server.location];
	return {
		game: getGame(server.gameId),
		location,
		plan,
		planLabel: plan
			? `${plan.name.split(" ")[0]} · ${formatMemory(plan.memoryMb)}`
			: server.planId,
	};
}

/** The server's rate (hourly on usage billing); null when it is free. */
function priceLabel(server: GameServerDto): string | null {
	const plan = getPlan(server.planId);
	if (!plan || server.trial || server.billing.mode === "free") {
		return null;
	}
	if (server.billing.mode === "subscription") {
		return `${formatCents(plan.priceMonthlyCents)}/mo`;
	}
	return `${formatRate(plan.priceHourlyCents)}/h`;
}

function ConnectAddress({ server }: { server: GameServerDto }) {
	if (!server.connectAddress) {
		return (
			<span className="text-[13px] text-muted-foreground">
				{server.status === "pending_payment"
					? "Awaiting payment"
					: "Address pending…"}
			</span>
		);
	}
	return (
		<span className="flex min-w-0 items-center gap-1">
			<code className="truncate font-sans text-[13px] tabular-nums">
				{server.connectAddress}
			</code>
			<CopyButton label="Copy address" value={server.connectAddress} />
		</span>
	);
}

function StatusMessage({ server }: { server: GameServerDto }) {
	const failing =
		server.status === "error" ||
		server.status === "unreachable" ||
		server.status === "suspended";
	if (!(server.statusMessage && failing)) {
		return null;
	}
	return (
		<p className="flex items-start gap-1.5 text-[13px] text-destructive">
			<AlertTriangle className="mt-0.5 size-3 shrink-0" />
			{server.statusMessage}
		</p>
	);
}

/**
 * The checkbox of a row or card. Shift + click selects the range from the
 * row picked before it.
 */
function SelectBox({
	server,
	selected,
	onSelect,
	className,
}: {
	server: GameServerDto;
	selected: boolean;
	onSelect: (id: string, range: boolean) => void;
	className?: string;
}) {
	const shift = useRef(false);
	const onPointerDown = useCallback((event: React.PointerEvent) => {
		shift.current = event.shiftKey;
	}, []);
	// Shift + click would otherwise select the text between the two rows.
	const onMouseDown = useCallback((event: React.MouseEvent) => {
		if (event.shiftKey) {
			event.preventDefault();
		}
	}, []);
	const onKeyDown = useCallback(() => {
		shift.current = false;
	}, []);
	const onCheckedChange = useCallback(() => {
		onSelect(server.id, shift.current);
		shift.current = false;
	}, [onSelect, server.id]);
	return (
		<Checkbox
			aria-label={`Select ${server.name}`}
			checked={selected}
			className={cn("relative z-10", className)}
			onCheckedChange={onCheckedChange}
			onKeyDown={onKeyDown}
			onMouseDown={onMouseDown}
			onPointerDown={onPointerDown}
		/>
	);
}

/** Keeps a server at the top of the list. Quiet until hovered or pinned. */
function PinButton({
	server,
	pinned,
	onPin,
}: {
	server: GameServerDto;
	pinned: boolean;
	onPin: (id: string) => void;
}) {
	const onClick = useCallback(() => onPin(server.id), [onPin, server.id]);
	return (
		<Button
			aria-label={pinned ? `Unpin ${server.name}` : `Pin ${server.name}`}
			aria-pressed={pinned}
			className={cn(
				"relative z-10 -my-1 shrink-0 focus-visible:opacity-100",
				pinned
					? "text-foreground"
					: "opacity-0 group-hover/item:opacity-100 [@media(hover:none)]:opacity-50"
			)}
			onClick={onClick}
			size="icon-xs"
			title={pinned ? "Unpin" : "Pin to the top"}
			type="button"
			variant="ghost"
		>
			<Pin className={pinned ? "fill-current" : undefined} />
		</Button>
	);
}

/**
 * The link into a server's panel. Focusing or touching it, or resting the
 * pointer on it, loads the Overview data ahead of the click, so the panel
 * opens filled in.
 */
function ServerLink({
	className,
	server,
}: {
	className: string;
	server: GameServerDto;
}) {
	const queryClient = useQueryClient();
	const intent = useMemo(
		() =>
			createHoverIntent((target: GameServerDto) =>
				prefetchPanelTab(queryClient, target.id, "", target)
			),
		[queryClient]
	);
	useEffect(() => intent.cancel, [intent]);
	const warmNow = useCallback(() => intent.now(server), [intent, server]);
	const warmSoon = useCallback(() => intent.enter(server), [intent, server]);
	return (
		<Link
			className={className}
			href={routes.server(server.id)}
			onFocus={warmNow}
			onPointerEnter={warmSoon}
			onPointerLeave={intent.cancel}
			onTouchStart={warmNow}
			// The whole panel page, so the click needs no trip to the web server.
			prefetch
		>
			{server.name}
		</Link>
	);
}

export function ServerCard({
	server,
	selected,
	cursor,
	pinned,
	onSelect,
	onPin,
}: ServerItemProps) {
	const { game, location, planLabel } = serverMeta(server);
	const price = priceLabel(server);
	return (
		<article
			className={cn(
				"group group/item relative flex scroll-mt-20 scroll-mb-24 flex-col rounded-xl bg-card transition-colors hover:bg-[color-mix(in_oklch,var(--card),var(--foreground)_4%)]",
				selected && "bg-foreground/[0.06] hover:bg-foreground/[0.06]",
				cursor && "ring-2 ring-foreground"
			)}
			data-server-id={server.id}
		>
			<div className="flex items-start justify-between gap-3 p-4">
				<div className="min-w-0">
					<h2 className="flex min-w-0 items-center gap-2 font-medium text-sm">
						<SelectBox
							onSelect={onSelect}
							selected={selected}
							server={server}
						/>
						<GameIcon
							className="size-5 shrink-0 text-muted-foreground"
							gameId={server.gameId}
						/>
						<ServerLink
							className="truncate after:absolute after:inset-0"
							server={server}
						/>
						<PinButton onPin={onPin} pinned={pinned} server={server} />
					</h2>
					<p className="mt-0.5 truncate text-[13px] text-muted-foreground">
						{game?.name ?? server.gameId}
					</p>
					<CardBadges server={server} />
				</div>
				<ServerStatusBadge
					live={false}
					powerState={server.powerState}
					status={server.status}
				/>
			</div>
			<div className="relative z-10 space-y-1.5 px-4 pb-4">
				<ConnectAddress server={server} />
				<p className="truncate text-[13px] text-muted-foreground tabular-nums">
					{planLabel} · {location ? location.city : server.location}
					{price ? ` · ${price}` : null}
				</p>
				<StatusMessage server={server} />
			</div>
			<div className="relative z-10 mt-auto flex min-h-12 items-center justify-between gap-2 px-4 py-2">
				<CardFooterStatus server={server} />
				<ServerActionsOrLink server={server} />
			</div>
		</article>
	);
}

/**
 * Badges under the game name, on their own wrapping row so they never
 * truncate the game name (v5 fix for the trial card).
 */
function CardBadges({ server }: { server: GameServerDto }) {
	const shared = serverAccess(server).role === "member";
	if (!(shared || server.trial)) {
		return null;
	}
	return (
		<div className="mt-1 flex flex-wrap gap-1">
			<SharedBadge server={server} />
			<TrialBadge server={server} />
		</div>
	);
}

/** Free trial hours left (v4 F10). */
function TrialBadge({ server }: { server: GameServerDto }) {
	if (!server.trial) {
		return null;
	}
	return (
		<Badge
			title={`Free trial: ${formatFreeHours(server.trial.freeHoursRemaining)} of running time left`}
			variant="outline"
		>
			Free · {formatFreeHours(server.trial.freeHoursRemaining)} left
		</Badge>
	);
}

/** "Shared" marker for servers the user is a member of, not the owner (F5). */
function SharedBadge({ server }: { server: GameServerDto }) {
	if (serverAccess(server).role !== "member") {
		return null;
	}
	return (
		<Badge
			className="shrink-0"
			title="Shared with you by the owner"
			variant="secondary"
		>
			Shared
		</Badge>
	);
}

function CompletePaymentButton({ server }: { server: GameServerDto }) {
	const checkout = useCompleteCheckout(server.id);
	const onClick = useCallback(
		(event: React.MouseEvent) => {
			event.preventDefault();
			event.stopPropagation();
			checkout.mutate();
		},
		[checkout]
	);
	return (
		<Button disabled={checkout.isPending} onClick={onClick} size="sm">
			{checkout.isPending ? (
				<Loader2 className="animate-spin" />
			) : (
				<CreditCard />
			)}
			Complete payment
		</Button>
	);
}

function ServerActionsOrLink({ server }: { server: GameServerDto }) {
	if (server.status === "pending_payment") {
		if (!hasPermission(serverAccess(server), "billing")) {
			return null;
		}
		return (
			<div className="flex items-center gap-1.5">
				<Link
					className={buttonVariants({ size: "sm", variant: "ghost" })}
					href={routes.success(server.id)}
				>
					Check status
				</Link>
				<CompletePaymentButton server={server} />
			</div>
		);
	}
	return <ServerPowerActions server={server} />;
}

export function ServerRow({
	server,
	stats,
	compact,
	selected,
	cursor,
	pinned,
	onSelect,
	onPin,
}: ServerItemProps & {
	/** One line per server instead of two. */
	compact: boolean;
	/** Live numbers while the server runs, else null. */
	stats: Stats | null;
}) {
	const { game, location, planLabel } = serverMeta(server);
	const price = priceLabel(server);
	const gameLabel = game?.shortName ?? server.gameId;
	return (
		<div
			className={cn(
				"group/item relative scroll-mt-20 scroll-mb-24 px-3 transition-colors hover:bg-foreground/[0.02]",
				compact ? "py-1" : "py-3.5",
				selected && "bg-foreground/[0.03]",
				cursor && "bg-foreground/5 shadow-[inset_2px_0_0_var(--foreground)]"
			)}
			data-cursor={cursor || undefined}
			data-server-id={server.id}
		>
			<div
				className={cn(
					"grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5",
					LIST_COLUMNS
				)}
			>
				<div
					className={cn(
						"col-start-1 row-start-1 flex min-w-0 gap-3",
						compact ? "items-center" : "items-start"
					)}
				>
					<SelectBox
						className={compact ? undefined : "mt-1"}
						onSelect={onSelect}
						selected={selected}
						server={server}
					/>
					<GameIcon
						className={cn(
							"shrink-0 text-muted-foreground",
							compact ? "size-4" : "mt-0.5 size-5"
						)}
						gameId={server.gameId}
					/>
					<div className="min-w-0">
						<span className="flex min-w-0 items-center gap-2">
							<ServerLink
								className={cn(
									"truncate font-medium after:absolute after:inset-0",
									compact ? "text-[13px]" : "text-sm"
								)}
								server={server}
							/>
							<SharedBadge server={server} />
							{compact ? (
								<span className="hidden shrink-0 text-[13px] text-muted-foreground lg:inline">
									{gameLabel}
								</span>
							) : null}
							<PinButton onPin={onPin} pinned={pinned} server={server} />
						</span>
						{compact ? null : (
							<>
								<p className="truncate text-[13px] text-muted-foreground tabular-nums">
									{gameLabel} · {planLabel}
									{location ? ` · ${location.city}` : null}
									{price ? ` · ${price}` : null}
								</p>
								<StatusMessage server={server} />
							</>
						)}
					</div>
				</div>
				<div className="relative z-10 col-start-1 row-start-2 min-w-0 md:col-start-2 md:row-start-1">
					<ConnectAddress server={server} />
				</div>
				<div
					className="col-start-2 row-start-1 justify-self-end md:col-start-3 md:justify-self-start"
					title={compact ? (server.statusMessage ?? undefined) : undefined}
				>
					<ServerStatusBadge
						live={false}
						powerState={server.powerState}
						status={server.status}
					/>
				</div>
				<span className="hidden text-[13px] text-muted-foreground tabular-nums lg:col-start-4 lg:row-start-1 lg:block">
					{playersText(stats?.players)}
				</span>
				<span className="hidden whitespace-nowrap text-[13px] text-muted-foreground tabular-nums lg:col-start-5 lg:row-start-1 lg:block">
					{memoryUseText(stats)}
				</span>
				<div className="relative z-10 col-start-2 row-start-2 flex items-center justify-end gap-3 md:col-start-4 md:row-start-1 md:min-w-44 lg:col-start-6">
					<ServerActionsOrLink server={server} />
				</div>
			</div>
		</div>
	);
}

function SortHeader({
	sortKey,
	current,
	onSort,
	className,
	children,
}: {
	sortKey: SortKey;
	current: { sortDir: SortDir; sortKey: SortKey };
	onSort: (sort: { sortDir: SortDir; sortKey: SortKey }) => void;
	className?: string;
	children: string;
}) {
	const active = current.sortKey === sortKey;
	const onClick = useCallback(
		() => onSort(nextSort(current, sortKey)),
		[current, onSort, sortKey]
	);
	const Arrow = current.sortDir === "asc" ? ArrowUp : ArrowDown;
	return (
		<button
			aria-label={`Sort by ${children.toLowerCase()}`}
			className={cn(
				"flex items-center gap-1 justify-self-start rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
				active && "text-foreground",
				className
			)}
			onClick={onClick}
			type="button"
		>
			{children}
			{active ? <Arrow className="size-3" /> : null}
		</button>
	);
}

/** Column names over the list (md and up): select all, click to sort. */
export function ListHeader({
	selection,
	sort,
	onSelectAll,
	onSort,
}: {
	selection: "all" | "some" | "none";
	sort: { sortDir: SortDir; sortKey: SortKey };
	onSelectAll: () => void;
	onSort: (sort: { sortDir: SortDir; sortKey: SortKey }) => void;
}) {
	return (
		<div
			className={cn(
				"hidden items-center gap-x-4 px-3 pb-2 text-[12px] text-muted-foreground md:grid",
				LIST_COLUMNS
			)}
		>
			<span className="flex items-center gap-3">
				<Checkbox
					aria-label="Select every server shown"
					checked={selection === "all"}
					indeterminate={selection === "some"}
					onCheckedChange={onSelectAll}
				/>
				<SortHeader current={sort} onSort={onSort} sortKey="name">
					Server
				</SortHeader>
			</span>
			<span>Address</span>
			<SortHeader current={sort} onSort={onSort} sortKey="status">
				Status
			</SortHeader>
			<SortHeader
				className="hidden lg:flex"
				current={sort}
				onSort={onSort}
				sortKey="players"
			>
				Players
			</SortHeader>
			<span className="hidden lg:block">Memory</span>
			<span className="md:min-w-44" />
		</div>
	);
}

/** The name of a group and how many servers it holds; click to fold it. */
export function GroupHeader({
	id,
	label,
	count,
	collapsed,
	onToggle,
}: {
	id: string;
	label: string;
	count: number;
	collapsed: boolean;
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
				{label}
				<span className="font-normal text-muted-foreground tabular-nums">
					{count}
				</span>
			</button>
		</h2>
	);
}
