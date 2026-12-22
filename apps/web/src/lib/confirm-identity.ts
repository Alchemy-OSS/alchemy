import {
	type ConfirmRequiredDetails,
	ConfirmRequiredDetailsSchema,
	STAFF_ERROR_CODES,
} from "@alchemy/shared/staff-sign-in";

/**
 * "Confirm it's you" for admins (#119): a refused request asks here, the one
 * dialog of the app answers, and the request is sent again. A plain store,
 * so the API client can use it without React.
 */

/** The question on screen. */
export interface ConfirmPrompt {
	details: ConfirmRequiredDetails;
	/** Set the outcome and close: true repeats the request. */
	settle: (confirmed: boolean) => void;
}

const listeners = new Set<() => void>();
let current: ConfirmPrompt | null = null;
let answer: Promise<boolean> = Promise.resolve(false);

function publish(prompt: ConfirmPrompt | null): void {
	current = prompt;
	for (const listener of listeners) {
		listener();
	}
}

export function currentConfirmPrompt(): ConfirmPrompt | null {
	return current;
}

export function subscribeConfirmPrompt(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) {
			// Nobody is left to answer it.
			current?.settle(false);
		}
	};
}

/**
 * Ask the person to confirm. Requests refused at the same moment for the
 * same reason share one question; another reason waits its turn. False when
 * they closed the dialog, or no page is there to show it.
 */
export async function askToConfirm(
	details: ConfirmRequiredDetails
): Promise<boolean> {
	while (current) {
		if (current.details.action === details.action) {
			return await answer;
		}
		// biome-ignore lint/performance/noAwaitInLoops: one question at a time
		await answer;
	}
	if (listeners.size === 0) {
		return false;
	}
	answer = new Promise((resolve) => {
		const prompt: ConfirmPrompt = {
			details,
			settle: (confirmed) => {
				if (current === prompt) {
					publish(null);
				}
				resolve(confirmed);
			},
		};
		publish(prompt);
	});
	return await answer;
}

/** What to confirm when `error` is that refusal, else null. */
export function confirmDetailsOf(
	error: { code?: unknown; details?: unknown } | null | undefined
): ConfirmRequiredDetails | null {
	if (error?.code !== STAFF_ERROR_CODES.confirmRequired) {
		return null;
	}
	const parsed = ConfirmRequiredDetailsSchema.safeParse(error.details);
	return parsed.success ? parsed.data : null;
}

/** Whether a refused call may be sent again, asking the person if needed. */
export async function confirmedAfter(
	error: Parameters<typeof confirmDetailsOf>[0]
): Promise<boolean> {
	const details = confirmDetailsOf(error);
	return details !== null && (await askToConfirm(details));
}

/** A Better Auth client call (`{ data, error }`), repeated once confirmed. */
export async function withConfirm<
	T extends { error?: Parameters<typeof confirmDetailsOf>[0] },
>(call: () => Promise<T>): Promise<T> {
	const result = await call();
	return (await confirmedAfter(result.error)) ? await call() : result;
}
