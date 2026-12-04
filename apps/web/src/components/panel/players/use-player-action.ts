"use client";

import type { PlayerListsResponse } from "@alchemy/shared/api";
import type { PlayerActionInput } from "@alchemy/shared/players";
import {
	type QueryClient,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { PLAYER_ACTION_LABELS } from "@/lib/panel/players";
import { inputTarget } from "@/lib/panel/players-pro";
import {
	applyActionToLists,
	batchSummary,
	PLAYER_ACTION_DONE,
	retryAfterSeconds,
	undoInput,
} from "@/lib/panel/players-pro-actions";
import { panelKeys } from "@/lib/panel/queries";

import { usePanel } from "../panel-context";

/** The game rewrites its list files a moment after the console command. */
const SETTLE_MS = 1500;
const MAX_RETRIES = 3;

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

/** Send one action; when the API says "too many requests", wait and try again. */
async function sendAction(serverId: string, input: PlayerActionInput) {
	for (let attempt = 0; ; attempt += 1) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one try after another on purpose.
			return await api.players.action(serverId, input);
		} catch (error) {
			const seconds =
				error instanceof ApiRequestError && error.status === 429
					? retryAfterSeconds(error.details)
					: null;
			if (seconds === null || attempt >= MAX_RETRIES) {
				throw error;
			}
			await wait(seconds * 1000);
		}
	}
}

/** Show the lists as they will read, before the game has rewritten its files. */
function showApplied(
	queryClient: QueryClient,
	serverId: string,
	input: PlayerActionInput
) {
	const queryKey = panelKeys.playerLists(serverId);
	queryClient.cancelQueries({ queryKey });
	queryClient.setQueryData<PlayerListsResponse>(queryKey, (current) =>
		current ? applyActionToLists(current, input) : current
	);
}

function refreshSoon(queryClient: QueryClient, serverId: string) {
	queryClient.invalidateQueries({ queryKey: panelKeys.players(serverId) });
	setTimeout(() => {
		queryClient.invalidateQueries({
			queryKey: panelKeys.playerLists(serverId),
		});
	}, SETTLE_MS);
}

export interface BatchProgress {
	done: number;
	total: number;
}

interface BatchContext {
	busy: { current: boolean };
	queryClient: QueryClient;
	serverId: string;
	setProgress: (progress: BatchProgress | null) => void;
}

function singleTitle(input: PlayerActionInput): string {
	return `${PLAYER_ACTION_LABELS[input.action]}: ${inputTarget(input)}`.trim();
}

function reportNothingDone(inputs: PlayerActionInput[], error: unknown) {
	const [first] = inputs;
	if (!first) {
		return;
	}
	if (inputs.length === 1) {
		toast.error(
			`${PLAYER_ACTION_LABELS[first.action]} failed: ${errorMessage(error)}`
		);
		return;
	}
	toast.error(
		batchSummary(PLAYER_ACTION_DONE[first.action], 0, inputs.map(inputTarget)),
		{ description: errorMessage(error) }
	);
}

/** Run inputs one after another, then say what happened in one toast. */
async function runBatch(context: BatchContext, inputs: PlayerActionInput[]) {
	const [first] = inputs;
	if (!first || context.busy.current) {
		return;
	}
	context.busy.current = true;
	const succeeded: PlayerActionInput[] = [];
	const failed: string[] = [];
	let lastError: unknown = null;
	try {
		for (const [index, input] of inputs.entries()) {
			context.setProgress({ done: index, total: inputs.length });
			try {
				// biome-ignore lint/performance/noAwaitInLoops: sequential on purpose, the API limits commands per second.
				await sendAction(context.serverId, input);
				succeeded.push(input);
				showApplied(context.queryClient, context.serverId, input);
			} catch (error) {
				failed.push(inputTarget(input));
				lastError = error;
			}
		}
	} finally {
		context.busy.current = false;
		context.setProgress(null);
	}
	if (succeeded.length === 0) {
		reportNothingDone(inputs, lastError);
		return;
	}
	refreshSoon(context.queryClient, context.serverId);

	const title =
		inputs.length === 1
			? singleTitle(first)
			: batchSummary(
					PLAYER_ACTION_DONE[first.action],
					succeeded.length,
					failed
				);
	const back = succeeded
		.map(undoInput)
		.filter((input): input is PlayerActionInput => input !== null);
	const action =
		back.length === succeeded.length
			? {
					label: "Undo",
					onClick: () => {
						runBatch(context, back);
					},
				}
			: undefined;
	if (failed.length > 0) {
		toast.warning(title, { action, description: errorMessage(lastError) });
	} else {
		toast.success(title, { action });
	}
}

/**
 * Player actions for many players at once (paste a list, act on a selection).
 * They are sent one at a time, so that one bad name does not stop the rest.
 */
export function usePlayerBatch() {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const [progress, setProgress] = useState<BatchProgress | null>(null);
	const busy = useRef(false);
	const run = useCallback(
		(inputs: PlayerActionInput[]) =>
			runBatch({ busy, queryClient, serverId: server.id, setProgress }, inputs),
		[queryClient, server.id]
	);
	return { progress, run, running: progress !== null };
}

/** Shared mutation for every player action (sent as console commands server-side). */
export function usePlayerAction() {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const serverId = server.id;
	return useMutation({
		mutationFn: (input: PlayerActionInput) => sendAction(serverId, input),
		onError: (error, input) =>
			toast.error(
				`${PLAYER_ACTION_LABELS[input.action]} failed: ${errorMessage(error)}`
			),
		onSuccess: (result, input) => {
			showApplied(queryClient, serverId, input);
			refreshSoon(queryClient, serverId);
			const back = undoInput(input);
			toast.success(singleTitle(input), {
				action: back
					? {
							label: "Undo",
							onClick: () => {
								runBatch(
									{
										busy: { current: false },
										queryClient,
										serverId,
										setProgress: () => undefined,
									},
									[back]
								);
							},
						}
					: undefined,
				description: result.commands.join(" · "),
			});
		},
	});
}
