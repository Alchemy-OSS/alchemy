import { StepFailure } from "./step-errors";

/** A wait inside a schedule step; an aborted run ends it with "Interrupted". */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(new StepFailure("Interrupted"));
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(new StepFailure("Interrupted"));
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}
