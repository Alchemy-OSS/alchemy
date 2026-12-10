"use client";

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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage, isUnsupportedRoute } from "@/lib/errors";
import { formatAgo, formatDateTime } from "@/lib/panel/format";
import {
	isTransferBlocked,
	isTransferGone,
	offerForMe,
	ownerTransferState,
	transferCandidates,
	transferNameMatches,
} from "@/lib/panel/ownership-transfer";
import { panelKeys } from "@/lib/panel/queries";
import { queryKeys } from "@/lib/query-keys";

import { usePanel } from "../panel-context";

/** The pending transfer of the panel's server, for its owner or its target. */
function useTransfer() {
	const { server } = usePanel();
	return useQuery({
		queryFn: () => api.members.transfer.get(server.id),
		queryKey: panelKeys.transfer(server.id),
	});
}

/**
 * After a refused call: a billing block or a gone offer changes what the
 * panel shows, so it reloads the transfer before saying why.
 */
function useTransferError(prefix: string) {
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

/**
 * Owner view, inside the Members card: offer the server to a member, see
 * the pending offer and cancel it. A billing block replaces the button
 * with the API's reason.
 */
export function OwnerTransfer({ members }: { members: MemberDto[] }) {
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
					Waiting for {transfer.toName} ({transfer.toEmail}) to accept. The
					offer{" "}
					<span title={formatDateTime(transfer.expiresAt)}>
						expires {formatAgo(transfer.expiresAt)}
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
		onSuccess: () => {
			setOpen(false);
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
		return null;
	}
	const { blocked, transfer } = offer;
	const busy = accept.isPending || decline.isPending;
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
						expires {formatAgo(transfer.expiresAt)}
					</span>
					.
				</p>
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
					<Button disabled={busy} onClick={openDialog}>
						<KeyRound /> Accept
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
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={accept.isPending}>
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction disabled={accept.isPending} onClick={onAccept}>
							{accept.isPending ? <Loader2 className="animate-spin" /> : null}
							Accept
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
