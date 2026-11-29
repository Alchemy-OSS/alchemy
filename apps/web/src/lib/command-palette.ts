import type { ReactNode } from "react";

/**
 * State of the command palette (Ctrl or Cmd + K): whether it is open, plus
 * the commands that the current page adds to the built-in ones. The server
 * panel registers its sections and power actions here while it is mounted.
 */
export interface PaletteCommand {
	disabled?: boolean;
	/** Shown after the label in muted text, e.g. the server's status. */
	hint?: string;
	/** A rendered icon, e.g. `<Play />`. */
	icon?: ReactNode;
	id: string;
	/** Extra words the search matches besides the label. */
	keywords?: string;
	label: string;
	run: () => void;
	/** Keys of the shortcut, shown as key caps, e.g. ["G", "C"]. */
	shortcut?: readonly string[];
}

export interface PaletteGroup {
	commands: PaletteCommand[];
	/**
	 * Commands made from what the user typed, e.g. "> say hi" becomes
	 * "Send to console: say hi". They skip the search filter.
	 */
	fromQuery?: (query: string) => PaletteCommand[];
	heading: string;
	id: string;
	/** Lower comes first; the built-in groups start at 100. */
	order: number;
	/** Added to the search box placeholder, e.g. "type > to run a command". */
	queryHint?: string;
}

export interface PaletteState {
	groups: readonly PaletteGroup[];
	/**
	 * Client navigation of the current page. The server panel sets its own, so
	 * that leaving an editor with unsaved changes still asks first.
	 */
	navigate: ((href: string) => void) | null;
	open: boolean;
}

type Listener = () => void;

export class PaletteStore {
	#state: PaletteState = { groups: [], navigate: null, open: false };
	readonly #listeners = new Set<Listener>();

	readonly subscribe = (listener: Listener): (() => void) => {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	};

	readonly getState = (): PaletteState => this.#state;

	#set(next: Partial<PaletteState>) {
		this.#state = { ...this.#state, ...next };
		for (const listener of this.#listeners) {
			listener();
		}
	}

	setOpen(open: boolean) {
		if (open !== this.#state.open) {
			this.#set({ open });
		}
	}

	toggle() {
		this.#set({ open: !this.#state.open });
	}

	/** Add or replace a group. Returns the function that removes it again. */
	register(group: PaletteGroup): () => void {
		const groups = [
			...this.#state.groups.filter((other) => other.id !== group.id),
			group,
		].sort((a, b) => a.order - b.order);
		this.#set({ groups });
		return () => {
			// Only remove what this call added: a newer registration stays.
			if (this.#state.groups.includes(group)) {
				this.#set({
					groups: this.#state.groups.filter((other) => other !== group),
				});
			}
		};
	}

	/** Set the page's navigation. Returns the function that resets it. */
	setNavigate(navigate: (href: string) => void): () => void {
		this.#set({ navigate });
		return () => {
			if (this.#state.navigate === navigate) {
				this.#set({ navigate: null });
			}
		};
	}
}

export const paletteStore = new PaletteStore();

/** Whether a key press is the palette shortcut: Ctrl + K, or Cmd + K on a Mac. */
export function isPaletteShortcut(event: {
	altKey: boolean;
	ctrlKey: boolean;
	key: string;
	metaKey: boolean;
	shiftKey: boolean;
}): boolean {
	return (
		event.key.toLowerCase() === "k" &&
		(event.ctrlKey || event.metaKey) &&
		!(event.altKey || event.shiftKey)
	);
}

const SERVER_PATH = /^\/servers\/([^/]+)/;

/** The id in a `/servers/<id>` URL, or null outside the server panel. */
export function serverIdFromPath(pathname: string): string | null {
	const match = SERVER_PATH.exec(pathname);
	return match?.[1] ?? null;
}
