"use client";

import { getCreatableGame } from "@alchemy/shared/game-tier";
import type { LocationId } from "@alchemy/shared/plans";
import { followSourceRegion } from "@alchemy/shared/source-regions";
import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";

import type { DeployDraft } from "./deploy-state";

/**
 * #98: keep the Steam listing region next to the chosen location (Asia for
 * Hong Kong, not the game's Europe default) until the person picks one.
 */
export function useFollowSourceRegion(
	draft: Pick<DeployDraft, "gameId" | "location">,
	setDraft: Dispatch<SetStateAction<DeployDraft>>
): void {
	const followed = useRef<{
		gameId: DeployDraft["gameId"];
		location: LocationId | null;
	} | null>(null);
	useEffect(() => {
		const previous = followed.current;
		// A new game starts from its defaults: follow from no location.
		const from =
			previous && previous.gameId === draft.gameId ? previous.location : null;
		followed.current = { gameId: draft.gameId, location: draft.location };
		const game = draft.gameId ? getCreatableGame(draft.gameId) : undefined;
		if (!game) {
			return;
		}
		setDraft((d) => {
			const variables = followSourceRegion(
				game.variables,
				d.variables,
				from,
				d.location
			);
			return variables === d.variables ? d : { ...d, variables };
		});
	}, [draft.gameId, draft.location, setDraft]);
}
