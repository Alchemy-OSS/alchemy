import { versionLabel } from "@alchemy/shared/tracing";
import { toast } from "sonner";

import { BUILD_ID } from "./build-version";
import { apiErrorId, recentApiFailure, reportText } from "./error-report";

let installed = false;

/**
 * Makes every `toast.error` that shows a failed API call carry the error id
 * and build with a Copy action. The failure is matched by its message (alone
 * or after a prefix like `Could not save: `), so the ~150 call sites stay as
 * they are. Toasts that are not API failures
 * (validation, clipboard) are left alone.
 */
export function installToastTrace(): void {
	if (installed) {
		return;
	}
	installed = true;
	const original = toast.error.bind(toast);
	toast.error = ((message: unknown, data?: Parameters<typeof original>[1]) => {
		const failure =
			typeof message === "string" ? recentApiFailure(message) : null;
		// 401: the page signs the person in again, nothing to report.
		if (!failure || failure.status === 401) {
			return original(message as string, data);
		}
		const errorId = apiErrorId(failure.requestId);
		return original(message as string, {
			action: {
				label: "Copy",
				onClick: () => {
					navigator.clipboard
						.writeText(reportText({ errorId, requestId: failure.requestId }))
						.catch(() => undefined);
				},
			},
			description: `Error id ${errorId} · Version ${versionLabel(BUILD_ID)}`,
			...data,
		});
	}) as typeof toast.error;
}
