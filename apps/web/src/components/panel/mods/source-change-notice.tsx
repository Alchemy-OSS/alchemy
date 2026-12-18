"use client";

import {
	REFRESH_PLUGINS_COMMAND,
	type SourceModTarget,
} from "@alchemy/shared/source-mods";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { Loader2, RotateCw } from "lucide-react";
import { useCallback } from "react";

import { usePanel } from "../panel-context";
import { usePanelActions } from "../use-panel-actions";
import type {
	SourceModChange,
	useSourceModActions,
} from "./use-source-mod-actions";

/** Shown after a change: it loads on the next start (or on a plugin reload). */
export function ChangeNotice({
	actions,
	change,
	onDismiss,
	target,
}: {
	actions: ReturnType<typeof useSourceModActions>;
	change: SourceModChange;
	onDismiss: () => void;
	target: SourceModTarget;
}) {
	const { server, can } = usePanel();
	const { power, powerPending } = usePanelActions(server);
	const restart = useCallback(() => {
		power.mutate("restart", { onSuccess: onDismiss });
	}, [onDismiss, power]);
	const reload = useCallback(() => {
		actions.refresh.mutate(undefined, { onSuccess: onDismiss });
	}, [actions.refresh, onDismiss]);
	const running = server.powerState === "running";
	const canReload =
		change.pluginsOnly &&
		running &&
		REFRESH_PLUGINS_COMMAND[target.framework] !== undefined;
	return (
		<Alert>
			<RotateCw />
			<AlertTitle>Restart to load the changes</AlertTitle>
			<AlertDescription className="grid gap-2">
				<span>
					{running
						? "The game picks up the changes the next time it starts."
						: "The game picks up the changes when it starts."}
				</span>
				{change.notes.length > 0 ? (
					<ul className="list-disc pl-4">
						{change.notes.map((note) => (
							<li key={note}>{note}</li>
						))}
					</ul>
				) : null}
				<span className="flex flex-wrap items-center gap-2">
					{can("power") && running ? (
						<Button
							disabled={powerPending}
							onClick={restart}
							size="xs"
							variant="outline"
						>
							{powerPending ? <Loader2 className="animate-spin" /> : null}
							Restart now
						</Button>
					) : null}
					{canReload ? (
						<Button
							disabled={actions.refresh.isPending}
							onClick={reload}
							size="xs"
							variant="outline"
						>
							{actions.refresh.isPending ? (
								<Loader2 className="animate-spin" />
							) : null}
							Load plugins without a restart
						</Button>
					) : null}
					<Button onClick={onDismiss} size="xs" variant="ghost">
						Dismiss
					</Button>
				</span>
			</AlertDescription>
		</Alert>
	);
}
