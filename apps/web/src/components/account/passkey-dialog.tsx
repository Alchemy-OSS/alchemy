"use client";

import { PASSKEY_NAME_MAX } from "@alchemy/shared/account-security";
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
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";

import { DialogField, describedBy } from "./dialog-field";
import { useAsyncAction } from "./use-async-action";

/** What the form collects; null when that field is not asked for. */
export interface PasskeyFormValues {
	name: string | null;
	password: string | null;
}

interface PasskeyFormProps {
	/** Also asks for the account's password. */
	askPassword: boolean;
	confirmLabel: string;
	description: string;
	destructive?: boolean;
	/** The name to start from; null to ask for none. */
	initialName: string | null;
	onClose: () => void;
	onSubmit: (values: PasskeyFormValues) => Promise<void>;
	title: string;
}

type FieldName = "name" | "password";

function PasskeyForm({
	askPassword,
	confirmLabel,
	description,
	destructive = false,
	initialName,
	onClose,
	onSubmit,
	title,
}: PasskeyFormProps) {
	const id = useId();
	const [name, setName] = useState(initialName ?? "");
	const [password, setPassword] = useState("");
	const [invalid, setInvalid] = useState<FieldName>("name");
	const { error, pending, run, setError } = useAsyncAction();
	const asksName = initialName !== null;
	const onName = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	const onPassword = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setPassword(event.target.value),
		[]
	);
	const submit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const trimmed = name.trim();
			if (asksName && !trimmed) {
				setInvalid("name");
				setError("Give the passkey a name");
				return;
			}
			// What the server can still refuse is mostly about the password.
			setInvalid(askPassword ? "password" : "name");
			if (askPassword && !password) {
				setError("Enter your password");
				return;
			}
			const done = await run(() =>
				onSubmit({
					name: asksName ? trimmed : null,
					password: askPassword ? password : null,
				})
			);
			if (done) {
				onClose();
			}
		},
		[askPassword, asksName, name, onClose, onSubmit, password, run, setError]
	);
	const nameError = invalid === "name" ? error : null;
	const passwordError = invalid === "password" ? error : null;
	return (
		<form className="grid gap-4" noValidate onSubmit={submit}>
			<DialogHeader>
				<DialogTitle>{title}</DialogTitle>
				<DialogDescription>{description}</DialogDescription>
			</DialogHeader>
			{asksName ? (
				<DialogField
					error={nameError}
					hint="For example: MacBook, Work phone, YubiKey."
					id={`${id}-name`}
					label="Name"
				>
					<Input
						aria-describedby={describedBy(`${id}-name`, nameError, true)}
						aria-invalid={nameError ? true : undefined}
						autoComplete="off"
						autoFocus
						id={`${id}-name`}
						maxLength={PASSKEY_NAME_MAX}
						onChange={onName}
						value={name}
					/>
				</DialogField>
			) : null}
			{askPassword ? (
				<DialogField
					error={passwordError}
					id={`${id}-password`}
					label="Your password"
				>
					<Input
						aria-describedby={describedBy(`${id}-password`, passwordError)}
						aria-invalid={passwordError ? true : undefined}
						autoComplete="current-password"
						autoFocus={!asksName}
						id={`${id}-password`}
						onChange={onPassword}
						type="password"
						value={password}
					/>
				</DialogField>
			) : null}
			{error && !(asksName || askPassword) ? (
				<p className="text-destructive text-sm" role="alert">
					{error}
				</p>
			) : null}
			<DialogFooter>
				<Button onClick={onClose} type="button" variant="ghost">
					Cancel
				</Button>
				<Button
					disabled={pending}
					type="submit"
					variant={destructive ? "destructive" : "default"}
				>
					{pending ? <Loader2 className="animate-spin" /> : null}
					{confirmLabel}
				</Button>
			</DialogFooter>
		</form>
	);
}

/**
 * One dialog for adding, renaming and deleting a passkey: it asks for a
 * name, for the password, or for both, and closes when `onSubmit` is done.
 */
export function PasskeyDialog({
	open,
	...form
}: PasskeyFormProps & { open: boolean }) {
	const { onClose } = form;
	const onOpenChange = useCallback(
		(next: boolean) => {
			if (!next) {
				onClose();
			}
		},
		[onClose]
	);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<PasskeyForm {...form} />
			</DialogContent>
		</Dialog>
	);
}
