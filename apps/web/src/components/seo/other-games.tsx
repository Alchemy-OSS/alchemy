import type { GameDefinition } from "@alchemy/shared/games";
import { formatCents } from "@alchemy/shared/plans";
import { cn } from "@alchemy/ui/lib/utils";
import Link from "next/link";

import { GameIcon } from "@/components/game-icon";
import { SHELL } from "@/components/marketing/section";
import { routes } from "@/lib/routes";
import { otherGames } from "@/lib/seo/links";
import { lowestMonthlyCents, plansForGame } from "@/lib/seo/pages";

/**
 * "Other games" strip at the bottom of a game page: one link per other game
 * in the catalog, with its starting price from the plan table.
 */
export function OtherGames({ game }: { game: GameDefinition }) {
	const games = otherGames(game);
	if (!games.length) {
		return null;
	}
	return (
		<section
			aria-labelledby="other-games"
			className={cn(SHELL, "border-t py-12 sm:py-16")}
		>
			<h2 className="font-semibold text-xl tracking-[-0.02em]" id="other-games">
				Other games
			</h2>
			<ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				{games.map((other) => {
					const from = lowestMonthlyCents(plansForGame(other));
					return (
						<li key={other.id}>
							<Link
								className="flex items-center gap-3 rounded-xl border p-4 transition-colors hover:bg-subtle"
								href={routes.game(other.id)}
							>
								<GameIcon className="size-8 shrink-0" gameId={other.id} />
								<span className="min-w-0">
									<span className="block font-medium text-sm">
										{other.name} server hosting
									</span>
									{from === null ? null : (
										<span className="block text-[13px] text-muted-foreground tabular-nums">
											From {formatCents(from)}/mo
										</span>
									)}
								</span>
							</Link>
						</li>
					);
				})}
			</ul>
		</section>
	);
}
