"use client";

import { useCallback, useState } from "react";

import { errorMessage } from "@/lib/errors";

/**
 * Pending and error state of one async handler passed in by the page (the
 * security shells take their actions as props). `run` resolves true when
 * the action succeeded; a thrown error becomes `error`.
 */
export function useAsyncAction() {
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const run = useCallback(async (action: () => Promise<void>) => {
		setPending(true);
		setError(null);
		try {
			await action();
			return true;
		} catch (caught) {
			setError(errorMessage(caught));
			return false;
		} finally {
			setPending(false);
		}
	}, []);
	const reset = useCallback(() => setError(null), []);
	return { error, pending, reset, run, setError };
}
