"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { useCallback } from "react";

import { READY_IN } from "@/lib/copy";

import { focusReturnTarget } from "./menu-store";

export type ConfirmAction = "kill" | "sleep" | "stop";

export interface PendingConfirm {
	action: ConfirmAction;
	server: GameServerDto;
}

/** Wording of the panel's own confirm dialogs, with "sleep" for hibernate. */
export function confirmCopy(action: ConfirmAction, serverName: string) {
	switch (action) {
		case "kill":
			return {
				button: "Force kill",
				description:
					"The game is terminated immediately without saving. Unsaved world progress may be lost and files can be corrupted. Prefer Stop when possible.",
				destructive: true,
				title: `Kill the game process of ${serverName}?`,
			};
		case "sleep":
			return {
				button: "Sleep",
				description: `The game is stopped gracefully and the server shuts down. Your files and address are kept, and you can wake it any time in ${READY_IN}.`,
				destructive: false,
				title: `Put ${serverName} to sleep?`,
			};
		default:
			return {
				button: "Stop",
				description:
					"Players are disconnected and the game shuts down. You can start it again any time.",
				destructive: true,
				title: `Stop ${serverName}?`,
			};
	}
}

/**
 * Asks before Stop, Force kill and Sleep picked in the command menu. Focus
 * goes back to where it was before the menu opened.
 */
export function ConfirmActionDialog({
	open,
	pending,
	onCancel,
	onConfirm,
}: {
	onCancel: () => void;
	onConfirm: (pending: PendingConfirm) => void;
	open: boolean;
	/** Stays set after closing so the copy does not vanish while the dialog animates out. */
	pending: PendingConfirm | null;
}) {
	const copy = pending
		? confirmCopy(pending.action, pending.server.name)
		: null;

	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!next) {
				onCancel();
			}
		},
		[onCancel]
	);
	const confirm = useCallback(() => {
		if (pending) {
			onConfirm(pending);
		}
	}, [onConfirm, pending]);
	const finalFocus = useCallback(() => focusReturnTarget() ?? true, []);

	return (
		<AlertDialog onOpenChange={onOpenChange} open={open && pending !== null}>
			<AlertDialogContent finalFocus={finalFocus}>
				<AlertDialogHeader>
					<AlertDialogTitle>{copy?.title}</AlertDialogTitle>
					<AlertDialogDescription>{copy?.description}</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction
						onClick={confirm}
						variant={copy?.destructive ? "destructive" : "default"}
					>
						{copy?.button}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
