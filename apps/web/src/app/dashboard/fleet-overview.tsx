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

/** Colour of each tile's dot: the same colours the status badges use. */
const TILE_DOT = {
	asleep: "bg-[oklch(0.65_0.15_265)]",
	month: "bg-[oklch(0.8_0.14_75)]",
	players: "bg-[oklch(0.72_0.17_330)]",
	running: "bg-success",
} as const;

function Tile({
	dot,
	label,
	value,
}: {
	dot: keyof typeof TILE_DOT;
	label: string;
	value: string;
}) {
	return (
		<div className="rounded-xl bg-card px-4 py-3.5">
			<p className="flex items-center gap-2 text-[13px] text-muted-foreground">
				<span
					aria-hidden
					className={cn("size-1.5 rounded-full", TILE_DOT[dot])}
				/>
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
				dot="running"
				label="Running"
				value={`${counts.running} of ${counts.all}`}
			/>
			<Tile dot="asleep" label="Asleep" value={String(counts.sleeping)} />
			<Tile
				dot="players"
				label="Players online"
				value={players === null ? "–" : String(players)}
			/>
			{monthlyCents === null ? (
				<Tile dot="month" label="In progress" value={String(counts.busy)} />
			) : (
				<Tile
					dot="month"
					label="This month, about"
					value={formatCents(monthlyCents)}
				/>
			)}
		</div>
	);
}

/** The tiles and the health line above the server list. */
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
			<HealthNote attention={counts.attention} onShow={onShowAttention} />
		</>
	);
}

/** One line on the fleet's health, like Kinde's "all look good" notice. */
function HealthNote({
	attention,
	onShow,
}: {
	attention: number;
	onShow: () => void;
}) {
	if (attention === 0) {
		return (
			<p className="mt-3 flex items-center gap-2 rounded-xl bg-success/10 px-4 py-2.5 text-[13px] text-[oklch(0.45_0.13_150)] dark:text-success">
				<span aria-hidden className="size-1.5 rounded-full bg-success" />
				All servers look healthy.
			</p>
		);
	}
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
