/**
 * Long tasks a request of this page waits for (#150). The page that started
 * the work shows its end itself; the panel only tells about the others.
 */

const followed = new Set<string>();
const listeners = new Set<() => void>();

export function noteFollowedTask(id: string): void {
	followed.add(id);
	for (const listener of listeners) {
		listener();
	}
}

export function isFollowedTask(id: string): boolean {
	return followed.has(id);
}

/** Calls `listener` when a request turns into a task; returns the way out. */
export function onFollowedTask(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
