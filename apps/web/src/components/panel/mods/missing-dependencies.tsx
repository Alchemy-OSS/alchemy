"use client";

import type { InstalledMod, RequiredProject } from "@alchemy/shared/mods";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { Loader2, Puzzle } from "lucide-react";
import { useCallback } from "react";

import { missingProjects } from "@/lib/panel/mods";

function MissingProject({
	project,
	busy,
	installing,
	onInstall,
}: {
	project: RequiredProject;
	busy: boolean;
	installing: boolean;
	onInstall: (project: RequiredProject) => void;
}) {
	const install = useCallback(() => onInstall(project), [onInstall, project]);
	return (
		<li className="flex flex-wrap items-center gap-2">
			<span className="min-w-0 break-words font-medium">{project.title}</span>
			<Button
				aria-label={`Install dependency ${project.title}`}
				disabled={busy}
				onClick={install}
				size="xs"
				variant="outline"
			>
				{installing ? <Loader2 className="animate-spin" /> : null}
				Install dependency
			</Button>
		</li>
	);
}

/** What the installed mods need and the server does not have yet. */
export function MissingDependencies({
	needed,
	installed,
	installingProjectId,
	onDismiss,
	onInstall,
}: {
	needed: readonly RequiredProject[];
	installed: readonly InstalledMod[];
	installingProjectId: string | null;
	onDismiss: () => void;
	onInstall: (project: RequiredProject) => void;
}) {
	const missing = missingProjects(needed, installed);
	if (missing.length === 0) {
		return null;
	}
	return (
		<Alert>
			<Puzzle />
			<AlertTitle>More projects needed</AlertTitle>
			<AlertDescription className="grid gap-2">
				<p>
					What you installed needs these too. Without them the server may not
					start.
				</p>
				<ul className="grid gap-2">
					{missing.map((project) => (
						<MissingProject
							busy={installingProjectId !== null}
							installing={installingProjectId === project.projectId}
							key={project.projectId}
							onInstall={onInstall}
							project={project}
						/>
					))}
				</ul>
				<div>
					<Button onClick={onDismiss} size="xs" variant="ghost">
						Dismiss
					</Button>
				</div>
			</AlertDescription>
		</Alert>
	);
}
