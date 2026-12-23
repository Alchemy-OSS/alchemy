"use client";

import {
	PRIORITY_SUBJECT_PREFIX,
	type PriorityAccountDto,
} from "@alchemy/shared/priority-support";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useQuery } from "@tanstack/react-query";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { SAMPLE_PRIORITY_ACCOUNTS } from "./skeleton-samples";

/**
 * Accounts with priority support now (add-ons wave). Support staff check
 * the sender of a "[Priority]" e-mail here: the subject alone proves
 * nothing, anyone can type it.
 */
export function PriorityAccountsCard() {
	const accounts = useQuery({
		queryFn: api.admin.priorityAccounts,
		queryKey: queryKeys.adminPriorityAccounts,
		retry: false,
		staleTime: 60_000,
	});
	return (
		<Card>
			<CardHeader>
				<CardTitle>Priority support</CardTitle>
				<CardDescription>
					Accounts whose requests are answered first. Check the sender of an
					e-mail whose subject starts with {PRIORITY_SUBJECT_PREFIX} against
					this list.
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
						id="admin-priority-accounts"
						label="Loading priority support accounts"
						sample={SAMPLE_PRIORITY_ACCOUNTS}
					>
						{(list) => <PriorityAccountList accounts={list} />}
					</SkeletonOf>
				)}
			</CardContent>
		</Card>
	);
}

function PriorityAccountList({ accounts }: { accounts: PriorityAccountDto[] }) {
	const formatDateTime = useFormatDateTime();
	if (accounts.length === 0) {
		return (
			<p className="text-muted-foreground text-sm">
				No account has priority support.
			</p>
		);
	}
	return (
		<ul className="divide-y divide-background text-sm">
			{accounts.map((account) => (
				<li
					className="flex flex-wrap items-center justify-between gap-2 py-2"
					key={account.userId}
				>
					<span className="min-w-0 truncate">
						{account.email ?? account.userId}
						{account.name ? (
							<span className="text-muted-foreground">
								{" · "}
								{account.name}
							</span>
						) : null}
					</span>
					<span className="text-muted-foreground text-xs">
						{account.payWith === "credits" && account.paidUntil
							? `Credits, paid until ${formatDateTime(account.paidUntil)}`
							: "With the plan"}
					</span>
				</li>
			))}
		</ul>
	);
}
