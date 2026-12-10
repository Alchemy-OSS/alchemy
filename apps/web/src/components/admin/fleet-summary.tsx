import type { FleetResponse } from "@alchemy/shared/fleet";
import { cn } from "@alchemy/ui/lib/utils";
import { formatRelativeTime } from "@/lib/format";

function Stat({
	label,
	value,
	tone = "default",
}: {
	label: string;
	value: string | number;
	tone?: "default" | "warning";
}) {
	return (
		<div className="min-w-0">
			<span className="block text-[13px] text-muted-foreground">{label}</span>
			<span
				className={cn(
					"mt-0.5 block font-semibold text-lg tabular-nums tracking-tight",
					tone === "warning" && "text-warning"
				)}
			>
				{value}
			</span>
		</div>
	);
}

/** The fleet's headline numbers above the rollouts and agents. */
export function SummaryStrip({ fleet }: { fleet: FleetResponse }) {
	const { summary, provisioner } = fleet;
	const backoff =
		provisioner.hetznerBackoffUntil &&
		Date.parse(provisioner.hetznerBackoffUntil) > Date.now()
			? formatRelativeTime(provisioner.hetznerBackoffUntil)
			: null;
	return (
		<div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
			<Stat label="Servers" value={summary.total} />
			<Stat label="Connected" value={summary.connected} />
			<Stat
				label="Outdated"
				tone={summary.outdated > 0 ? "warning" : "default"}
				value={summary.outdated}
			/>
			<Stat
				label="Egress missing"
				tone={summary.egressMissing > 0 ? "warning" : "default"}
				value={summary.egressMissing}
			/>
			<Stat
				label="Jobs running"
				value={`${provisioner.running} / ${provisioner.concurrency}`}
			/>
			<Stat
				label="Provider backoff"
				tone={backoff ? "warning" : "default"}
				value={backoff ? `until ${backoff}` : "none"}
			/>
		</div>
	);
}
