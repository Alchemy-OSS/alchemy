"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import { hasPermission, serverAccess } from "@alchemy/shared/permissions";
import { Button } from "@alchemy/ui/components/button";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Power, RotateCw, Sunrise } from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import {
	type QuickAction,
	rememberServer,
	showPowerAction,
} from "@/lib/server-cache";
import { isTransitional } from "@/lib/server-status";
import {
	PAUSED_SHORT_TEXT,
	startsHidden,
	startsPausedFor,
	withoutStarts,
} from "@/lib/starts-paused-view";
import { trialHoursUsedUp } from "@/lib/trial";
import { useFeatures } from "@/lib/use-billing";

const ACTIONS = {
	restart: { icon: RotateCw, label: "Restart", variant: "outline" },
	start: { icon: Play, label: "Start", variant: "default" },
	stop: { icon: Power, label: "Stop", variant: "outline" },
	wake: { icon: Sunrise, label: "Wake", variant: "default" },
} as const;

/** Which quick power actions make sense for a server right now (and are permitted). */
export function availableActions(server: GameServerDto): QuickAction[] {
	if (!hasPermission(serverAccess(server), "power")) {
		return [];
	}
	if (server.status === "hibernated") {
		// An exhausted free trial cannot wake (the card footer says why).
		return trialHoursUsedUp(server) ? [] : ["wake"];
	}
	if (server.status !== "active" || !server.agentConnected) {
		return [];
	}
	switch (server.powerState) {
		case "running":
			return ["restart", "stop"];
		case "starting":
		case "installing":
			return ["stop"];
		case "stopped":
		case "crashed":
		case null:
			return ["start"];
		default:
			return [];
	}
}

/** Runs the action; a wake answers with the server, a power action with nothing. */
async function runAction(
	server: GameServerDto,
	action: QuickAction
): Promise<GameServerDto | null> {
	if (action === "wake") {
		return api.wake(server.id);
	}
	await api.power(server.id, action);
	return null;
}

/** Compact start/stop/restart/wake buttons for a server (used by the dashboard). */
export function ServerPowerActions({
	server,
	size = "sm",
}: {
	server: GameServerDto;
	size?: "sm" | "default";
}) {
	const queryClient = useQueryClient();
	const paused = startsPausedFor(useFeatures(), server);
	// The context is what puts the card back when the request fails.
	const mutation = useMutation<
		GameServerDto | null,
		Error,
		QuickAction,
		() => void
	>({
		mutationFn: (action) => runAction(server, action),
		onError: (error, action, undo) => {
			undo?.();
			toast.error(`${ACTIONS[action].label} failed: ${errorMessage(error)}`);
		},
		// The card shows the action's effect at once instead of after the
		// request and a list refresh.
		onMutate: (action) => showPowerAction(queryClient, server.id, action),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.servers }),
		onSuccess: (next, action) => {
			if (next) {
				rememberServer(queryClient, next);
			}
			toast.success(
				action === "wake"
					? `Waking ${server.name}…`
					: `${ACTIONS[action].label} sent to ${server.name}`
			);
		},
	});

	if (
		isTransitional(server) ||
		(server.status === "active" && server.powerState === "stopping")
	) {
		return (
			<Button disabled size={size} variant="outline">
				<Loader2 className="animate-spin" /> Working…
			</Button>
		);
	}

	const offered = availableActions(server);
	const actions = withoutStarts(offered, paused);
	if (startsHidden(offered, paused) && !actions.length) {
		return <PausedNote />;
	}
	if (!actions.length) {
		return null;
	}

	// #83: a running server keeps Stop, so the pause line moves into a hint;
	// on every row it took the room of the location and its delay.
	return (
		<div
			className="flex items-center gap-1.5"
			title={startsHidden(offered, paused) ? PAUSED_SHORT_TEXT : undefined}
		>
			{actions.map((action) => (
				<PowerButton
					action={action}
					disabled={mutation.isPending}
					key={action}
					onRun={mutation.mutate}
					pending={mutation.isPending && mutation.variables === action}
					size={size}
				/>
			))}
		</div>
	);
}

/** In place of Start, Restart and Wake while starts are paused. */
function PausedNote() {
	return <p className="text-muted-foreground text-xs">{PAUSED_SHORT_TEXT}</p>;
}

function PowerButton({
	action,
	disabled,
	pending,
	size,
	onRun,
}: {
	action: QuickAction;
	disabled: boolean;
	pending: boolean;
	size: "sm" | "default";
	onRun: (action: QuickAction) => void;
}) {
	const { icon: Icon, label, variant } = ACTIONS[action];
	const onClick = useCallback(
		(event: React.MouseEvent) => {
			event.preventDefault();
			event.stopPropagation();
			onRun(action);
		},
		[action, onRun]
	);
	return (
		<Button disabled={disabled} onClick={onClick} size={size} variant={variant}>
			{pending ? <Loader2 className="animate-spin" /> : <Icon />}
			{label}
		</Button>
	);
}
