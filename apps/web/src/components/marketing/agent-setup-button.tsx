"use client";

import { buttonVariants } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { Bot, Check, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

/** How long the button says "Copied" before it goes back. */
const COPIED_MS = 4000;

/**
 * Copies a one-line prompt for an AI agent. It is a link to the agent guide
 * underneath, so a middle click or a blocked clipboard still opens the guide.
 */
export function AgentSetupButton({
	className,
	guideUrl,
	prompt,
}: {
	className?: string;
	guideUrl: string;
	prompt: string;
}) {
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
		return () => window.clearTimeout(timer);
	}, [copied]);

	const copy = useCallback(
		async (event: React.MouseEvent<HTMLAnchorElement>) => {
			// Let modified clicks open the guide in a new tab as usual.
			if (
				event.metaKey ||
				event.ctrlKey ||
				event.shiftKey ||
				event.button !== 0
			) {
				return;
			}
			event.preventDefault();
			try {
				await navigator.clipboard.writeText(prompt);
				setCopied(true);
			} catch {
				window.open(guideUrl, "_blank", "noopener");
			}
		},
		[guideUrl, prompt]
	);

	return (
		<>
			<a
				className={cn(
					buttonVariants({ variant: "secondary" }),
					"h-9 gap-2 rounded-full pr-3 pl-3.5 text-[14px]",
					className
				)}
				href={guideUrl}
				onClick={copy}
				rel="noopener"
				target="_blank"
				title={prompt}
			>
				<Bot aria-hidden />
				{copied ? "Copied, paste it into your agent" : "Set up with your agent"}
				{copied ? (
					<Check aria-hidden className="text-muted-foreground" />
				) : (
					<Copy aria-hidden className="text-muted-foreground" />
				)}
			</a>
			<span aria-live="polite" className="sr-only">
				{copied
					? "Copied. Paste it into Claude, ChatGPT, Cursor or any AI agent."
					: ""}
			</span>
		</>
	);
}
