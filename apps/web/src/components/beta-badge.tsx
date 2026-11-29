import type { GameDefinition } from "@alchemy/shared/games";
import { Badge } from "@alchemy/ui/components/badge";
import { cn } from "@alchemy/ui/lib/utils";

import { BETA_BADGE_LABEL, showsBetaBadge } from "@/lib/game-catalog";

/**
 * Small neutral "Beta" badge next to the name of a game that is new on
 * Alchemy. Renders nothing for the other games.
 */
export function BetaBadge({
	game,
	className,
}: {
	game: Pick<GameDefinition, "beta">;
	className?: string;
}) {
	if (!showsBetaBadge(game)) {
		return null;
	}
	return (
		<Badge className={cn("font-normal", className)} variant="outline">
			{BETA_BADGE_LABEL}
		</Badge>
	);
}
