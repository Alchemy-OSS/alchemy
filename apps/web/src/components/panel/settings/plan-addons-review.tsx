"use client";

import type { PlanAddonsDto } from "@alchemy/shared/plan-addons";
import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Label } from "@alchemy/ui/components/label";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import {
	confirmLabel,
	dueNowText,
	monthlyAfterText,
	type PlanAddonRow,
	planAddonsKey,
	planAddonsQuoteKey,
	quoteLineText,
	rowTarget,
	serversToDelete,
} from "@/lib/panel/plan-addons";
import { planAddonsApi } from "@/lib/panel/plan-addons-api";
import { queryKeys } from "@/lib/query-keys";
import { useViewerTimeZone } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";

/**
 * Review of one add-on change: the API's quote (exact price, pro rata
 * charge or credit), which extra servers a lower count deletes, then the
 * confirmation. A first unit continues to a Polar checkout.
 */
export function PlanAddonsReview({
	dto,
	onDone,
	onOpenChange,
	quantity,
	row,
}: {
	dto: PlanAddonsDto;
	onDone: () => void;
	onOpenChange: (open: boolean) => void;
	quantity: number;
	row: PlanAddonRow;
}) {
	const { server } = usePanel();
	const timeZone = useViewerTimeZone();
	const queryClient = useQueryClient();
	const toDelete = row === "servers" ? serversToDelete(dto, quantity) : 0;
	const [picked, setPicked] = useState<string[]>([]);
	const [error, setError] = useState<string | null>(null);
	// Set once checkout opens and never cleared: busy until the page has left.
	const [redirecting, setRedirecting] = useState(false);
	const ready = picked.length === toDelete;
	const input = useMemo(
		() => rowTarget(dto, row, quantity, picked),
		[dto, row, quantity, picked]
	);
	const quote = useQuery({
		enabled: ready,
		queryFn: () => planAddonsApi.quote(server.id, input),
		queryKey: planAddonsQuoteKey(server.id, input),
		retry: false,
		staleTime: 0,
	});
	const apply = useMutation({
		mutationFn: (dueNowCents: number) =>
			planAddonsApi.apply(server.id, {
				...input,
				acceptedDueNowCents: dueNowCents,
			}),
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
			queryClient.setQueryData(planAddonsKey(server.id), result.state);
			queryClient.invalidateQueries({ queryKey: queryKeys.server(server.id) });
			toast.success("Plan add-ons updated");
			onDone();
		},
	});
	const toggle = useCallback(
		(id: string, checked: boolean) =>
			setPicked((current) =>
				checked
					? [...current.filter((value) => value !== id), id]
					: current.filter((value) => value !== id)
			),
		[]
	);
	const close = useCallback(() => onOpenChange(false), [onOpenChange]);
	const { data: quoted } = quote;
	const { mutate } = apply;
	const busy = apply.isPending || redirecting;
	const confirm = useCallback(() => {
		if (quoted) {
			mutate(quoted.dueNowCents);
		}
	}, [mutate, quoted]);
	const lines = (quote.data?.lines ?? [])
		.map((line) => quoteLineText(line, timeZone))
		.filter((text) => text !== "");
	const after = quote.data ? monthlyAfterText(quote.data) : "";
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>
						{row === "memory" ? "Change extra memory" : "Change extra servers"}
					</DialogTitle>
					<DialogDescription>
						Check the price, then confirm. Nothing changes before you do.
					</DialogDescription>
				</DialogHeader>
				{toDelete > 0 ? (
					<fieldset className="grid gap-2">
						<legend className="mb-1 text-sm">
							Choose the {toDelete} extra server{toDelete === 1 ? "" : "s"} to
							delete with this change, as when you delete a server yourself.
						</legend>
						{dto.extraServers.servers.map((extra) => (
							<ServerPick
								checked={picked.includes(extra.id)}
								disabled={!picked.includes(extra.id) && ready}
								id={extra.id}
								key={extra.id}
								name={extra.name}
								onToggle={toggle}
							/>
						))}
					</fieldset>
				) : null}
				{ready && quote.isPending ? (
					<p className="flex items-center gap-2 text-muted-foreground text-sm">
						<Loader2 className="size-4 animate-spin" /> Working out the price
					</p>
				) : null}
				{quote.isError ? (
					<p className="text-destructive text-sm" role="alert">
						{errorMessage(quote.error)}
					</p>
				) : null}
				{quote.data ? (
					<div className="grid gap-2 text-sm">
						<p className="font-medium">{dueNowText(quote.data)}</p>
						<ul className="grid list-disc gap-1 pl-5">
							{lines.map((text) => (
								<li key={text}>{text}</li>
							))}
						</ul>
						{after ? <p className="text-muted-foreground">{after}</p> : null}
						{row === "memory" ? (
							<p className="text-muted-foreground">
								A running server restarts once to use the new memory.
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
					<Button disabled={!quote.data || busy} onClick={confirm}>
						{busy ? <Loader2 className="animate-spin" /> : null}
						{quote.data ? confirmLabel(quote.data) : "Confirm change"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** One extra server the owner can pick for deletion. */
function ServerPick({
	checked,
	disabled,
	id,
	name,
	onToggle,
}: {
	checked: boolean;
	disabled: boolean;
	id: string;
	name: string;
	onToggle: (id: string, checked: boolean) => void;
}) {
	const inputId = useId();
	const onCheckedChange = useCallback(
		(value: boolean) => onToggle(id, value),
		[id, onToggle]
	);
	return (
		<div className="flex items-center gap-2.5 text-sm">
			<Checkbox
				checked={checked}
				disabled={disabled}
				id={inputId}
				onCheckedChange={onCheckedChange}
			/>
			<Label className="font-normal" htmlFor={inputId}>
				{name}
			</Label>
		</div>
	);
}
