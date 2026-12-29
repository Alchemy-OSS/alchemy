import type { GameServerDto } from "@alchemy/shared/api";
import { useCallback, useEffect, useRef, useState } from "react";

import type { BulkOutcome } from "@/lib/dashboard-bulk";
import {
	moveCursor,
	pruneSelected,
	selectionState,
	selectRange,
	toggleSelected,
} from "@/lib/dashboard-fleet";

/** Which servers are ticked, and the row the keyboard points at. */
export function useFleetSelection(rowIds: readonly string[]) {
	const [selected, setSelected] = useState<ReadonlySet<string>>(
		() => new Set<string>()
	);
	const [cursor, setCursor] = useState<string | null>(null);
	const anchor = useRef<string | null>(null);

	// Only rows on screen stay selected: an action never reaches a server
	// that a filter or a folded group hides.
	useEffect(() => {
		setSelected((prev) => pruneSelected(prev, new Set(rowIds)));
	}, [rowIds]);

	const select = useCallback(
		(id: string, range: boolean) => {
			const from = anchor.current;
			anchor.current = id;
			setSelected((prev) =>
				range ? selectRange(prev, rowIds, from, id) : toggleSelected(prev, id)
			);
		},
		[rowIds]
	);
	const selectAll = useCallback(() => {
		setSelected((prev) =>
			selectionState(prev, rowIds) === "all" ? new Set() : new Set(rowIds)
		);
	}, [rowIds]);
	const clear = useCallback(() => setSelected(new Set()), []);
	/** Move the cursor; with `extend` the rows it leaves and reaches get ticked. */
	const move = useCallback(
		(delta: 1 | -1, extend: boolean) => {
			const next = moveCursor(rowIds, cursor, delta);
			if (next === null) {
				return;
			}
			if (extend) {
				setSelected((prev) => {
					const grown = new Set(prev);
					if (cursor !== null && rowIds.includes(cursor)) {
						grown.add(cursor);
					}
					grown.add(next);
					return grown;
				});
			}
			anchor.current = next;
			setCursor(next);
		},
		[cursor, rowIds]
	);
	/** After an action: keep only the servers it failed on, ready to retry. */
	const keepFailed = useCallback((outcome: BulkOutcome<GameServerDto>) => {
		const failed = new Set(outcome.failed.map((entry) => entry.server.id));
		setSelected((prev) =>
			prev.size === 0 ? prev : new Set([...prev].filter((id) => failed.has(id)))
		);
	}, []);
	return {
		clear,
		cursor: cursor !== null && rowIds.includes(cursor) ? cursor : null,
		keepFailed,
		move,
		select,
		selectAll,
		selected,
		setCursor,
	};
}
