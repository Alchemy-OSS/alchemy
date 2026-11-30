"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import { Check, ChevronDown, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

const PILL = "h-7 rounded-full px-3 text-[13px]";

function askUrl(base: string, pageUrl: string): string {
	const prompt = `Read ${pageUrl} and help me understand it.`;
	return `${base}${encodeURIComponent(prompt)}`;
}

/** "Copy Markdown" and "Open" (in an AI assistant) for a legal page. */
export function LegalActions({ markdown }: { markdown: string }) {
	const [copied, setCopied] = useState(false);
	const [pageUrl, setPageUrl] = useState("");

	useEffect(() => {
		setPageUrl(window.location.href.split("#")[0] ?? "");
	}, []);

	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = window.setTimeout(() => setCopied(false), 1500);
		return () => window.clearTimeout(timer);
	}, [copied]);

	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(markdown);
			setCopied(true);
		} catch {
			toast.error("Could not access the clipboard");
		}
	}, [markdown]);

	return (
		<div className="flex flex-wrap items-center gap-2">
			<Button className={PILL} onClick={copy} size="xs" variant="secondary">
				{copied ? <Check aria-hidden /> : <Copy aria-hidden />}
				{copied ? "Copied" : "Copy Markdown"}
			</Button>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button className={PILL} size="xs" variant="secondary">
							Open
							<ChevronDown aria-hidden data-icon="inline-end" />
						</Button>
					}
				/>
				<DropdownMenuContent align="start">
					<DropdownMenuItem
						render={
							<a
								href={askUrl("https://chatgpt.com/?q=", pageUrl)}
								rel="noopener noreferrer"
								target="_blank"
							/>
						}
					>
						Open in ChatGPT
					</DropdownMenuItem>
					<DropdownMenuItem
						render={
							<a
								href={askUrl("https://claude.ai/new?q=", pageUrl)}
								rel="noopener noreferrer"
								target="_blank"
							/>
						}
					>
						Open in Claude
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
