"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	awaitingTransferPayment,
	isTransferBlocked,
	isTransferGone,
} from "@/lib/panel/ownership-transfer";
import { panelKeys } from "@/lib/panel/queries";
import { queryKeys } from "@/lib/query-keys";

import { usePanel } from "../panel-context";

/** How often the panel checks a transfer whose payment is not confirmed. */
const PAYMENT_POLL_MS = 5000;

/**
 * The pending transfer of the panel's server, for its owner or its target.
 * While the target's payment is being confirmed it is checked again every
 * few seconds; once the server moved, the server reloads with its new
 * owner (which switches both users' Settings tab).
 */
export function useTransfer() {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const query = useQuery({
		queryFn: () => api.members.transfer.get(server.id),
		queryKey: panelKeys.transfer(server.id),
		refetchInterval: (current) =>
			awaitingTransferPayment(current.state.data?.transfer)
				? PAYMENT_POLL_MS
				: false,
	});
	const awaiting = awaitingTransferPayment(query.data?.transfer);
	// `useRef<boolean>` keeps the type wide: the effect below changes it.
	const wasAwaiting = useRef<boolean>(false);
	useEffect(() => {
		const paidOrEnded = wasAwaiting.current === true && !awaiting;
		if (paidOrEnded) {
			queryClient.invalidateQueries({ queryKey: queryKeys.server(server.id) });
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
		}
		wasAwaiting.current = awaiting;
	}, [awaiting, queryClient, server.id]);
	return query;
}

/**
 * After a refused call: a billing block or a gone offer changes what the
 * panel shows, so it reloads the transfer before saying why.
 */
export function useTransferError(prefix: string) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	return useCallback(
		(error: unknown) => {
			if (isTransferBlocked(error) || isTransferGone(error)) {
				queryClient.invalidateQueries({
					queryKey: panelKeys.transfer(server.id),
				});
				toast.error(errorMessage(error));
				return;
			}
			toast.error(`${prefix}: ${errorMessage(error)}`);
		},
		[prefix, queryClient, server.id]
	);
}
