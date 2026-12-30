/**
 * The longest a request waits for a job that may take many minutes. The proxy
 * in front of the API gives up after about 100 seconds, while the job itself
 * goes on: the caller would see an error for something that still runs.
 */
export const ANSWER_WITHIN_MS = 15_000;

/**
 * The result of `job` when it ends within `answerMs`, else `undefined` while
 * the job goes on. A failure in that time is thrown. A later one is the
 * caller's to handle, with `job.catch(...)`.
 */
export async function answerWithin<T>(
	job: Promise<T>,
	answerMs = ANSWER_WITHIN_MS
): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<undefined>((resolve) => {
		timer = setTimeout(() => resolve(undefined), answerMs);
	});
	try {
		return await Promise.race([job, limit]);
	} finally {
		clearTimeout(timer);
	}
}
