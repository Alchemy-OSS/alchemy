"use client";

import type { SetAccountWebhookResponse } from "@alchemy/shared/account-webhook";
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
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Input } from "@alchemy/ui/components/input";
import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";

import { accountWebhookUrlProblem } from "@/lib/account-webhook";
import { accountWebhookApi } from "@/lib/api-account-webhook";
import { errorMessage } from "@/lib/errors";

import { DialogField, describedBy } from "./dialog-field";

/** Set the webhook's URL, or change it. Mounted only while open. */
export function WebhookUrlDialog({
	isNew,
	onClose,
	onSaved,
}: {
	/** No webhook yet: saving makes one, with a secret. */
	isNew: boolean;
	onClose: () => void;
	onSaved: (result: SetAccountWebhookResponse) => void;
}) {
	const id = useId();
	const [url, setUrl] = useState("");
	const [error, setError] = useState<string | null>(null);
	const { isPending, mutate } = useMutation({
		mutationFn: accountWebhookApi.set,
		onError: (failure) => setError(errorMessage(failure)),
		onSuccess: onSaved,
	});
	// Open until the answer is there: it can carry the secret.
	const close = useCallback(() => {
		if (!isPending) {
			onClose();
		}
	}, [isPending, onClose]);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				close();
			}
		},
		[close]
	);
	const onUrl = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
		setUrl(event.target.value);
		setError(null);
	}, []);
	const submit = useCallback(
		(event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (isPending) {
				return;
			}
			const problem = accountWebhookUrlProblem(url);
			setError(problem);
			if (!problem) {
				mutate({ url: url.trim() });
			}
		},
		[isPending, mutate, url]
	);
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<form className="grid gap-4" noValidate onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>
							{isNew ? "Add webhook" : "Change webhook URL"}
						</DialogTitle>
						<DialogDescription>
							{isNew
								? "We send a signed request to this URL for every event. You get the signing secret in the next step."
								: "Your signing secret stays the same. Waiting deliveries go to the new URL."}
						</DialogDescription>
					</DialogHeader>
					<DialogField
						error={error}
						hint="A public https URL. Private addresses are refused."
						id={id}
						label={isNew ? "URL" : "New URL"}
					>
						<Input
							aria-describedby={describedBy(id, error, true)}
							aria-invalid={error ? true : undefined}
							autoComplete="off"
							autoFocus
							className="max-md:h-11"
							id={id}
							inputMode="url"
							onChange={onUrl}
							placeholder="https://example.com/hooks/alchemy"
							type="url"
							value={url}
						/>
					</DialogField>
					<DialogFooter>
						<Button
							className="max-md:h-11"
							disabled={isPending}
							onClick={close}
							type="button"
							variant="ghost"
						>
							Cancel
						</Button>
						<Button className="max-md:h-11" disabled={isPending} type="submit">
							{isPending ? <Loader2 className="animate-spin" /> : null}
							{isNew ? "Add webhook" : "Save URL"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** Asks before an action that breaks what listens to the webhook now. */
export function ConfirmDialog({
	action,
	description,
	destructive,
	onConfirm,
	onOpenChange,
	open,
	title,
}: {
	action: string;
	description: string;
	destructive?: boolean;
	onConfirm: () => void;
	onOpenChange: (open: boolean) => void;
	open: boolean;
	title: string;
}) {
	// Only the first click counts: a dialog stays clickable while it closes.
	const confirm = useCallback(() => {
		if (open) {
			onOpenChange(false);
			onConfirm();
		}
	}, [onConfirm, onOpenChange, open]);
	return (
		<AlertDialog onOpenChange={onOpenChange} open={open}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel className="max-md:h-11">Cancel</AlertDialogCancel>
					<AlertDialogAction
						className="max-md:h-11"
						onClick={confirm}
						variant={destructive ? "destructive" : "default"}
					>
						{action}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
