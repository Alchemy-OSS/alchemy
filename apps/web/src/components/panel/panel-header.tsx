"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { cpuLabel } from "@alchemy/shared/cpu-label";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@alchemy/ui/components/popover";
import { cn } from "@alchemy/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	ChevronsUpDown,
	Copy,
	LayoutDashboard,
	Loader2,
	Pencil,
	X,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { GameIcon } from "@/components/game-icon";
import { INLINE_FLAG, LocationFlag } from "@/components/location-flag";
import { ServerStatusBadge } from "@/components/server-status-badge";
import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatMemory } from "@/lib/format";
import {
	displayDiskTotal,
	formatBytes,
	formatPercent,
} from "@/lib/panel/format";
import { ADDRESS_COPIED_EVENT } from "@/lib/panel/getting-started";
import { switchServerHref } from "@/lib/panel/sections";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { shortPlanName } from "@/lib/plans-view";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";

import { AreaChart, MeterBar } from "./charts";
import { GuardedLink } from "./navigation-guard";
import { usePanel } from "./panel-context";
import { PowerControls } from "./power-controls";
import { SAMPLE_SWITCHER_SERVERS } from "./skeleton-samples";

function announceAddressCopied() {
	window.dispatchEvent(new Event(ADDRESS_COPIED_EVENT));
}

const COPIED_MS = 1500;

/**
 * The join address as one big copy target: the whole chip copies, not only
 * a small icon next to it.
 */
function AddressChip({ address }: { address: string }) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
		return () => window.clearTimeout(timer);
	}, [copied]);
	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(address);
			setCopied(true);
			announceAddressCopied();
		} catch {
			toast.error("Could not access the clipboard");
		}
	}, [address]);
	return (
		<button
			aria-label={copied ? "Address copied" : `Copy address ${address}`}
			className="inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-md bg-foreground/[0.05] px-2.5 text-[13px] tabular-nums outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring"
			onClick={copy}
			title="Copy address"
			type="button"
		>
			<span className="truncate">{address}</span>
			{copied ? (
				<Check aria-hidden className="size-3.5 shrink-0" />
			) : (
				<Copy aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
			)}
		</button>
	);
}

function selectVisibleServers(data: { servers: GameServerDto[] }) {
	return data.servers.filter((server) => server.status !== "deleted");
}

const SWITCHER_ROW =
	"flex h-9 items-center gap-2.5 rounded-md px-2 text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent";

/**
 * Jump to another of your servers and stay on the section you are on:
 * console to console, files to files.
 */
function ServerSwitcher() {
	const { server } = usePanel();
	const pathname = usePathname();
	const [open, setOpen] = useState(false);
	const servers = useQuery({
		enabled: open,
		queryFn: api.listServers,
		queryKey: queryKeys.servers,
		select: selectVisibleServers,
		staleTime: 15_000,
	});
	const onOpenChange = useCallback((next: boolean) => setOpen(next), []);
	const close = useCallback(() => setOpen(false), []);

	// Close once a link inside has navigated.
	useEffect(() => {
		if (pathname) {
			setOpen(false);
		}
	}, [pathname]);

	return (
		<Popover onOpenChange={onOpenChange} open={open}>
			<PopoverTrigger
				render={
					<Button
						aria-label="Switch server"
						className="opacity-60 hover:opacity-100 aria-expanded:opacity-100"
						size="icon-xs"
						title="Switch server"
						variant="ghost"
					/>
				}
			>
				<ChevronsUpDown />
			</PopoverTrigger>
			<PopoverContent align="start" className="w-72 gap-0 p-1">
				<SkeletonOf
					data={servers.isError ? [server] : servers.data}
					id="panel-server-switcher"
					label="Loading your servers"
					sample={SAMPLE_SWITCHER_SERVERS}
				>
					{(list, isSample) => (
						<ul
							aria-label="Your servers"
							className="flex max-h-72 flex-col overflow-y-auto"
						>
							{list.map((entry) => (
								<li key={entry.id}>
									<GuardedLink
										aria-current={entry.id === server.id ? "page" : undefined}
										className={SWITCHER_ROW}
										href={switchServerHref(pathname, server.id, entry.id)}
										onClick={close}
										prefetch={isSample ? false : undefined}
									>
										<GameIcon className="size-5" gameId={entry.gameId} />
										<span className="min-w-0 flex-1 truncate">
											{entry.name}
										</span>
										{entry.id === server.id ? (
											<Check
												aria-hidden
												className="size-4 text-muted-foreground"
											/>
										) : (
											<ServerStatusBadge
												className="text-xs"
												live={false}
												powerState={entry.powerState}
												status={entry.status}
											/>
										)}
									</GuardedLink>
								</li>
							))}
						</ul>
					)}
				</SkeletonOf>
				<div className="mt-1.5">
					<GuardedLink
						className={cn(SWITCHER_ROW, "text-muted-foreground")}
						href={routes.dashboard}
						onClick={close}
					>
						<LayoutDashboard aria-hidden className="size-4" />
						All servers
					</GuardedLink>
				</div>
			</PopoverContent>
		</Popover>
	);
}

function InlineRename() {
	const { server, can } = usePanel();
	const queryClient = useQueryClient();
	const [editing, setEditing] = useState(false);
	const [value, setValue] = useState(server.name);

	const rename = useMutation({
		mutationFn: (name: string) => api.updateServer(server.id, { name }),
		onError: (error) => toast.error(`Rename failed: ${errorMessage(error)}`),
		onSuccess: (next) => {
			queryClient.setQueryData(queryKeys.server(server.id), next);
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			setEditing(false);
			toast.success("Server renamed");
		},
	});

	const trimmed = value.trim();
	const invalid = trimmed.length < 2 || trimmed.length > 48;

	const start = useCallback(() => {
		setValue(server.name);
		setEditing(true);
	}, [server.name]);
	const cancel = useCallback(() => setEditing(false), []);
	const submit = useCallback(
		(event?: React.FormEvent) => {
			event?.preventDefault();
			if (invalid || rename.isPending) {
				return;
			}
			if (trimmed === server.name) {
				setEditing(false);
				return;
			}
			rename.mutate(trimmed);
		},
		[invalid, rename, server.name, trimmed]
	);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setValue(event.target.value),
		[]
	);
	const onKeyDown = useCallback((event: React.KeyboardEvent) => {
		if (event.key === "Escape") {
			setEditing(false);
		}
	}, []);

	if (!(editing && can("settings"))) {
		return (
			<div className="group flex min-w-0 items-center gap-1">
				<h1 className="truncate font-semibold text-xl tracking-tight">
					{server.name}
				</h1>
				{can("settings") ? (
					<Button
						aria-label="Rename server"
						className="opacity-60 group-hover:opacity-100"
						onClick={start}
						size="icon-xs"
						variant="ghost"
					>
						<Pencil />
					</Button>
				) : null}
			</div>
		);
	}

	return (
		<form className="flex min-w-0 items-center gap-1" onSubmit={submit}>
			<Input
				aria-invalid={invalid}
				aria-label="Server name"
				autoFocus
				className="w-56 max-w-full font-semibold text-base"
				maxLength={48}
				onChange={onChange}
				onKeyDown={onKeyDown}
				value={value}
			/>
			<Button
				aria-label="Save name"
				disabled={invalid || rename.isPending}
				size="icon-sm"
				type="submit"
			>
				{rename.isPending ? <Loader2 className="animate-spin" /> : <Check />}
			</Button>
			<Button
				aria-label="Cancel rename"
				onClick={cancel}
				size="icon-sm"
				type="button"
				variant="ghost"
			>
				<X />
			</Button>
		</form>
	);
}

/** Samples a trend needs before it says anything (about 10 seconds). */
const TREND_MIN_POINTS = 5;

function MiniMeter({
	label,
	value,
	percent,
	trend,
	trendMax,
}: {
	label: string;
	value: string;
	percent: number | null;
	/** The last minute of this number, oldest first, for the small trend line. */
	trend?: number[];
	trendMax?: number;
}) {
	return (
		<div className="min-w-0 space-y-2">
			<div className="flex items-center justify-between gap-2">
				<span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[13px] text-muted-foreground">
					{label}
					{/* Where the number is heading, on every tab: a spike or a leak
					    shows without opening the charts on the Overview. */}
					{trend && trend.length >= TREND_MIN_POINTS ? (
						<AreaChart
							className="w-14 shrink-0"
							height={14}
							label={`${label} over the last minute`}
							max={trendMax}
							values={trend}
						/>
					) : null}
				</span>
				<span className="truncate text-[13px] tabular-nums">{value}</span>
			</div>
			<MeterBar percent={percent ?? 0} />
		</div>
	);
}

const METER_GRID = "grid grid-cols-2 gap-x-8 gap-y-4 xl:grid-cols-4";

function LiveMeters({ className }: { className?: string }) {
	const { plan } = usePanel();
	const { stats, statsHistory } = useServerSocket();
	if (!stats) {
		return (
			<div className={cn(METER_GRID, className)}>
				<MiniMeter label="CPU" percent={null} value="—" />
				<MiniMeter label="Memory" percent={null} value="—" />
				<MiniMeter label="Disk" percent={null} value="—" />
				<MiniMeter label="Players" percent={null} value="—" />
			</div>
		);
	}
	const cpuMax = Math.max(1, plan.vcpu) * 100;
	const cpuPct = (stats.cpuPercent / cpuMax) * 100;
	const memPct =
		stats.memoryLimitBytes > 0
			? (stats.memoryBytes / stats.memoryLimitBytes) * 100
			: 0;
	// The capped plan volume only makes sense while usage fits in it; past
	// that the agent measured a larger filesystem, so show its real size.
	const cappedTotal = displayDiskTotal(stats.diskTotalBytes, plan.volumeGb);
	const diskTotal =
		stats.diskUsedBytes > cappedTotal ? stats.diskTotalBytes : cappedTotal;
	const diskPct = diskTotal > 0 ? (stats.diskUsedBytes / diskTotal) * 100 : 0;
	const { players } = stats;
	return (
		<div className={cn(METER_GRID, className)}>
			<MiniMeter
				label="CPU"
				percent={cpuPct}
				trend={statsHistory.map((point) => point.cpuPercent)}
				trendMax={cpuMax}
				value={`${formatPercent(stats.cpuPercent)} / ${plan.vcpu} vCPU`}
			/>
			<MiniMeter
				label="Memory"
				percent={memPct}
				trend={statsHistory.map((point) => point.memoryPercent)}
				trendMax={100}
				value={`${formatBytes(stats.memoryBytes)} / ${formatBytes(stats.memoryLimitBytes)}`}
			/>
			<MiniMeter
				label="Disk"
				percent={diskPct}
				value={`${formatBytes(stats.diskUsedBytes)} / ${formatBytes(diskTotal)}`}
			/>
			<MiniMeter
				label="Players"
				percent={
					players && players.max > 0
						? (players.online / players.max) * 100
						: null
				}
				value={players ? `${players.online} / ${players.max}` : "—"}
			/>
		</div>
	);
}

export function PanelHeader() {
	const { server, game, plan, location } = usePanel();
	const socket = useServerSocket();
	// Only a lost connection is worth a chip; "connecting" on first load is not,
	// and neither is the refresh fallback, which has its own note (#65).
	const reconnecting =
		socket.status !== "open" && socket.reconnectAttempt > 0 && !socket.polling;
	const powerState = socket.powerState ?? server.powerState;
	return (
		<header className="space-y-4">
			{/* One row from lg up: who the server is on the left, its address and
			    power on the right. The page starts with it; there is no
			    breadcrumb row above (the switcher next to the name goes back). */}
			<div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
				<div className="flex min-w-0 items-center gap-3">
					<GameIcon className="size-10" gameId={server.gameId} />
					<div className="min-w-0">
						<div className="flex flex-wrap items-center gap-x-1.5">
							<InlineRename />
							<ServerSwitcher />
							<ServerStatusBadge
								className="ml-1"
								powerState={powerState}
								status={server.status}
							/>
							{/* The live region stays mounted (sr-only while empty) so the
							    "Reconnecting…" text is announced when it appears. */}
							<span
								aria-live="polite"
								className={
									reconnecting
										? "inline-flex items-center gap-1.5 text-muted-foreground text-xs"
										: "sr-only"
								}
								data-connection-status=""
								role="status"
							>
								{reconnecting ? (
									<>
										<Loader2 aria-hidden className="size-3 animate-spin" />
										Reconnecting…
									</>
								) : null}
							</span>
						</div>
						{/* Below sm the meta collapses to the short names. */}
						<p className="truncate text-[13px] text-muted-foreground sm:hidden">
							{game.shortName} ·{" "}
							<LocationFlag className={INLINE_FLAG} location={location} />
							{location.city} · {shortPlanName(plan)}
						</p>
						<p className="hidden truncate text-[13px] text-muted-foreground sm:block">
							{game.name} ·{" "}
							<LocationFlag className={INLINE_FLAG} location={location} />
							{location.city} · {plan.name} ·{" "}
							{cpuLabel(plan, server.cpu)} · {formatMemory(plan.memoryMb)}
						</p>
					</div>
				</div>
				<div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
					{server.connectAddress ? (
						<AddressChip address={server.connectAddress} />
					) : null}
					<PowerControls />
				</div>
			</div>
			{/* Same strip on every tab so the tab bar never moves; from sm up so
			    phones start above the fold. */}
			{server.status === "active" ? (
				<LiveMeters className="hidden sm:grid" />
			) : null}
		</header>
	);
}
