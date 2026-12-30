"use client";

import type { OwnershipTransferResponse } from "@alchemy/shared/ownership-transfer";
import type { MemberDto } from "@alchemy/shared/permissions";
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
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { Ago } from "@/components/ago-time";
import { api } from "@/lib/api";
import { errorMessage, isUnsupportedRoute } from "@/lib/errors";
import { formatAgo } from "@/lib/panel/format";
import {
	awaitingTransferPayment,
	isTransferBlocked,
	offerForMe,
	offerPaymentText,
	ownerPendingText,
	ownerTransferState,
	transferCandidates,
	transferNameMatches,
	transferOutcomeText,
	transferPriceLabel,
} from "@/lib/panel/ownership-transfer";
import { panelKeys } from "@/lib/panel/queries";
import { queryKeys } from "@/lib/query-keys";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";
import { useTransfer, useTransferError } from "./use-transfer";

function OfferDialog({
	candidates,
	onOpenChange,
	open,
}: {
	candidates: MemberDto[];
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const memberFieldId = useId();
	const nameFieldId = useId();
	const [memberId, setMemberId] = useState<string | null>(null);
	const [typed, setTyped] = useState("");
	const onError = useTransferError("Transfer failed");
	const close = useCallback(() => {
		onOpenChange(false);
		setMemberId(null);
		setTyped("");
	}, [onOpenChange]);
	const offer = useMutation({
		mutationFn: (id: string) =>
			api.members.transfer.offer(server.id, {
				confirmName: typed,
				memberId: id,
			}),
		onError: (error) => {
			onError(error);
			if (isTransferBlocked(error)) {
				close();
			}
		},
		onSuccess: (data) => {
			queryClient.setQueryData(panelKeys.transfer(server.id), data);
			toast.success(`Offer sent to ${data.transfer?.toName ?? "the member"}`);
			close();
		},
	});
	const matches = transferNameMatches(server.name, typed);
	const onMember = useCallback((value: string | null) => {
		setMemberId(value);
	}, []);
	const onTyped = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setTyped(event.target.value),
		[]
	);
	const labelOf = useCallback(
		(value: string | null) => {
			const member = candidates.find((item) => item.id === value);
			return member ? `${member.name} (${member.email})` : "Choose a member";
		},
		[candidates]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (memberId && matches && !offer.isPending) {
				offer.mutate(memberId);
			}
		},
		[matches, memberId, offer]
	);
	const guardedOpenChange = useCallback(
		(next: boolean) => {
			if (offer.isPending) {
				return;
			}
			if (next) {
				onOpenChange(true);
			} else {
				close();
			}
		},
		[close, offer.isPending, onOpenChange]
	);
	return (
		<AlertDialog onOpenChange={guardedOpenChange} open={open}>
			<AlertDialogContent>
				<form className="grid gap-4" onSubmit={onSubmit}>
					<AlertDialogHeader>
						<AlertDialogTitle>Transfer {server.name}?</AlertDialogTitle>
						<AlertDialogDescription render={<div />}>
							<ul className="list-disc space-y-1 pl-4 text-left">
								<li>
									The new owner manages billing and can delete the server.
								</li>
								<li>
									You stay on as a member with every permission except billing
									and deleting.
								</li>
								<li>
									Nothing changes until they accept. The offer expires after 7
									days.
								</li>
							</ul>
						</AlertDialogDescription>
					</AlertDialogHeader>
					<div className="grid gap-1.5">
						<Label htmlFor={memberFieldId}>New owner</Label>
						<Select onValueChange={onMember} value={memberId}>
							<SelectTrigger className="w-full" id={memberFieldId}>
								<SelectValue>{labelOf}</SelectValue>
							</SelectTrigger>
							<SelectContent>
								{candidates.map((member) => (
									<SelectItem key={member.id} value={member.id}>
										{member.name} ({member.email})
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<div className="grid gap-1.5">
						<Label htmlFor={nameFieldId}>
							Type <span className="font-semibold">{server.name}</span> to
							confirm
						</Label>
						<Input
							autoCapitalize="off"
							autoComplete="off"
							autoCorrect="off"
							id={nameFieldId}
							onChange={onTyped}
							spellCheck={false}
							value={typed}
						/>
					</div>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={offer.isPending} type="button">
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction
							disabled={!(memberId && matches) || offer.isPending}
							type="submit"
						>
							{offer.isPending ? <Loader2 className="animate-spin" /> : null}
							Send offer
						</AlertDialogAction>
					</AlertDialogFooter>
				</form>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** How the last handover ended, while no offer is pending. */
function OutcomeLine({
	className,
	data,
	view,
}: {
	className: string;
	data: OwnershipTransferResponse | undefined;
	view: "owner" | "member";
}) {
	const formatDateTime = useFormatDateTime();
	const outcome = data && !data.transfer ? data.outcome : undefined;
	if (!outcome) {
		return null;
	}
	return (
		<p className={className} title={formatDateTime(outcome.at)}>
			{transferOutcomeText(outcome, view, formatAgo(outcome.at))}
		</p>
	);
}

/**
 * Owner view, inside the Members card: offer the server to a member, see
 * the pending offer and cancel it. A billing block replaces the button
 * with the API's reason.
 */
export function OwnerTransfer({ members }: { members: MemberDto[] }) {
	const formatDateTime = useFormatDateTime();
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const query = useTransfer();
	const [open, setOpen] = useState(false);
	const onError = useTransferError("Could not cancel the offer");
	const cancel = useMutation({
		mutationFn: () => api.members.transfer.cancel(server.id),
		onError,
		onSuccess: () => {
			queryClient.setQueryData(panelKeys.transfer(server.id), {
				blocked: query.data?.blocked ?? null,
				transfer: null,
			});
			toast.success("Offer canceled");
		},
	});
	const openDialog = useCallback(() => setOpen(true), []);
	const onCancel = useCallback(() => cancel.mutate(), [cancel]);
	if (query.isError && isUnsupportedRoute(query.error)) {
		return null;
	}
	if (query.isPending) {
		return <Skeleton className="h-12" />;
	}
	const candidates = transferCandidates(members);
	let text: React.ReactNode;
	let action: React.ReactNode = null;
	if (query.isError) {
		text = `Couldn't load the transfer: ${errorMessage(query.error)}`;
	} else {
		const state = ownerTransferState(query.data, candidates.length);
		if (state.kind === "pending") {
			const { transfer } = state;
			text = (
				<>
					{ownerPendingText(transfer)} The offer{" "}
					<span title={formatDateTime(transfer.expiresAt)}>
						expires <Ago at={transfer.expiresAt} />
					</span>
					.{state.blocked ? ` They can't accept yet: ${state.blocked}.` : null}
				</>
			);
			action = (
				<Button
					disabled={cancel.isPending}
					onClick={onCancel}
					variant="outline"
				>
					{cancel.isPending ? <Loader2 className="animate-spin" /> : null}
					Cancel offer
				</Button>
			);
		} else if (state.kind === "blocked") {
			text = `${state.reason}.`;
		} else if (state.kind === "no-members") {
			text =
				"Only a member can become the owner. Invite someone first, then offer them the server.";
		} else {
			text = `Hand ${server.name} to a member. They manage billing and can delete it. You stay on as a member.`;
			action = (
				<Button onClick={openDialog} variant="outline">
					<KeyRound /> Transfer
				</Button>
			);
		}
	}
	return (
		<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<p className="font-medium text-sm">Transfer ownership</p>
				<p className="text-muted-foreground text-xs">{text}</p>
				<OutcomeLine
					className="text-muted-foreground text-xs"
					data={query.data}
					view="owner"
				/>
			</div>
			{action}
			<OfferDialog candidates={candidates} onOpenChange={setOpen} open={open} />
		</div>
	);
}

/**
 * Member view, inside "Your access": the offer to become the owner, with
 * Accept and Decline. Shown only to the member it is offered to; when
 * billing blocks it, the reason replaces Accept.
 */
export function TransferOffer() {
	const formatDateTime = useFormatDateTime();
	const { server } = usePanel();
	const queryClient = useQueryClient();
	const query = useTransfer();
	const [open, setOpen] = useState(false);
	const onAcceptError = useTransferError("Could not accept");
	const onDeclineError = useTransferError("Could not decline");
	const accept = useMutation({
		mutationFn: () => api.members.transfer.accept(server.id),
		onError: (error) => {
			setOpen(false);
			onAcceptError(error);
		},
		onSuccess: (data) => {
			setOpen(false);
			if (data.checkoutUrl) {
				// A paid server: it moves once this checkout is paid.
				window.location.assign(data.checkoutUrl);
				return;
			}
			// The server reloads with the new owner, which turns this tab
			// into the owner's.
			queryClient.invalidateQueries({ queryKey: queryKeys.server(server.id) });
			queryClient.invalidateQueries({
				exact: true,
				queryKey: queryKeys.servers,
			});
			toast.success(`You now own ${server.name}`);
		},
	});
	const decline = useMutation({
		mutationFn: () => api.members.transfer.decline(server.id),
		onError: onDeclineError,
		onSuccess: () => {
			queryClient.setQueryData(panelKeys.transfer(server.id), {
				transfer: null,
			});
			toast.success("Offer declined");
		},
	});
	const openDialog = useCallback(() => setOpen(true), []);
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!accept.isPending) {
				setOpen(next);
			}
		},
		[accept.isPending]
	);
	const onAccept = useCallback(() => accept.mutate(), [accept]);
	const onDecline = useCallback(() => decline.mutate(), [decline]);
	const offer = offerForMe(query.data);
	if (!offer) {
		return (
			<OutcomeLine
				className="text-[13px] text-muted-foreground"
				data={query.data}
				view="member"
			/>
		);
	}
	const { blocked, transfer } = offer;
	const { payment } = transfer;
	const awaiting = awaitingTransferPayment(transfer);
	const busy = accept.isPending || decline.isPending;
	let acceptLabel = "Accept";
	if (awaiting) {
		acceptLabel = "Continue to payment";
	} else if (payment) {
		acceptLabel = "Pay and accept";
	}
	return (
		<div className="grid gap-3 rounded-lg bg-background p-3">
			<div className="grid gap-1">
				<p className="font-medium text-sm">
					{transfer.fromName} wants to make you the owner
				</p>
				<p className="text-[13px] text-muted-foreground">
					You would manage billing and could delete {server.name}.{" "}
					{transfer.fromName} stays on as a member. The offer{" "}
					<span title={formatDateTime(transfer.expiresAt)}>
						expires <Ago at={transfer.expiresAt} />
					</span>
					.
				</p>
				{payment && !blocked ? (
					<p className="text-[13px] text-muted-foreground">
						{offerPaymentText(payment)}
					</p>
				) : null}
				{blocked ? (
					<p className="text-[13px] text-muted-foreground">
						You can't accept it yet: {blocked}.
					</p>
				) : null}
			</div>
			<div className="flex justify-end gap-2">
				<Button disabled={busy} onClick={onDecline} variant="outline">
					{decline.isPending ? <Loader2 className="animate-spin" /> : null}
					Decline
				</Button>
				{blocked ? null : (
					<Button disabled={busy} onClick={awaiting ? onAccept : openDialog}>
						{awaiting && accept.isPending ? (
							<Loader2 className="animate-spin" />
						) : (
							<KeyRound />
						)}{" "}
						{acceptLabel}
					</Button>
				)}
			</div>
			<AlertDialog onOpenChange={onOpenChange} open={open}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Become the owner of {server.name}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							You take over billing and deleting the server. {transfer.fromName}{" "}
							stays on as a member with every permission except billing and
							deleting.
							{payment
								? ` Next you pay ${transferPriceLabel(payment)} with your own billing; the server becomes yours once the payment goes through.`
								: null}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={accept.isPending}>
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction disabled={accept.isPending} onClick={onAccept}>
							{accept.isPending ? <Loader2 className="animate-spin" /> : null}
							{acceptLabel}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
