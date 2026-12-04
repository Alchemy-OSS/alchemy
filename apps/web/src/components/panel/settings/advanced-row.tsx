"use client";

import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@alchemy/ui/components/collapsible";
import { ChevronRight } from "lucide-react";
import { CopyButton } from "@/components/copy-button";

import { usePanel } from "../panel-context";

/** Identifiers support may ask for (v4 U9: out of the main copy). */
export function AdvancedRow() {
	const { server } = usePanel();
	return (
		<Collapsible>
			<CollapsibleTrigger className="group inline-flex items-center gap-1 text-muted-foreground text-xs hover:text-foreground">
				<ChevronRight className="size-3 transition-transform group-data-[panel-open]:rotate-90" />
				Advanced
			</CollapsibleTrigger>
			<CollapsibleContent>
				<dl className="mt-2 grid gap-1 text-xs sm:grid-cols-[7rem_1fr]">
					<dt className="text-muted-foreground">Server ID</dt>
					<dd className="flex items-center gap-1">
						<code className="font-mono">{server.id}</code>
						<CopyButton label="Copy server ID" value={server.id} />
					</dd>
					<dt className="text-muted-foreground">Stage</dt>
					<dd>
						<code className="font-mono">gs-{server.slug}</code>
					</dd>
				</dl>
			</CollapsibleContent>
		</Collapsible>
	);
}
