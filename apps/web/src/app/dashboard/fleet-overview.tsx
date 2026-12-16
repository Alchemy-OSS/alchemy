import type { GameServerDto } from "@alchemy/shared/api";
import { formatCents } from "@alchemy/shared/plans";
import type { Stats } from "@alchemy/shared/protocol";
import { cn } from "@alchemy/ui/lib/utils";

import { dashboardSummary, type StatusFilter } from "@/lib/dashboard";

/** Players online across the fleet; null while no server reports a count. */
function onlinePlayers(stats: ReadonlyMap<string, Stats>): number | null {
	let players = 0;
	let counted = false;
	for (const entry of stats.values()) {
		if (entry.players) {
			players += entry.players.online;
			counted = true;
		}
	}
	return counted ? players : null;
}

/**
 * Colour of each tile: its dot, in the colours the status badges use, and a
 * soft wash of the same colour once the number is more than zero.
 */
const TILE_COLORS = {
	asleep: {
		dot: "bg-[oklch(0.65_0.15_265)]",
		wash: "bg-[oklch(0.65_0.15_265)]/12 dark:bg-[oklch(0.65_0.15_265)]/18",
	},
	month: {
		dot: "bg-[oklch(0.8_0.14_75)]",
		wash: "bg-[oklch(0.8_0.14_75)]/18 dark:bg-[oklch(0.8_0.14_75)]/14",
	},
	players: {
		dot: "bg-[oklch(0.72_0.17_330)]",
		wash: "bg-[oklch(0.72_0.17_330)]/14 dark:bg-[oklch(0.72_0.17_330)]/16",
	},
	running: {
		dot: "bg-success",
		wash: "bg-success/12 dark:bg-success/16",
	},
} as const;

function Tile({
	color,
	label,
	lit,
	value,
}: {
	color: keyof typeof TILE_COLORS;
	label: string;
	/** The number is more than zero, so the tile takes its colour. */
	lit: boolean;
	value: string;
}) {
	const { dot, wash } = TILE_COLORS[color];
	return (
		<div
			className={cn(
				"rounded-xl px-4 py-3.5 transition-colors",
				lit ? wash : "bg-card"
			)}
		>
			<p className="flex items-center gap-2 text-[13px] text-muted-foreground">
				<span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
				{label}
			</p>
			<p className="mt-1.5 font-[450] text-2xl tabular-nums tracking-[-0.03em]">
				{value}
			</p>
		</div>
	);
}

/** The fleet in four numbers, in soft tiles with no borders. */
function FleetTiles({
	counts,
	monthlyCents,
	players,
}: {
	counts: Record<StatusFilter, number>;
	/** Null when billing is off. */
	monthlyCents: number | null;
	players: number | null;
}) {
	return (
		<div className="mt-8 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
			<Tile
				color="running"
				label="Running"
				lit={counts.running > 0}
				value={`${counts.running} of ${counts.all}`}
			/>
			<Tile
				color="asleep"
				label="Asleep"
				lit={counts.sleeping > 0}
				value={String(counts.sleeping)}
			/>
			<Tile
				color="players"
				label="Players online"
				lit={Boolean(players)}
				value={players === null ? "–" : String(players)}
			/>
			{monthlyCents === null ? (
				<Tile
					color="month"
					label="In progress"
					lit={counts.busy > 0}
					value={String(counts.busy)}
				/>
			) : (
				<Tile
					color="month"
					label="This month, about"
					lit={monthlyCents > 0}
					value={formatCents(monthlyCents)}
				/>
			)}
		</div>
	);
}

/** The tiles above the server list, and a notice when a server needs help. */
export function FleetOverview({
	billingEnabled,
	counts,
	onShowAttention,
	servers,
	stats,
}: {
	billingEnabled: boolean;
	counts: Record<StatusFilter, number>;
	onShowAttention: () => void;
	servers: GameServerDto[];
	stats: ReadonlyMap<string, Stats>;
}) {
	return (
		<>
			<FleetTiles
				counts={counts}
				monthlyCents={
					dashboardSummary(servers, billingEnabled).estimatedMonthlyCents
				}
				players={onlinePlayers(stats)}
			/>
			{counts.attention > 0 ? (
				<AttentionNote attention={counts.attention} onShow={onShowAttention} />
			) : null}
		</>
	);
}

/** The line under the greeting: how the fleet is doing, in one sentence. */
export function FleetHealthLine({ attention }: { attention: number }) {
	if (attention > 0) {
		return "Here is how your servers are doing.";
	}
	return (
		<span className="inline-flex items-center gap-2">
			<span aria-hidden className="size-1.5 rounded-full bg-success" />
			All servers look healthy.
		</span>
	);
}

/** How many servers need attention, with a way to see only those. */
function AttentionNote({
	attention,
	onShow,
}: {
	attention: number;
	onShow: () => void;
}) {
	return (
		<p className="mt-3 flex items-center gap-2 rounded-xl bg-destructive/10 px-4 py-2.5 text-[13px] text-destructive">
			<span aria-hidden className="size-1.5 rounded-full bg-destructive" />
			{attention} server{attention === 1 ? " needs" : "s need"} attention.
			<button
				className="font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
				onClick={onShow}
				type="button"
			>
				Show {attention === 1 ? "it" : "them"}
			</button>
		</p>
	);
}
