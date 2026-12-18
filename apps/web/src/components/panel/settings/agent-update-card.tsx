"use client";

import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { Loader2, RefreshCw } from "lucide-react";
import { useCallback } from "react";

import { usePanel } from "../panel-context";
import { usePanelActions } from "../use-panel-actions";

/**
 * Shown when the server's agent build is older than the current one (v4
 * F4 `agentOutdated`): new features such as SFTP and world management
 * need the update, which a redeploy installs.
 */
export function AgentUpdateCard() {
	const { server, can } = usePanel();
	const { redeploy, redeployPending } = usePanelActions(server);
	const onRedeploy = useCallback(() => redeploy.mutate(), [redeploy]);
	if (!server.agentOutdated) {
		return null;
	}
	const running = server.status === "active";
	return (
		<Alert>
			<RefreshCw />
			<AlertTitle>Update available</AlertTitle>
			<AlertDescription className="flex flex-wrap items-center gap-2">
				<span>
					{running
						? "An update for the software that manages your server is ready. The game restarts once and your files are kept."
						: "An update for the software that manages your server installs the next time it wakes."}
				</span>
				{running && can("power") ? (
					<Button
						disabled={redeployPending}
						onClick={onRedeploy}
						size="xs"
						variant="outline"
					>
						{redeployPending ? <Loader2 className="animate-spin" /> : null}
						Update now
					</Button>
				) : null}
			</AlertDescription>
		</Alert>
	);
}
