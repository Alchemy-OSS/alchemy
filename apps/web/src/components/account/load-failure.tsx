import { Button } from "@alchemy/ui/components/button";
import { Loader2 } from "lucide-react";

import { errorMessage } from "@/lib/errors";

/** A read that failed, with the button that does it again. */
export function LoadFailure({
	busy,
	error,
	onRetry,
	title,
}: {
	busy: boolean;
	error: unknown;
	onRetry: () => void;
	/** What could not be loaded, such as "Couldn't load the audit log". */
	title: string;
}) {
	return (
		<div className="grid justify-items-start gap-3 text-sm">
			<p className="text-destructive" role="alert">
				{title}: {errorMessage(error)}
			</p>
			<Button disabled={busy} onClick={onRetry} size="sm" variant="outline">
				{busy ? <Loader2 className="animate-spin" /> : null}
				Try again
			</Button>
		</div>
	);
}
