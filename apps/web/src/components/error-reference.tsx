"use client";

import { versionLabel } from "@alchemy/shared/tracing";
import { Button } from "@alchemy/ui/components/button";
import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { BUILD_ID } from "@/lib/build-version";
import { reportText } from "@/lib/error-report";

/**
 * The error id and build of an error screen, with a Copy button that puts
 * a short report on the clipboard. Share this text with support.
 */
export function ErrorReference({
	errorId,
	requestId,
}: {
	errorId: string;
	requestId?: string;
}) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = window.setTimeout(() => setCopied(false), 1500);
		return () => window.clearTimeout(timer);
	}, [copied]);
	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(reportText({ errorId, requestId }));
			setCopied(true);
		} catch {
			setCopied(false);
		}
	}, [errorId, requestId]);
	return (
		<div className="flex flex-wrap items-center justify-center gap-2 text-muted-foreground text-xs">
			<span>
				Error id{" "}
				<code className="rounded-md bg-card px-2 py-1 font-sans">
					{errorId}
				</code>
			</span>
			<span>
				Version{" "}
				<code className="rounded-md bg-card px-2 py-1 font-sans">
					{versionLabel(BUILD_ID)}
				</code>
			</span>
			<Button onClick={copy} size="xs" type="button" variant="outline">
				{copied ? <Check /> : <Copy />}
				{copied ? "Copied" : "Copy"}
			</Button>
		</div>
	);
}
