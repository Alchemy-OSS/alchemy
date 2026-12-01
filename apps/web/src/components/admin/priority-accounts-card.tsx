"use client";

import { PRIORITY_SUBJECT_PREFIX } from "@alchemy/shared/priority-support";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/panel/format";
import { queryKeys } from "@/lib/query-keys";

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
				{accounts.isPending ? <Skeleton className="h-16 rounded-md" /> : null}
				{accounts.isError ? (
					<p className="text-muted-foreground text-sm">
						{errorMessage(accounts.error)}
					</p>
				) : null}
				{accounts.data?.accounts.length === 0 ? (
					<p className="text-muted-foreground text-sm">
						No account has priority support.
					</p>
				) : null}
				{accounts.data && accounts.data.accounts.length > 0 ? (
					<ul className="divide-y text-sm">
						{accounts.data.accounts.map((account) => (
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
				) : null}
			</CardContent>
		</Card>
	);
}
