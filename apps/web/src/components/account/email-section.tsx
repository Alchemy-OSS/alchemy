"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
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
import { Loader2, MailCheck } from "lucide-react";
import { useCallback, useId, useState } from "react";

import { DialogField, describedBy } from "./dialog-field";
import { useAsyncAction } from "./use-async-action";

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailSectionProps {
	currentEmail: string;
	emailVerified: boolean;
	/**
	 * Starts the change: a link goes to `newEmail` and a notice to the
	 * current address. The address changes once the link is opened.
	 */
	onChangeEmail: (newEmail: string) => Promise<void>;
}

function ChangeEmailDialog({
	currentEmail,
	onChangeEmail,
	onOpenChange,
	onSent,
	open,
}: {
	currentEmail: string;
	onChangeEmail: (newEmail: string) => Promise<void>;
	onOpenChange: (open: boolean) => void;
	onSent: (newEmail: string) => void;
	open: boolean;
}) {
	const id = useId();
	const [value, setValue] = useState("");
	const { error, pending, run, setError } = useAsyncAction();
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setValue(event.target.value),
		[]
	);
	const submit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const next = value.trim();
			if (!EMAIL_SHAPE.test(next)) {
				setError("Enter an email address");
				return;
			}
			if (next.toLowerCase() === currentEmail.toLowerCase()) {
				setError("That is already your email");
				return;
			}
			if (await run(() => onChangeEmail(next))) {
				onSent(next);
				setValue("");
			}
		},
		[currentEmail, onChangeEmail, onSent, run, setError, value]
	);
	const cancel = useCallback(() => onOpenChange(false), [onOpenChange]);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<form className="grid gap-4" noValidate onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>Change email</DialogTitle>
						<DialogDescription>
							We send a link to the new address. Your email changes once you
							open it, and we let your current address know.
						</DialogDescription>
					</DialogHeader>
					<DialogField error={error} id={id} label="New email">
						<Input
							aria-describedby={describedBy(id, error)}
							aria-invalid={error ? true : undefined}
							autoComplete="email"
							autoFocus
							id={id}
							inputMode="email"
							onChange={onChange}
							type="email"
							value={value}
						/>
					</DialogField>
					<DialogFooter>
						<Button onClick={cancel} type="button" variant="ghost">
							Cancel
						</Button>
						<Button disabled={pending} type="submit">
							{pending ? <Loader2 className="animate-spin" /> : null}
							Send link
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** Account → Security → Email: see the address, change it with a link. */
export function EmailSection({
	currentEmail,
	emailVerified,
	onChangeEmail,
}: EmailSectionProps) {
	const [open, setOpen] = useState(false);
	const [pendingEmail, setPendingEmail] = useState<string | null>(null);
	const start = useCallback(() => setOpen(true), []);
	const onSent = useCallback((next: string) => {
		setPendingEmail(next);
		setOpen(false);
	}, []);
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Email</CardTitle>
				<CardDescription>
					Where we send sign-in links, security notices and receipts.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid gap-3">
				<p className="text-sm">
					<span className="break-all">{currentEmail}</span>
					<span className="text-muted-foreground">
						{" · "}
						{emailVerified ? "Verified" : "Not verified"}
					</span>
				</p>
				{pendingEmail ? (
					<p className="flex items-start gap-2 text-muted-foreground text-sm">
						<MailCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
						<span>
							Check <span className="text-foreground">{pendingEmail}</span> for
							a link. Your email changes once you open it.
						</span>
					</p>
				) : null}
			</CardContent>
			<CardFooter>
				<Button onClick={start} variant="outline">
					Change email
				</Button>
			</CardFooter>
			<ChangeEmailDialog
				currentEmail={currentEmail}
				onChangeEmail={onChangeEmail}
				onOpenChange={setOpen}
				onSent={onSent}
				open={open}
			/>
		</Card>
	);
}
