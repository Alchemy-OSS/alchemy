"use client";

import { CUSTOM_STEAM_GAME_ID } from "@alchemy/shared/games-custom";
import { useCallback, useMemo, useState } from "react";

import { ChoiceCard } from "@/components/choice-card";
import { GameIcon } from "@/components/game-icon";
import { GameSearchField, NoGameMatch } from "@/components/game-search-field";
import { firstBootText } from "@/lib/copy";
import { formatMemory } from "@/lib/format";
import { PICKER_GAMES } from "@/lib/game-catalog";
import { filterGames } from "@/lib/game-search";

import { StepHeading } from "./deploy-steps";

/**
 * Step 1 of the deploy wizard: a search box over every game. Typing narrows
 * the cards; Enter picks the first match. The chosen game stays chosen while
 * a search hides its card. "Bring your own game" is always shown below the
 * list: it is in no catalog, so search never finds it.
 */
export function StepGame({
	selected,
	onSelect,
}: {
	selected: string | null;
	onSelect: (id: string) => void;
}) {
	const [query, setQuery] = useState("");
	const shown = useMemo(() => filterGames(PICKER_GAMES, query), [query]);
	const chosen = PICKER_GAMES.find((game) => game.id === selected);
	const ownGame = selected === CUSTOM_STEAM_GAME_ID;
	const hidden = chosen && !shown.includes(chosen);
	const onEnter = useCallback(() => {
		const [first] = shown;
		if (first) {
			onSelect(first.id);
		}
	}, [onSelect, shown]);
	const onClear = useCallback(() => setQuery(""), []);

	return (
		<fieldset>
			<legend className="contents">
				<StepHeading
					description="Every setting can be changed later."
					title="Choose a game"
				/>
			</legend>
			<GameSearchField
				className="mb-3 sm:max-w-xs"
				count={shown.length}
				onChange={setQuery}
				onEnter={onEnter}
				value={query}
			/>
			{hidden ? (
				<p className="mb-3 text-[13px] text-muted-foreground">
					Chosen: <span className="text-foreground">{chosen.name}</span>
				</p>
			) : null}
			{shown.length ? (
				<div className="grid gap-2 sm:grid-cols-2">
					{shown.map((game) => (
						<ChoiceCard
							checked={selected === game.id}
							key={game.id}
							name="game"
							onSelect={onSelect}
							value={game.id}
						>
							<p className="flex items-center gap-2 font-medium text-sm">
								<GameIcon
									className="size-6 shrink-0 text-muted-foreground"
									gameId={game.id}
								/>
								{game.name}
							</p>
							<p className="mt-1 text-[13px] text-muted-foreground tabular-nums">
								Needs {formatMemory(game.minMemoryMb)} memory · online in{" "}
								{firstBootText(game)}
							</p>
						</ChoiceCard>
					))}
				</div>
			) : (
				<NoGameMatch onClear={onClear} />
			)}
			<p className="mt-6 mb-2 text-[13px] text-muted-foreground">Not listed?</p>
			<div className="grid gap-2 sm:grid-cols-2">
				<ChoiceCard
					checked={ownGame}
					name="game"
					onSelect={onSelect}
					value={CUSTOM_STEAM_GAME_ID}
				>
					<p className="flex items-center gap-2 font-medium text-sm">
						<GameIcon
							className="size-6 shrink-0 text-muted-foreground"
							gameId={CUSTOM_STEAM_GAME_ID}
						/>
						Bring your own game
					</p>
					<p className="mt-1 text-[13px] text-muted-foreground">
						Any Linux server on Steam, with your start command or a Pterodactyl
						egg
					</p>
				</ChoiceCard>
			</div>
		</fieldset>
	);
}
