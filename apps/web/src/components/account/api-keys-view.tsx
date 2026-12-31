"use client";

import type { ApiKeyDto, ApiKeysResponse } from "@alchemy/shared/api-keys";
import {
	API_KEY_NAME_MAX_CHARS,
	MAX_API_KEYS_PER_USER,
} from "@alchemy/shared/api-keys";
import type { GrantablePermission } from "@alchemy/shared/permissions";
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
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Loader2, Plus } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/copy-button";
import { PermissionPicker } from "@/components/panel/settings/permission-picker";
import { SkeletonOf } from "@/components/skullet";
import { firstLoadFailed } from "@/lib/account-load";
import { api } from "@/lib/api";
import {
	buildCreateKeyInput,
	curlExample,
	DEFAULT_KEY_DRAFT,
	EXPIRY_OPTIONS,
	type ExpiryChoice,
	KEY_ADOPTS_SERVERS,
	type KeyDraft,
	type KeyServers,
	newKeyDialogMayClose,
} from "@/lib/api-keys-view";
import { ApiRequestError, SERVER_URL } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { docsHref } from "@/lib/site";
import { useAccount } from "@/lib/use-billing";

import { ApiKeysTable } from "./api-keys-table";
import { KeyServerScope } from "./key-server-scope";
import { LoadFailure } from "./load-failure";
import { SAMPLE_API_KEYS, SAMPLE_SCOPE_SERVERS } from "./skeleton-samples";

const API_DOCS_URL = docsHref("/docs/api");

function expiryValue(days: ExpiryChoice): string {
	return days === null ? "never" : String(days);
}

function expiryLabel(value: string): string {
	return (
		EXPIRY_OPTIONS.find((option) => expiryValue(option.days) === value)
			?.label ?? value
	);
}

function CreateKeyDialog({
	open,
	onOpenChange,
	onCreated,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCreated: (key: string) => void;
}) {
	const queryClient = useQueryClient();
	const account = useAccount();
	const nameId = useId();
	const expiryId = useId();
	const ownerId = useId();
	const [draft, setDraft] = useState<KeyDraft>(DEFAULT_KEY_DRAFT);
	const [error, setError] = useState<string | null>(null);
	const servers = useQuery({
		enabled: open,
		queryFn: api.listServers,
		queryKey: queryKeys.servers,
	});
	const create = useMutation({
		mutationFn: api.apiKeys.create,
		onError: (cause) => setError(errorMessage(cause)),
		onSuccess: (result) => {
			queryClient.setQueryData<ApiKeysResponse>(queryKeys.apiKeys, (prev) => ({
				keys: [result.apiKey, ...(prev?.keys ?? [])],
			}));
			setDraft(DEFAULT_KEY_DRAFT);
			setError(null);
			onCreated(result.key);
		},
	});
	const onName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setDraft((prev) => ({ ...prev, name: event.target.value })),
		[]
	);
	const onExpiry = useCallback((value: string | null) => {
		if (value) {
			setDraft((prev) => ({
				...prev,
				expiresInDays:
					value === "never" ? null : (Number(value) as ExpiryChoice),
			}));
		}
	}, []);
	const onPermissions = useCallback(
		(permissions: GrantablePermission[]) =>
			setDraft((prev) => ({ ...prev, permissions })),
		[]
	);
	const onOwner = useCallback(
		(ownerKey: boolean) => setDraft((prev) => ({ ...prev, ownerKey })),
		[]
	);
	const onServers = useCallback(
		(next: KeyServers) => setDraft((prev) => ({ ...prev, servers: next })),
		[]
	);
	const onCreateMax = useCallback(
		(createMax: string) => setDraft((prev) => ({ ...prev, createMax })),
		[]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			const result = buildCreateKeyInput(draft);
			if (!result.ok) {
				setError(result.message);
				return;
			}
			create.mutate(result.input);
		},
		[create, draft]
	);
	const onCancel = useCallback(() => onOpenChange(false), [onOpenChange]);
	const ownedServers = (servers.data?.servers ?? []).filter(
		(server) => server.status !== "deleted"
	);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
				<form className="grid gap-5" onSubmit={onSubmit}>
					<DialogHeader>
						<DialogTitle>Create API key</DialogTitle>
						<DialogDescription>
							A key never does more than you can: if you lose access to a
							server, its keys lose it too.
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
						<div className="grid gap-1.5">
							<Label htmlFor={nameId}>Name</Label>
							<Input
								autoFocus
								id={nameId}
								maxLength={API_KEY_NAME_MAX_CHARS}
								onChange={onName}
								placeholder="Discord bot"
								value={draft.name}
							/>
						</div>
						<div className="grid gap-1.5">
							<Label htmlFor={expiryId}>Expires</Label>
							<Select
								onValueChange={onExpiry}
								value={expiryValue(draft.expiresInDays)}
							>
								<SelectTrigger id={expiryId}>
									<SelectValue>{expiryLabel}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{EXPIRY_OPTIONS.map((option) => (
										<SelectItem
											key={option.label}
											value={expiryValue(option.days)}
										>
											{option.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>
					<SkeletonOf
						data={servers.isPending ? undefined : ownedServers}
						id="account-api-key-servers"
						label="Loading your servers"
						sample={SAMPLE_SCOPE_SERVERS}
					>
						{(list) => (
							<KeyServerScope
								canCreateServers={account.data?.isAdmin === true}
								createMax={draft.createMax}
								onChange={onServers}
								onCreateMaxChange={onCreateMax}
								servers={list}
								value={draft.servers}
							/>
						)}
					</SkeletonOf>
					<div
						className={
							draft.servers === KEY_ADOPTS_SERVERS ? "hidden" : "grid gap-2"
						}
					>
						<p className="font-medium text-sm">Permissions</p>
						<PermissionPicker
							onChange={onPermissions}
							value={draft.permissions}
						/>
						<div className="flex items-start gap-2 pt-3">
							<Checkbox
								checked={draft.ownerKey}
								id={ownerId}
								onCheckedChange={onOwner}
							/>
							<Label className="grid gap-0.5" htmlFor={ownerId}>
								<span>Owner key</span>
								<span className="font-normal text-muted-foreground text-xs">
									Also allows billing and deleting servers you own, and managing
									their members.
								</span>
							</Label>
						</div>
					</div>
					{error ? (
						<p className="text-destructive text-sm" role="alert">
							{error}
						</p>
					) : null}
					<DialogFooter>
						<Button onClick={onCancel} type="button" variant="ghost">
							Cancel
						</Button>
						<Button disabled={create.isPending} type="submit">
							{create.isPending ? <Loader2 className="animate-spin" /> : null}
							Create key
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function NewKeyDialog({
	keyValue,
	onClose,
}: {
	keyValue: string | null;
	onClose: () => void;
}) {
	// The full key is shown only here, so only "Done" closes the dialog.
	const onOpenChange = useCallback(
		(open: boolean, details: { reason: string }) => {
			if (!open && newKeyDialogMayClose(details.reason)) {
				onClose();
			}
		},
		[onClose]
	);
	return (
		<Dialog
			disablePointerDismissal
			onOpenChange={onOpenChange}
			open={keyValue !== null}
		>
			<DialogContent className="sm:max-w-xl" showCloseButton={false}>
				<DialogHeader>
					<DialogTitle>Copy your new key</DialogTitle>
					<DialogDescription>
						This is the only time the full key is shown. Store it somewhere
						safe, like a password manager or your bot's secrets.
					</DialogDescription>
				</DialogHeader>
				{keyValue ? (
					<div className="grid gap-3">
						<div className="flex items-center gap-1 rounded-md bg-muted px-3 py-2">
							<code className="min-w-0 flex-1 break-all font-mono text-sm">
								{keyValue}
							</code>
							<CopyButton label="Copy key" value={keyValue} />
						</div>
						<div className="grid gap-1">
							<span className="text-[13px] text-muted-foreground">Try it</span>
							<div className="flex items-start gap-1 rounded-md bg-muted px-3 py-2">
								<code className="min-w-0 flex-1 break-all font-mono text-xs">
									{curlExample(SERVER_URL, keyValue)}
								</code>
								<CopyButton
									label="Copy command"
									value={curlExample(SERVER_URL, keyValue)}
								/>
							</div>
						</div>
					</div>
				) : null}
				<DialogFooter>
					<Button onClick={onClose}>Done</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** Account → API keys (v4 F3). Keys need a browser session to manage. */
export function ApiKeysView() {
	const queryClient = useQueryClient();
	const [creating, setCreating] = useState(false);
	const [newKey, setNewKey] = useState<string | null>(null);
	const [revoking, setRevoking] = useState<ApiKeyDto | null>(null);
	const keys = useQuery({
		queryFn: api.apiKeys.list,
		queryKey: queryKeys.apiKeys,
		retry: (count, error) =>
			!(error instanceof ApiRequestError && error.status === 404) && count < 2,
	});
	const servers = useQuery({
		queryFn: api.listServers,
		queryKey: queryKeys.servers,
	});
	const serverNames = useMemo(
		() =>
			new Map(
				(servers.data?.servers ?? []).map((server) => [server.id, server.name])
			),
		[servers.data]
	);
	const revoke = useMutation({
		mutationFn: (key: ApiKeyDto) => api.apiKeys.revoke(key.id),
		onError: (error) => toast.error(`Could not revoke: ${errorMessage(error)}`),
		onSuccess: (_data, key) => {
			queryClient.setQueryData<ApiKeysResponse>(queryKeys.apiKeys, (prev) =>
				prev ? { keys: prev.keys.filter((k) => k.id !== key.id) } : prev
			);
			toast.success(`Revoked ${key.name}`);
		},
	});
	const openCreate = useCallback(() => setCreating(true), []);
	const onCreated = useCallback((key: string) => {
		setCreating(false);
		setNewKey(key);
	}, []);
	const closeNewKey = useCallback(() => setNewKey(null), []);
	const onRevokeOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setRevoking(null);
		}
	}, []);
	const confirmRevoke = useCallback(() => {
		if (revoking) {
			revoke.mutate(revoking);
		}
		setRevoking(null);
	}, [revoke, revoking]);

	const full = (keys.data?.keys.length ?? 0) >= MAX_API_KEYS_PER_USER;

	const { refetch } = keys;
	const onRetry = useCallback(() => {
		refetch();
	}, [refetch]);

	const body = firstLoadFailed(keys) ? (
		<LoadFailure
			busy={keys.isFetching}
			error={keys.error}
			onRetry={onRetry}
			title="Couldn't load your keys"
		/>
	) : (
		<SkeletonOf
			data={keys.data?.keys}
			id="account-api-keys"
			label="Loading your API keys"
			sample={SAMPLE_API_KEYS}
		>
			{(list) => (
				<ApiKeysTable
					keys={list}
					onRevoke={setRevoking}
					serverNames={serverNames}
				/>
			)}
		</SkeletonOf>
	);

	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>API keys</CardTitle>
				<CardDescription>
					Use them as{" "}
					<code className="font-mono">Authorization: Bearer agc_…</code>.{" "}
					{API_DOCS_URL ? (
						<a
							className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
							href={API_DOCS_URL}
						>
							<BookOpen className="size-3" /> API reference
						</a>
					) : null}
				</CardDescription>
				<CardAction>
					<Button disabled={full} onClick={openCreate}>
						<Plus /> Create key
					</Button>
				</CardAction>
			</CardHeader>
			<CardContent>{body}</CardContent>
			<CreateKeyDialog
				onCreated={onCreated}
				onOpenChange={setCreating}
				open={creating}
			/>
			<NewKeyDialog keyValue={newKey} onClose={closeNewKey} />
			<AlertDialog onOpenChange={onRevokeOpenChange} open={revoking !== null}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Revoke {revoking?.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							Anything using this key stops working immediately. This cannot be
							undone.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={confirmRevoke} variant="destructive">
							Revoke key
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}
