"use client";

import type { ApiKeyDto, ApiKeysResponse } from "@alchemy/shared/api-keys";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { Switch } from "@alchemy/ui/components/switch";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@alchemy/ui/components/table";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { keyStatus, maskedKey, scopeSummary } from "@/lib/api-keys-view";
import { errorMessage } from "@/lib/errors";
import { formatAgo } from "@/lib/panel/format";
import { queryKeys } from "@/lib/query-keys";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

function KeyRow({
	apiKey,
	serverNames,
	onRevoke,
}: {
	apiKey: ApiKeyDto;
	serverNames: ReadonlyMap<string, string>;
	onRevoke: (key: ApiKeyDto) => void;
}) {
	const formatDateTime = useFormatDateTime();
	const queryClient = useQueryClient();
	const toggle = useMutation({
		mutationFn: (enabled: boolean) =>
			api.apiKeys.update(apiKey.id, { enabled }),
		onError: (error) => toast.error(`Could not update: ${errorMessage(error)}`),
		onSuccess: (next) =>
			queryClient.setQueryData<ApiKeysResponse>(queryKeys.apiKeys, (prev) =>
				prev
					? { keys: prev.keys.map((k) => (k.id === next.id ? next : k)) }
					: prev
			),
	});
	const onToggle = useCallback(
		(enabled: boolean) => toggle.mutate(enabled),
		[toggle]
	);
	const revoke = useCallback(() => onRevoke(apiKey), [apiKey, onRevoke]);
	const summary = scopeSummary(apiKey.scope, serverNames);
	const status = keyStatus(apiKey);
	const lastUsed = apiKey.lastUsedAt
		? formatAgo(apiKey.lastUsedAt)
		: "Never used";
	const lastUsedLine = apiKey.lastUsedAt ? `Last used ${lastUsed}` : lastUsed;
	const expiry = apiKey.expiresAt
		? `Expires ${formatDateTime(apiKey.expiresAt)}`
		: "No expiry";
	return (
		<TableRow>
			<TableCell className="w-full max-w-0">
				<div className="flex items-center gap-2">
					<span className="wrap-anywhere min-w-0 whitespace-normal font-medium">
						{apiKey.name}
					</span>
					{status === "active" ? null : (
						<Badge variant={status === "expired" ? "destructive" : "secondary"}>
							{status === "expired" ? "Expired" : "Disabled"}
						</Badge>
					)}
				</div>
				<code className="font-sans text-muted-foreground text-xs">
					{maskedKey(apiKey.start)}
				</code>
				{/* What the hidden columns say, for narrow screens. */}
				<div className="wrap-anywhere whitespace-normal text-muted-foreground text-xs md:hidden">
					{summary.servers}, {summary.permissions}
				</div>
				<div className="whitespace-normal text-muted-foreground text-xs sm:hidden">
					{lastUsedLine}, {expiry}
				</div>
			</TableCell>
			<TableCell className="hidden text-xs md:table-cell">
				<div>{summary.servers}</div>
				<div className="text-muted-foreground">{summary.permissions}</div>
			</TableCell>
			<TableCell
				className="hidden text-muted-foreground text-xs sm:table-cell"
				title={
					apiKey.lastUsedAt ? formatDateTime(apiKey.lastUsedAt) : undefined
				}
			>
				{lastUsed}
				<div>{expiry}</div>
			</TableCell>
			<TableCell className="text-right">
				<div className="flex items-center justify-end gap-2">
					<Switch
						aria-label={`${apiKey.enabled ? "Disable" : "Enable"} ${apiKey.name}`}
						checked={apiKey.enabled}
						disabled={toggle.isPending || status === "expired"}
						onCheckedChange={onToggle}
						size="sm"
					/>
					<Button
						aria-label={`Revoke ${apiKey.name}`}
						onClick={revoke}
						size="icon-xs"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				</div>
			</TableCell>
		</TableRow>
	);
}

/** The loaded key list: a table of keys, or the empty state. */
export function ApiKeysTable({
	keys,
	serverNames,
	onRevoke,
}: {
	keys: ApiKeyDto[];
	serverNames: ReadonlyMap<string, string>;
	onRevoke: (key: ApiKeyDto) => void;
}) {
	if (keys.length === 0) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>No API keys</EmptyTitle>
					<EmptyDescription>
						Create a key to control your servers from scripts, bots or CI.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		);
	}
	return (
		<Table>
			<TableHeader>
				<TableRow>
					<TableHead>Key</TableHead>
					<TableHead className="hidden md:table-cell">Scope</TableHead>
					<TableHead className="hidden sm:table-cell">Last used</TableHead>
					<TableHead className="text-right">
						<span className="sr-only">Actions</span>
					</TableHead>
				</TableRow>
			</TableHeader>
			<TableBody>
				{keys.map((key) => (
					<KeyRow
						apiKey={key}
						key={key.id}
						onRevoke={onRevoke}
						serverNames={serverNames}
					/>
				))}
			</TableBody>
		</Table>
	);
}
