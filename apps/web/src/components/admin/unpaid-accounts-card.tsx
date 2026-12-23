"use client";

import {
	CLEAR_UNPAID_REASON_MAX,
	type UnpaidAccountDto,
} from "@alchemy/shared/unpaid-accounts";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { SAMPLE_UNPAID_ACCOUNTS } from "./skeleton-samples";

/**
 * Accounts that owe an invoice and so cannot add anything that costs
 * money. An invoice Polar gave up on can no longer be paid: an operator
 * clears the mark here, with a reason for the audit log.
 */
export function UnpaidAccountsCard() {
	const [clearing, setClearing] = useState<UnpaidAccountDto | null>(null);
	const accounts = useQuery({
		queryFn: api.admin.unpaidAccounts,
		queryKey: queryKeys.adminUnpaidAccounts,
		retry: false,
		staleTime: 60_000,
	});
	const close = useCallback(() => setClearing(null), []);
	return (
		<Card>
			<CardHeader>
				<CardTitle>Unpaid accounts</CardTitle>
				<CardDescription>
					These accounts can add nothing that costs money until they pay. Paying
					in Billing clears the mark by itself. Clear it here only when the
					invoice can no longer be paid, because its subscription has ended in
					Polar.
				</CardDescription>
			</CardHeader>
			<CardContent>
				{accounts.isError ? (
					<p className="text-muted-foreground text-sm">
						{errorMessage(accounts.error)}
					</p>
				) : (
					<SkeletonOf
						data={accounts.data?.accounts}
						id="admin-unpaid-accounts"
						label="Loading unpaid accounts"
						sample={SAMPLE_UNPAID_ACCOUNTS}
					>
						{(list) => (
							<UnpaidAccountList accounts={list} onClear={setClearing} />
						)}
					</SkeletonOf>
				)}
			</CardContent>
			{clearing ? (
				<ClearUnpaidDialog
					account={clearing}
					key={clearing.userId}
					onClose={close}
				/>
			) : null}
		</Card>
	);
}

function UnpaidAccountList({
	accounts,
	onClear,
}: {
	accounts: UnpaidAccountDto[];
	onClear: (account: UnpaidAccountDto) => void;
}) {
	if (accounts.length === 0) {
		return (
			<p className="text-muted-foreground text-sm">
				No account owes an invoice.
			</p>
		);
	}
	return (
		<ul className="divide-y divide-background text-sm">
			{accounts.map((account) => (
				<UnpaidAccountRow
					account={account}
					key={account.userId}
					onClear={onClear}
				/>
			))}
		</ul>
	);
}

function UnpaidAccountRow({
	account,
	onClear,
}: {
	account: UnpaidAccountDto;
	onClear: (account: UnpaidAccountDto) => void;
}) {
	const formatDateTime = useFormatDateTime();
	const open = useCallback(() => onClear(account), [account, onClear]);
	return (
		<li className="flex flex-wrap items-center justify-between gap-2 py-2">
			<div className="min-w-0">
				<p className="truncate">
					{account.email ?? account.userId}
					{account.name ? (
						<span className="text-muted-foreground">
							{" · "}
							{account.name}
						</span>
					) : null}
				</p>
				{account.invoices.map((invoice) => (
					<p
						className="break-words text-muted-foreground text-xs"
						key={`${invoice.subscriptionId}:${invoice.orderId ?? ""}`}
					>
						Since {formatDateTime(invoice.since)} · {invoice.reason} ·
						subscription {invoice.subscriptionId}
					</p>
				))}
			</div>
			<Button onClick={open} size="sm" variant="outline">
				Clear
			</Button>
		</li>
	);
}

function ClearUnpaidDialog({
	account,
	onClose,
}: {
	account: UnpaidAccountDto;
	onClose: () => void;
}) {
	const queryClient = useQueryClient();
	const reasonId = useId();
	const [reason, setReason] = useState("");
	const clear = useMutation({
		mutationFn: () =>
			api.admin.clearUnpaidAccount(account.userId, {
				// Only what the list showed: a newer failure stays marked.
				invoices: account.invoices.map(
					({ orderId, since, subscriptionId }) => ({
						orderId,
						since,
						subscriptionId,
					})
				),
				reason: reason.trim(),
			}),
		// Also after a refusal: the invoice may have been paid meanwhile.
		onSettled: () =>
			queryClient.invalidateQueries({
				queryKey: queryKeys.adminUnpaidAccounts,
			}),
		onSuccess: ({ stillUnpaid }) => {
			if (stillUnpaid) {
				toast.warning(
					"Cleared, but another invoice of this account is still open"
				);
			} else {
				toast.success("Unpaid mark cleared");
			}
			onClose();
		},
	});
	const onReason = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setReason(event.target.value),
		[]
	);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				onClose();
			}
		},
		[onClose]
	);
	const submit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			clear.mutate();
		},
		[clear]
	);
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<form className="grid gap-4" onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>Clear the unpaid mark?</DialogTitle>
						<DialogDescription>
							{account.email ?? account.userId} can buy again without paying.
							Check in Polar first that the subscription has ended: while Polar
							still retries the payment, the customer can pay it, and the next
							failed try marks the account again. No money moves and suspended
							servers stay suspended.
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-1.5">
						<Label htmlFor={reasonId}>Reason (kept in the audit log)</Label>
						<Input
							id={reasonId}
							maxLength={CLEAR_UNPAID_REASON_MAX}
							onChange={onReason}
							required
							value={reason}
						/>
					</div>
					{clear.isError ? (
						<p className="text-destructive text-sm" role="alert">
							{errorMessage(clear.error)}
						</p>
					) : null}
					<DialogFooter>
						<Button onClick={onClose} type="button" variant="outline">
							Cancel
						</Button>
						<Button
							disabled={clear.isPending || reason.trim() === ""}
							type="submit"
						>
							{clear.isPending ? <Loader2 className="animate-spin" /> : null}
							Clear mark
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
