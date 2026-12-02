"use client";

import type { PowerAction } from "@alchemy/shared/api";
import type { PowerState } from "@alchemy/shared/protocol";
import { useCallback, useMemo, useRef } from "react";

import {
	POWER_WAIT_TIMEOUT_MS,
	type PowerOutcome,
	powerOutcome,
} from "./live-state";

/** Result of {@link PowerWaiters.waitFor}. */
export type PowerWaitResult = Exclude<PowerOutcome, "pending"> | "timeout";

type PowerWaiter = (state: PowerState | null) => void;

export interface PowerWaiters {
	/** Report the game's latest power state to every pending wait. */
	notify: (state: PowerState | null) => void;
	/**
	 * Resolve once the game's power state settles `action`: running after
	 * start/restart, stopped after stop/kill, "failed" on a crash, or
	 * "timeout" after `timeoutMs` without a matching state.
	 */
	waitFor: (
		action: PowerAction,
		timeoutMs?: number
	) => Promise<PowerWaitResult>;
}

/** Pending waits for a power action to finish, fed by the live socket. */
export function usePowerWaiters(): PowerWaiters {
	const stateRef = useRef<PowerState | null>(null);
	const waitersRef = useRef(new Set<PowerWaiter>());

	const notify = useCallback((state: PowerState | null) => {
		stateRef.current = state;
		for (const waiter of waitersRef.current) {
			waiter(state);
		}
	}, []);

	const waitFor = useCallback(
		(action: PowerAction, timeoutMs = POWER_WAIT_TIMEOUT_MS) =>
			new Promise<PowerWaitResult>((resolve) => {
				const waiters = waitersRef.current;
				let timer: ReturnType<typeof setTimeout> | undefined;
				// A restart passes through "running" before it stops, so ignore
				// the state the action started from.
				const initial = stateRef.current;
				let left = action !== "restart" || initial !== "running";
				const finish = (result: PowerWaitResult) => {
					clearTimeout(timer);
					waiters.delete(waiter);
					resolve(result);
				};
				function waiter(state: PowerState | null) {
					if (!left) {
						left = state !== "running";
						return;
					}
					const outcome = powerOutcome(action, state);
					if (outcome !== "pending") {
						finish(outcome);
					}
				}
				waiters.add(waiter);
				timer = setTimeout(() => finish("timeout"), timeoutMs);
			}),
		[]
	);

	return useMemo(() => ({ notify, waitFor }), [notify, waitFor]);
}
