import type { GameServerDto } from "@alchemy/shared/api";
import { serverAccess } from "@alchemy/shared/permissions";
import { Badge } from "@alchemy/ui/components/badge";
import { cn } from "@alchemy/ui/lib/utils";

import {
	complimentaryBadgeText,
	complimentaryPlace,
} from "@/lib/admin-servers";
import { formatFreeHours } from "@/lib/trial";

/**
 * Badges under the game name, on their own wrapping row so they never
 * truncate the game name (v5 fix for the trial card).
 */
export function CardBadges({ server }: { server: GameServerDto }) {
	const shared = serverAccess(server).role === "member";
	if (!(shared || server.trial || server.complimentary)) {
		return null;
	}
	return (
		<div className="mt-1 flex flex-wrap gap-1">
			<SharedBadge server={server} />
			<TrialBadge server={server} />
			<ComplimentaryBadge className="max-w-full" server={server} />
		</div>
	);
}

/** An operator's complimentary server: where it runs, never billed. */
export function ComplimentaryBadge({
	className,
	server,
}: {
	className?: string;
	server: GameServerDto;
}) {
	if (!server.complimentary) {
		return null;
	}
	return (
		<Badge
			className={cn("shrink-0", className)}
			title={`Complimentary, never billed: ${complimentaryPlace(server.complimentary)}, ${server.complimentary.size}`}
			variant="outline"
		>
			<span className="truncate">
				{complimentaryBadgeText(server.complimentary)}
			</span>
		</Badge>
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
export function SharedBadge({ server }: { server: GameServerDto }) {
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
