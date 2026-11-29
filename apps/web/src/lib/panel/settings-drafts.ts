/**
 * The one "Unsaved changes" bar of the Settings tab. Every card that holds
 * edits reports its state here; the bar saves or discards them together.
 */
export interface DraftState {
	/** How many fields changed, when the card can count them. */
	changes?: number;
	dirty: boolean;
	/** Section id, e.g. "variables". */
	id: string;
	/** A field holds a value that cannot be saved. */
	invalid: boolean;
	label: string;
	pending: boolean;
	/** Saving restarts the running server. */
	restarts?: boolean;
}

export interface DraftSummary {
	/** Total changed fields; a card that cannot count is one change. */
	changes: number;
	dirty: DraftState[];
	/** What the leave-page question names: "Discard unsaved changes to …?". */
	guardLabel: string;
	invalid: boolean;
	pending: boolean;
	restarts: boolean;
	saveLabel: string;
	/** "Startup variables and Extra ports", for after "Unsaved changes in". */
	where: string;
}

/** "A", "A and B", "A, B and C". */
export function joinWords(words: readonly string[]): string {
	if (words.length <= 1) {
		return words[0] ?? "";
	}
	return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

export function summarizeDrafts(drafts: readonly DraftState[]): DraftSummary {
	const dirty = drafts.filter((draft) => draft.dirty);
	const restarts = dirty.some((draft) => draft.restarts);
	const labels = dirty.map((draft) => draft.label);
	return {
		changes: dirty.reduce((sum, draft) => sum + (draft.changes ?? 1), 0),
		dirty,
		guardLabel: labels.length === 1 ? (labels[0] ?? "") : "your settings",
		invalid: dirty.some((draft) => draft.invalid),
		pending: drafts.some((draft) => draft.pending),
		restarts,
		saveLabel: restarts ? "Save and restart" : "Save",
		where:
			labels.length > 3 ? `${labels.length} sections` : joinWords(labels),
	};
}

/** What a card reports after its save went through. */
export interface SaveOutcome {
	/** The change waits for a restart that the save did not start. */
	needsRestart?: boolean;
	/** What waits, for the follow-up text: "the new ports". */
	what?: string;
}

/**
 * Text of the "Restart to apply" follow-up, or null when nothing waits.
 * Only a running server has something to restart.
 */
export function restartFollowUp(
	outcomes: readonly (SaveOutcome | undefined)[],
	powerState: string | undefined
): string | null {
	if (!(powerState === "running" || powerState === "starting")) {
		return null;
	}
	const waiting = outcomes
		.filter((outcome) => outcome?.needsRestart)
		.map((outcome) => outcome?.what ?? "your changes");
	if (waiting.length === 0) {
		return null;
	}
	return `Saved. Restart the server to apply ${joinWords([...new Set(waiting)])}.`;
}
