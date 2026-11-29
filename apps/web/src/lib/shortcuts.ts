/**
 * Keyboard shortcuts that the open page offers, for the "?" overview.
 * A component registers its group while it is mounted, so the overview
 * lists exactly what works on the screen you are on.
 */
export interface ShortcutItem {
	/**
	 * Keys in the order they are pressed, e.g. ["G", "C"] or ["Ctrl", "S"].
	 * "Ctrl" is shown as the command sign on a Mac.
	 */
	keys: readonly string[];
	label: string;
}

export interface ShortcutGroup {
	heading: string;
	id: string;
	items: readonly ShortcutItem[];
	/** Lower comes first. Global groups use 0 to 99, page groups 100 and up. */
	order: number;
}

export interface ShortcutState {
	groups: readonly ShortcutGroup[];
	/** Whether the "?" overview is showing. */
	open: boolean;
}

type Listener = () => void;

export class ShortcutStore {
	#state: ShortcutState = { groups: [], open: false };
	readonly #listeners = new Set<Listener>();

	readonly subscribe = (listener: Listener): (() => void) => {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	};

	readonly getState = (): ShortcutState => this.#state;

	readonly getGroups = (): readonly ShortcutGroup[] => this.#state.groups;

	#set(next: Partial<ShortcutState>) {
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
	register(group: ShortcutGroup): () => void {
		this.#set({
			groups: [
				...this.#state.groups.filter((other) => other.id !== group.id),
				group,
			].sort((a, b) => a.order - b.order),
		});
		return () => {
			// Only remove what this call added: a newer registration stays.
			if (this.#state.groups.includes(group)) {
				this.#set({
					groups: this.#state.groups.filter((other) => other !== group),
				});
			}
		};
	}
}

export const shortcutStore = new ShortcutStore();

/** Whether a key press asks for the shortcut overview: "?" on its own. */
export function isShortcutOverviewKey(event: {
	altKey: boolean;
	ctrlKey: boolean;
	key: string;
	metaKey: boolean;
}): boolean {
	return event.key === "?" && !(event.ctrlKey || event.metaKey || event.altKey);
}
