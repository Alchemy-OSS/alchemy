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

export interface ChangeEmailInput {
	newEmail: string;
	/** The account's current password, which confirms the change. */
	password: string;
}

/** Why the address cannot be changed right now. */
export type EmailChangeBlock = "no-mail" | "no-password";

export interface EmailSectionProps {
	/** Set when a change could not be completed: no button is shown then. */
	blocked?: EmailChangeBlock | null;
	currentEmail: string;
	emailVerified: boolean;
	/**
	 * Starts the change: a notice goes to the current address and a link to
	 * `newEmail`. The address changes once the link is opened.
	 */
	onChangeEmail: (input: ChangeEmailInput) => Promise<void>;
}

const BLOCK_COPY: Record<EmailChangeBlock, string> = {
	"no-mail":
		"This site can't send email right now, so your address can't be changed.",
	"no-password":
		"Set a password first. You need it to confirm a new email address.",
};

type FieldName = "email" | "password";

/** The first problem with the form, or null. */
function validate(
	values: Record<FieldName, string>,
	currentEmail: string
): { field: FieldName; message: string } | null {
	const next = values.email.trim();
	if (!EMAIL_SHAPE.test(next)) {
		return { field: "email", message: "Enter an email address" };
	}
	if (next.toLowerCase() === currentEmail.toLowerCase()) {
		return { field: "email", message: "That is already your email" };
	}
	if (!values.password) {
		return { field: "password", message: "Enter your password" };
	}
	return null;
}

function ChangeEmailForm({
	currentEmail,
	onCancel,
	onChangeEmail,
	onSent,
}: {
	currentEmail: string;
	onCancel: () => void;
	onChangeEmail: EmailSectionProps["onChangeEmail"];
	onSent: (newEmail: string) => void;
}) {
	const id = useId();
	const [values, setValues] = useState<Record<FieldName, string>>({
		email: "",
		password: "",
	});
	const [invalid, setInvalid] = useState<FieldName>("email");
	const { error, pending, run, setError } = useAsyncAction();
	const field = useCallback(
		(name: FieldName) => (event: React.ChangeEvent<HTMLInputElement>) =>
			setValues((previous) => ({ ...previous, [name]: event.target.value })),
		[]
	);
	const errorFor = (name: FieldName) => (invalid === name ? error : null);
	const submit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const problem = validate(values, currentEmail);
			// What the server can still refuse is about the password.
			setInvalid(problem?.field ?? "password");
			if (problem) {
				setError(problem.message);
				return;
			}
			const newEmail = values.email.trim();
			if (
				await run(() => onChangeEmail({ newEmail, password: values.password }))
			) {
				onSent(newEmail);
			}
		},
		[currentEmail, onChangeEmail, onSent, run, setError, values]
	);
	return (
		<form className="grid gap-4" noValidate onSubmit={submit}>
			<DialogHeader>
				<DialogTitle>Change email</DialogTitle>
				<DialogDescription>
					We send a link to the new address and let your current one know. Your
					email changes once you open the link.
				</DialogDescription>
			</DialogHeader>
			<DialogField
				error={errorFor("email")}
				id={`${id}-email`}
				label="New email"
			>
				<Input
					aria-describedby={describedBy(`${id}-email`, errorFor("email"))}
					aria-invalid={errorFor("email") ? true : undefined}
					autoComplete="email"
					autoFocus
					id={`${id}-email`}
					inputMode="email"
					onChange={field("email")}
					type="email"
					value={values.email}
				/>
			</DialogField>
			<DialogField
				error={errorFor("password")}
				id={`${id}-password`}
				label="Your password"
			>
				<Input
					aria-describedby={describedBy(`${id}-password`, errorFor("password"))}
					aria-invalid={errorFor("password") ? true : undefined}
					autoComplete="current-password"
					id={`${id}-password`}
					onChange={field("password")}
					type="password"
					value={values.password}
				/>
			</DialogField>
			<DialogFooter>
				<Button onClick={onCancel} type="button" variant="ghost">
					Cancel
				</Button>
				<Button disabled={pending} type="submit">
					{pending ? <Loader2 className="animate-spin" /> : null}
					Send link
				</Button>
			</DialogFooter>
		</form>
	);
}

/** Account → Security → Email: see the address, change it with a link. */
export function EmailSection({
	blocked = null,
	currentEmail,
	emailVerified,
	onChangeEmail,
}: EmailSectionProps) {
	const [open, setOpen] = useState(false);
	const [pendingEmail, setPendingEmail] = useState<string | null>(null);
	const start = useCallback(() => setOpen(true), []);
	const close = useCallback(() => setOpen(false), []);
	const onSent = useCallback((next: string) => {
		setPendingEmail(next);
		setOpen(false);
	}, []);
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Email</CardTitle>
				<CardDescription>
					You sign in with it. Security notices and receipts go there too.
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
					<p
						className="flex items-start gap-2 text-muted-foreground text-sm"
						role="status"
					>
						<MailCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
						<span>
							Check <span className="text-foreground">{pendingEmail}</span> for
							a link. It works for an hour. Nothing there? The address may
							already have an account.
						</span>
					</p>
				) : null}
				{blocked ? (
					<p className="text-muted-foreground text-sm">{BLOCK_COPY[blocked]}</p>
				) : null}
			</CardContent>
			{blocked ? null : (
				<CardFooter>
					<Button onClick={start} variant="outline">
						Change email
					</Button>
				</CardFooter>
			)}
			<Dialog onOpenChange={setOpen} open={open}>
				<DialogContent>
					<ChangeEmailForm
						currentEmail={currentEmail}
						onCancel={close}
						onChangeEmail={onChangeEmail}
						onSent={onSent}
					/>
				</DialogContent>
			</Dialog>
		</Card>
	);
}
