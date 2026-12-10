"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";

/** The Backups list with nothing to show: no backups yet, or none match the search. */
export function BackupsEmpty({
	onClearSearch,
	searching,
}: {
	onClearSearch: () => void;
	searching: boolean;
}) {
	return searching ? (
		<Empty>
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
	) : (
		<Empty>
			<EmptyHeader>
				<EmptyTitle>No backups yet</EmptyTitle>
				<EmptyDescription>Full snapshots of your data folder.</EmptyDescription>
			</EmptyHeader>
		</Empty>
	);
}
