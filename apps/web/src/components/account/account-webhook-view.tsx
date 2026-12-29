"use client";

import type {
	AccountWebhookDto,
	AccountWebhookResponse,
	SetAccountWebhookResponse,
} from "@alchemy/shared/account-webhook";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from "@alchemy/ui/components/empty";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	BookOpen,
	KeyRound,
	Loader2,
	Pencil,
	Plus,
	Send,
	Trash2,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { AgoTime } from "@/components/ago-time";
import { SkeletonOf } from "@/components/skullet";
import { accountWebhookApi } from "@/lib/api-account-webhook";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { docsHref } from "@/lib/site";

import { SigningSecretDialog } from "../panel/settings/signing-secret-dialog";
import { AccountWebhookDeliveries } from "./account-webhook-deliveries";
import { ConfirmDialog, WebhookUrlDialog } from "./account-webhook-dialogs";
import { SAMPLE_ACCOUNT_WEBHOOK } from "./skeleton-samples";

const WEBHOOK_DOCS_URL = docsHref("/docs/api/account-webhook");

type OpenDialog = "remove" | "rotate" | "url" | null;

function NoWebhook({ onAdd }: { onAdd: () => void }) {
	return (
		<Empty>
			<EmptyHeader>
				<EmptyTitle>No webhook</EmptyTitle>
				<EmptyDescription>
					Add a URL to hear when a server is created, starts for the first time,
					is paid, renewed, suspended or deleted.
				</EmptyDescription>
			</EmptyHeader>
			<EmptyContent>
				<Button className="max-md:h-11" onClick={onAdd}>
					<Plus /> Add webhook
				</Button>
			</EmptyContent>
		</Empty>
	);
}

function WebhookDetails({
	busy,
	onOpen,
	onTest,
	testing,
	webhook,
}: {
	/** A removal or a new secret is on its way. */
	busy: boolean;
	onOpen: (dialog: OpenDialog) => void;
	onTest: () => void;
	testing: boolean;
	webhook: AccountWebhookDto;
}) {
	const changeUrl = useCallback(() => onOpen("url"), [onOpen]);
	const rotate = useCallback(() => onOpen("rotate"), [onOpen]);
	const remove = useCallback(() => onOpen("remove"), [onOpen]);
	return (
		<div className="grid gap-4">
			<dl className="grid gap-2 text-sm sm:grid-cols-[9rem_1fr]">
				<dt className="text-muted-foreground">URL</dt>
				<dd className="break-all">{webhook.targetPreview}</dd>
				<dt className="text-muted-foreground">Last delivery</dt>
				<dd>
					{webhook.lastDeliveredAt ? (
						<AgoTime at={webhook.lastDeliveredAt} />
					) : (
						"Nothing delivered yet"
					)}
				</dd>
				{webhook.lastError ? (
					<>
						<dt className="text-muted-foreground">Last error</dt>
						<dd className="break-words text-destructive">
							{webhook.lastError}
						</dd>
					</>
				) : null}
			</dl>
			<div className="flex flex-wrap gap-2">
				<Button
					className="max-md:h-11"
					disabled={testing || busy}
					onClick={onTest}
					size="sm"
					variant="outline"
				>
					{testing ? <Loader2 className="animate-spin" /> : <Send />}
					Send test
				</Button>
				<Button
					className="max-md:h-11"
					disabled={busy}
					onClick={changeUrl}
					size="sm"
					variant="outline"
				>
					<Pencil /> Change URL
				</Button>
				<Button
					className="max-md:h-11"
					disabled={busy}
					onClick={rotate}
					size="sm"
					variant="outline"
				>
					<KeyRound /> New secret
				</Button>
				<Button
					className="max-md:h-11"
					disabled={busy}
					onClick={remove}
					size="sm"
					variant="ghost"
				>
					<Trash2 /> Remove
				</Button>
			</div>
		</div>
	);
}

/** Send test, new secret and remove, each with its toast and fresh data. */
function useWebhookActions({
	onRemoved,
	onSecret,
}: {
	onRemoved: () => void;
	onSecret: (secret: string) => void;
}) {
	const queryClient = useQueryClient();
	// Its key is also the start of the deliveries' key.
	const refresh = useCallback(
		() => queryClient.invalidateQueries({ queryKey: queryKeys.accountWebhook }),
		[queryClient]
	);
	const store = useCallback(
		(webhook: AccountWebhookDto | null) =>
			queryClient.setQueryData<AccountWebhookResponse>(
				queryKeys.accountWebhook,
				{ webhook }
			),
		[queryClient]
	);
	const remove = useMutation({
		mutationFn: accountWebhookApi.remove,
		onError: (error) =>
			toast.error(`Could not remove the webhook: ${errorMessage(error)}`),
		onSettled: refresh,
		onSuccess: () => {
			store(null);
			toast.success("Webhook removed");
			onRemoved();
		},
	});
	const rotate = useMutation({
		mutationFn: accountWebhookApi.rotateSecret,
		onError: (error) =>
			toast.error(`Could not make a new secret: ${errorMessage(error)}`),
		onSettled: refresh,
		onSuccess: (result) => onSecret(result.signingSecret),
	});
	const test = useMutation({
		mutationFn: accountWebhookApi.test,
		onError: (error) =>
			toast.error(`Could not send the test: ${errorMessage(error)}`),
		onSettled: refresh,
		onSuccess: (result) => {
			if (result.ok) {
				toast.success("Test delivered");
			} else {
				toast.error(
					`The test failed: ${result.error ?? "your endpoint did not accept it"}`
				);
			}
		},
	});
	return { refresh, remove, rotate, store, test };
}

/** Account → Webhook (#107): one signed webhook for all servers you own. */
export function AccountWebhookView() {
	const titleRef = useRef<HTMLDivElement>(null);
	const [dialog, setDialog] = useState<OpenDialog>(null);
	const [secret, setSecret] = useState<string | null>(null);
	const query = useQuery({
		queryFn: accountWebhookApi.get,
		queryKey: queryKeys.accountWebhook,
		retry: (count, error) =>
			!(error instanceof ApiRequestError && error.status === 404) && count < 2,
	});
	// The button that had the focus goes away with the webhook.
	const focusTitle = useCallback(() => titleRef.current?.focus(), []);
	const { refresh, remove, rotate, store, test } = useWebhookActions({
		onRemoved: focusTitle,
		onSecret: setSecret,
	});
	const { mutate: sendRemove } = remove;
	const { mutate: sendRotate } = rotate;
	const { mutate: sendTest } = test;
	const { refetch } = query;

	const openUrl = useCallback(() => setDialog("url"), []);
	const closeDialog = useCallback(() => setDialog(null), []);
	const closeSecret = useCallback(() => setSecret(null), []);
	const onConfirmOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setDialog(null);
		}
	}, []);
	const onRemove = useCallback(() => sendRemove(), [sendRemove]);
	const onRotate = useCallback(() => sendRotate(), [sendRotate]);
	const onTest = useCallback(() => sendTest(), [sendTest]);
	const retry = useCallback(() => {
		refetch();
	}, [refetch]);
	const onSaved = useCallback(
		(result: SetAccountWebhookResponse) => {
			store(result.webhook);
			refresh();
			setDialog(null);
			if (result.signingSecret) {
				setSecret(result.signingSecret);
			} else {
				toast.success("Webhook URL saved");
			}
		},
		[refresh, store]
	);

	const webhook = query.data?.webhook ?? null;
	return (
		<div className="grid gap-10">
			<Card variant="plain">
				<CardHeader>
					<CardTitle className="outline-none" ref={titleRef} tabIndex={-1}>
						Webhook
					</CardTitle>
					<CardDescription>
						One signed webhook for the server and billing events of every server
						you own.{" "}
						{WEBHOOK_DOCS_URL ? (
							<a
								className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
								href={WEBHOOK_DOCS_URL}
							>
								<BookOpen className="size-3" /> How it works
							</a>
						) : null}
					</CardDescription>
				</CardHeader>
				<CardContent>
					{query.isError ? (
						<div className="grid justify-items-start gap-3">
							<p className="text-muted-foreground text-sm">
								Couldn't load your webhook: {errorMessage(query.error)}
							</p>
							<Button
								className="max-md:h-11"
								disabled={query.isFetching}
								onClick={retry}
								size="sm"
								variant="outline"
							>
								Try again
							</Button>
						</div>
					) : (
						<SkeletonOf
							data={query.data}
							id="account-webhook"
							label="Loading your webhook"
							sample={SAMPLE_ACCOUNT_WEBHOOK}
						>
							{(data) =>
								data.webhook ? (
									<WebhookDetails
										busy={remove.isPending || rotate.isPending}
										onOpen={setDialog}
										onTest={onTest}
										testing={test.isPending}
										webhook={data.webhook}
									/>
								) : (
									<NoWebhook onAdd={openUrl} />
								)
							}
						</SkeletonOf>
					)}
				</CardContent>
			</Card>
			{webhook ? <AccountWebhookDeliveries /> : null}
			{dialog === "url" ? (
				<WebhookUrlDialog
					isNew={!webhook}
					onClose={closeDialog}
					onSaved={onSaved}
				/>
			) : null}
			{secret ? (
				<SigningSecretDialog
					finalFocus={titleRef}
					onClose={closeSecret}
					secret={secret}
				/>
			) : null}
			<ConfirmDialog
				action="Make a new secret"
				description="The old secret stops working at once. Until your endpoint knows the new one, its signature check fails and deliveries are tried again later."
				onConfirm={onRotate}
				onOpenChange={onConfirmOpenChange}
				open={dialog === "rotate"}
				title="Make a new signing secret?"
			/>
			<ConfirmDialog
				action="Remove webhook"
				description="We stop sending events, and waiting deliveries are dropped. A new webhook gets a new secret."
				destructive
				onConfirm={onRemove}
				onOpenChange={onConfirmOpenChange}
				open={dialog === "remove"}
				title="Remove this webhook?"
			/>
		</div>
	);
}
