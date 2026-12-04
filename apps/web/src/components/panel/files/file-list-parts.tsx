"use client";

import { Button } from "@alchemy/ui/components/button";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { FolderUp, RefreshCw } from "lucide-react";
import { errorMessage } from "@/lib/errors";
import type { ShortcutGroup } from "@/lib/shortcuts";

export function ListSkeleton() {
	return (
		<div className="space-y-2 p-3">
			{["a", "b", "c", "d", "e"].map((k) => (
				<Skeleton className="h-8 bg-background" key={k} />
			))}
		</div>
	);
}

export function ListProblem({
	dir,
	error,
	onRetry,
	onUp,
}: {
	dir: string;
	error: unknown;
	onRetry: () => void;
	onUp: () => void;
}) {
	return (
		<div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
			<p className="text-muted-foreground text-sm">
				Couldn't list /{dir}: {errorMessage(error)}
			</p>
			<div className="flex gap-2">
				{dir ? (
					<Button onClick={onUp} size="sm" variant="outline">
						<FolderUp /> Up one level
					</Button>
				) : null}
				<Button onClick={onRetry} size="sm">
					<RefreshCw /> Retry
				</Button>
			</div>
		</div>
	);
}

export function fileShortcuts(canWrite: boolean): ShortcutGroup {
	return {
		heading: "Files",
		id: "files",
		items: [
			{ keys: ["↑", "↓"], label: "Move through the list" },
			{ keys: ["Enter"], label: "Open the file or folder" },
			{ keys: ["Backspace"], label: "Up one folder" },
			{ keys: ["abc"], label: "Type a name to jump to it" },
			{ keys: ["Space"], label: "Select the row" },
			{ keys: ["Shift", "↓"], label: "Select a range" },
			{ keys: ["Ctrl", "A"], label: "Select all" },
			{ keys: ["Esc"], label: "Clear the selection" },
			...(canWrite
				? [
						{ keys: ["F2"], label: "Rename" },
						{ keys: ["Del"], label: "Delete" },
						{ keys: ["Ctrl", "X"], label: "Cut" },
						{ keys: ["Ctrl", "C"], label: "Copy" },
						{ keys: ["Ctrl", "V"], label: "Paste into the open folder" },
					]
				: []),
			{ keys: ["Ctrl", "F"], label: "Search files" },
			{ keys: ["Ctrl", "Shift", "G"], label: "Go to a path" },
		],
		order: 100,
	};
}
