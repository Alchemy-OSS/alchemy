import type { ServerStatus } from "@alchemy/shared/api";
import type { PowerState } from "@alchemy/shared/protocol";
import { cn } from "@alchemy/ui/lib/utils";

import { LogoMark } from "@/components/logo";
import { plainStatusLabel } from "@/lib/dashboard-fleet";
import { getStatusView, type StatusTone } from "@/lib/server-status";

/** One plain line per status that needs explaining, shown on hover. */
const STATUS_HINTS: Partial<Record<ServerStatus, string>> = {
	hibernated: "Asleep: the machine is off and your files are kept",
	hibernating: "Saving the world and turning the machine off",
	installing: "Installing the game files",
	provisioning: "Setting up your machine",
	queued: "Waiting to start setting up your machine",
	unreachable: "We can't reach your machine right now",
	waking: "Turning the machine back on",
};

export const TONE_CLASSES: Record<StatusTone, { badge: string; dot: string }> =
	{
		danger: {
			badge: "text-destructive",
			dot: "bg-destructive",
		},
		// Asleep / going to sleep: neutral, like stopped (color only for meaning).
		info: {
			badge: "text-muted-foreground",
			dot: "bg-neutral-400",
		},
		muted: {
			badge: "text-muted-foreground",
			dot: "bg-neutral-500",
		},
		success: {
			badge: "text-foreground",
			dot: "bg-success",
		},
		warning: {
			badge: "text-foreground",
			dot: "bg-warning",
		},
	};

export function ServerStatusBadge({
	status,
	powerState,
	className,
	live = true,
}: {
	status: ServerStatus;
	powerState: PowerState | null;
	className?: string;
	/**
	 * Announce changes politely (v3 U4). Turn off where many badges render
	 * at once (dashboard lists) so screen readers are not flooded.
	 */
	live?: boolean;
}) {
	const view = getStatusView(status, powerState);
	const tone = TONE_CLASSES[view.tone];
	const label = plainStatusLabel(view.label);
	return (
		<span
			aria-live={live ? "polite" : undefined}
			className={cn(
				"inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px]",
				tone.badge,
				className
			)}
			data-status={status}
			role={live ? "status" : undefined}
			title={
				status === "active"
					? `Machine on, game ${label.toLowerCase()}`
					: STATUS_HINTS[status]
			}
		>
			{status === "hibernated" ? (
				// Asleep: the logo with its eyes closed instead of a dot. It sits in
				// the dot's box and hangs out to the left, so the label and the row
				// baseline stay where the other rows have them.
				<span aria-hidden className="relative flex size-1.5">
					<LogoMark
						asleep
						className="absolute top-1/2 right-0 size-3.5 -translate-y-1/2 motion-safe:animate-breathe"
					/>
				</span>
			) : (
				<span aria-hidden className="relative flex size-1.5">
					<span
						className={cn(
							"relative inline-flex size-1.5 rounded-full",
							tone.dot,
							view.pulse && "animate-status"
						)}
					/>
				</span>
			)}
			{label}
		</span>
	);
}
