"use client";

import type { AccountWebhookDelivery } from "@alchemy/shared/account-webhook";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";

import { AgoTime } from "@/components/ago-time";
import { SkeletonOf } from "@/components/skullet";
import {
	deletedServerIds,
	deliveryStatusView,
	EVENT_LABELS,
	isTryDue,
} from "@/lib/account-webhook";
import { accountWebhookApi } from "@/lib/api-account-webhook";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";

import { SAMPLE_WEBHOOK_DELIVERIES } from "./skeleton-samples";

function DeliveryRow({
	delivery,
	serverGone,
}: {
	delivery: AccountWebhookDelivery;
	serverGone: boolean;
}) {
	const { attempts, lastError, nextAttemptAt, serverId } = delivery;
	const status = deliveryStatusView(delivery);
	return (
		<li className="grid gap-1 py-3 text-sm">
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
				<span className="font-medium">{EVENT_LABELS[delivery.event]}</span>
				<Badge variant={status.variant}>{status.label}</Badge>
				<span className="ml-auto text-muted-foreground text-xs">
					<AgoTime at={delivery.occurredAt} />
				</span>
			</div>
			<div className="flex flex-wrap items-center gap-x-3 text-muted-foreground text-xs">
				{serverGone ? (
					<span className="break-all">Server {serverId}</span>
				) : (
					<Link
						className="inline-flex items-center break-all underline underline-offset-2 hover:text-foreground max-md:min-h-11"
						href={routes.server(serverId)}
					>
						Server {serverId}
					</Link>
				)}
				{attempts > 0 ? (
					<span>{attempts === 1 ? "1 attempt" : `${attempts} attempts`}</span>
				) : null}
				{nextAttemptAt ? (
					<span>
						Next try{" "}
						{isTryDue(nextAttemptAt) ? "now" : <AgoTime at={nextAttemptAt} />}
					</span>
				) : null}
			</div>
			{lastError && delivery.status !== "sent" ? (
				<p className="break-words text-destructive text-xs">{lastError}</p>
			) : null}
		</li>
	);
}

function DeliveryList({
	deliveries,
}: {
	deliveries: AccountWebhookDelivery[];
}) {
	if (deliveries.length === 0) {
		return (
			<p className="text-muted-foreground text-sm">
				No deliveries yet. Events of your servers show up here.
			</p>
		);
	}
	const gone = deletedServerIds(deliveries);
	return (
		<ul className="divide-y">
			{deliveries.map((delivery) => (
				<DeliveryRow
					delivery={delivery}
					key={delivery.id}
					serverGone={gone.has(delivery.serverId)}
				/>
			))}
		</ul>
	);
}

/** What the account webhook sent lately, and what it still tries to send. */
export function AccountWebhookDeliveries() {
	const query = useQuery({
		queryFn: accountWebhookApi.deliveries,
		queryKey: queryKeys.accountWebhookDeliveries,
	});
	const { refetch } = query;
	const refresh = useCallback(() => {
		refetch();
	}, [refetch]);
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Recent deliveries</CardTitle>
				<CardDescription>
					The last 50 events of the past 7 days. A failed delivery is tried
					again for about two and a half days.
				</CardDescription>
				<CardAction>
					<Button
						aria-label="Refresh deliveries"
						className="max-md:size-11"
						disabled={query.isFetching}
						onClick={refresh}
						size="icon-sm"
						title="Refresh"
						variant="ghost"
					>
						<RefreshCw
							className={query.isFetching ? "animate-spin" : undefined}
						/>
					</Button>
				</CardAction>
			</CardHeader>
			<CardContent>
				{query.isError ? (
					<p className="text-muted-foreground text-sm">
						Couldn't load the deliveries: {errorMessage(query.error)}
					</p>
				) : (
					<SkeletonOf
						data={query.data?.deliveries}
						id="account-webhook-deliveries"
						label="Loading the deliveries"
						sample={SAMPLE_WEBHOOK_DELIVERIES}
					>
						{(deliveries) => <DeliveryList deliveries={deliveries} />}
					</SkeletonOf>
				)}
			</CardContent>
		</Card>
	);
}
