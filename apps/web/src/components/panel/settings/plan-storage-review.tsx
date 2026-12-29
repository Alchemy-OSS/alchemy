"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import {
	planStorageKey,
	planStorageQuoteKey,
	storageChangeText,
	storageConfirmLabel,
	storageDueText,
} from "@/lib/panel/plan-storage";
import { planStorageApi } from "@/lib/panel/plan-storage-api";
import { queryKeys } from "@/lib/query-keys";
import { useViewerTimeZone } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";

/**
 * Review of a change of the extra storage: the API's exact price, then the
 * confirmation. The first purchase continues to a Polar checkout.
 */
export function PlanStorageReview({
	onDone,
	onOpenChange,
	storageGb,
}: {
	onDone: () => void;
	onOpenChange: (open: boolean) => void;
	storageGb: number;
}) {
	const { server } = usePanel();
	const timeZone = useViewerTimeZone();
	const queryClient = useQueryClient();
	const [error, setError] = useState<string | null>(null);
	// Set once checkout opens and never cleared: busy until the page has left.
	const [redirecting, setRedirecting] = useState(false);
	const quote = useQuery({
		queryFn: () => planStorageApi.quote(server.id, { storageGb }),
		queryKey: planStorageQuoteKey(server.id, storageGb),
		retry: false,
		staleTime: 0,
	});
	const apply = useMutation({
		mutationFn: (acceptedDueNowCents: number) =>
			planStorageApi.apply(server.id, { acceptedDueNowCents, storageGb }),
		onError: (cause) => {
			setError(errorMessage(cause));
			if (cause instanceof ApiRequestError && cause.code === "quote_changed") {
				quote.refetch();
			}
		},
		onSuccess: (result) => {
			if (result.checkoutUrl) {
				setRedirecting(true);
				window.location.assign(result.checkoutUrl);
				return;
			}
			queryClient.setQueryData(planStorageKey(server.id), result.state);
			queryClient.invalidateQueries({ queryKey: queryKeys.server(server.id) });
			toast.success("Extra storage updated");
			onDone();
		},
	});
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);
	const { data: quoted } = quote;
	const { mutate } = apply;
	const busy = apply.isPending || redirecting;
	const confirm = useCallback(() => {
		if (quoted) {
			mutate(quoted.dueNowCents);
		}
	}, [mutate, quoted]);
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Change extra storage</DialogTitle>
					<DialogDescription>
						Check the price, then confirm. Nothing changes before you do.
					</DialogDescription>
				</DialogHeader>
				{quote.isPending ? (
					<p className="flex items-center gap-2 text-muted-foreground text-sm">
						<Loader2 className="size-4 animate-spin" /> Working out the price
					</p>
				) : null}
				{quote.isError ? (
					<p className="text-destructive text-sm" role="alert">
						{errorMessage(quote.error)}
					</p>
				) : null}
				{quoted ? (
					<div className="grid gap-2 text-sm">
						<p className="font-medium">{storageDueText(quoted, timeZone)}</p>
						<p>{storageChangeText(quoted)}</p>
						<p className="text-muted-foreground">
							A disk can grow but never shrink, so extra storage cannot be
							reduced later. If its payment stops, your files are kept and the
							server sleeps until it is paid again.
						</p>
						{quoted.restarts ? (
							<p className="text-muted-foreground">
								The server restarts once to use the larger disk.
							</p>
						) : null}
					</div>
				) : null}
				{error ? (
					<p className="text-destructive text-sm" role="alert">
						{error}
					</p>
				) : null}
				<DialogFooter>
					<Button onClick={close} variant="outline">
						Cancel
					</Button>
					<Button disabled={!quoted || busy} onClick={confirm}>
						{busy ? <Loader2 className="animate-spin" /> : null}
						{quoted ? storageConfirmLabel(quoted) : "Confirm"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
