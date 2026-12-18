/**
 * A synchronous latch against sending the same write twice: a second `run`
 * with a key that is still in flight is dropped before React re-renders
 * (fast double click, a second menu entry, two components).
 */
export interface InFlightLatch {
	has: (key: string) => boolean;
	/**
	 * Sends with `send` unless `key` is in flight. Returns the request, or
	 * `undefined` when it was dropped. The key is released once it settles.
	 */
	run: <T>(key: string, send: () => Promise<T>) => Promise<T> | undefined;
}

export function createInFlightLatch(): InFlightLatch {
	const keys = new Set<string>();
	return {
		has: (key) => keys.has(key),
		run: <T>(key: string, send: () => Promise<T>) => {
			if (keys.has(key)) {
				return;
			}
			keys.add(key);
			// The body runs synchronously up to `await`, so `send` starts now.
			return (async () => {
				try {
					return await send();
				} finally {
					keys.delete(key);
				}
			})();
		},
	};
}
