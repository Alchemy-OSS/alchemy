"use client";

import { datapackReloadCommand } from "@alchemy/shared/datapacks";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { useMutation } from "@tanstack/react-query";
import { Loader2, RotateCw } from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { effectiveVariable } from "@/lib/panel/mods";

import { usePanel } from "../../panel-context";
import { usePanelActions } from "../../use-panel-actions";

/** Shown after a datapack change: it loads after a reload or a restart. */
export function ReloadNotice({ onDismiss }: { onDismiss: () => void }) {
	const { can, game, server } = usePanel();
	const { power, powerPending } = usePanelActions(server);
	const running = server.powerState === "running";
	const command = datapackReloadCommand({
		TYPE: effectiveVariable(game, server.variables, "TYPE"),
	});
	const reload = useMutation({
		mutationFn: () => api.command(server.id, command),
		onError: (error) => toast.error(`Could not reload: ${errorMessage(error)}`),
		onSuccess: () => {
			toast.success(
				"Reload sent. The console shows any datapack that failed to load."
			);
			onDismiss();
		},
	});
	const doReload = useCallback(() => reload.mutate(), [reload]);
	const restart = useCallback(() => {
		power.mutate("restart", { onSuccess: onDismiss });
	}, [onDismiss, power]);
	const busy = reload.isPending || powerPending;
	return (
		<Alert>
			<RotateCw />
			<AlertTitle>Reload to apply datapack changes</AlertTitle>
			<AlertDescription className="grid gap-2">
				<p>
					{running
						? `The world picks up the change after a reload (the ${command} command) or a restart. A reload keeps players online.`
						: "The world picks up the change the next time the server starts."}{" "}
					Datapacks that change world generation only shape chunks that have not
					been explored yet.
				</p>
				<div className="flex flex-wrap items-center gap-2">
					{running && can("console.write") ? (
						<Button
							disabled={busy}
							onClick={doReload}
							size="xs"
							variant="outline"
						>
							{reload.isPending ? <Loader2 className="animate-spin" /> : null}
							Reload now
						</Button>
					) : null}
					{running && can("power") ? (
						<Button
							disabled={busy}
							onClick={restart}
							size="xs"
							variant="outline"
						>
							{powerPending ? <Loader2 className="animate-spin" /> : null}
							Restart now
						</Button>
					) : null}
					<Button onClick={onDismiss} size="xs" variant="ghost">
						Dismiss
					</Button>
				</div>
			</AlertDescription>
		</Alert>
	);
}
