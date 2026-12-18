"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { useIsMutating } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";

import { createBackupKey } from "@/lib/panel/server-writes";

import { usePanel } from "../panel-context";

/** The Backups list with nothing to show: no backups yet, or none match the search. */
export function BackupsEmpty({
	agentOnline,
	onClearSearch,
	onCreate,
	searching,
}: {
	agentOnline: boolean;
	onClearSearch: () => void;
	onCreate: () => void;
	searching: boolean;
}) {
	const { server } = usePanel();
	const creating =
		useIsMutating({ mutationKey: createBackupKey(server.id) }) > 0;
	if (searching) {
		return (
			<Empty className="rounded-xl bg-card">
				<EmptyHeader>
					<EmptyTitle>No backups match your search</EmptyTitle>
					<EmptyDescription>
						Search looks at the name, who made it, where it is kept and its
						status.
					</EmptyDescription>
				</EmptyHeader>
				<Button onClick={onClearSearch} size="sm" variant="outline">
					Clear search
				</Button>
			</Empty>
		);
	}
	return (
		<Empty className="rounded-xl bg-card">
			<EmptyHeader>
				<EmptyTitle>No backups yet</EmptyTitle>
				<EmptyDescription>
					{agentOnline
						? "A backup is a full copy of your server's files. Restore one to go back to that moment."
						: "Wake the server to make the first one."}
				</EmptyDescription>
			</EmptyHeader>
			{agentOnline ? (
				<Button
					disabled={creating}
					onClick={onCreate}
					size="sm"
					variant="outline"
				>
					{creating ? <Loader2 className="animate-spin" /> : <Plus />}
					Back up now
				</Button>
			) : null}
		</Empty>
	);
}
