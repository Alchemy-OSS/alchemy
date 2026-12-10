"use client";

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
import { useCallback, useEffect, useId, useState } from "react";

import { DialogField, describedBy } from "./dialog-field";
import { useAsyncAction } from "./use-async-action";

export const PASSKEY_NAME_MAX = 64;

/**
 * Name a passkey: used to add one (the browser prompt follows the submit)
 * and to rename one. Closes itself when `onSubmit` resolves.
 */
export function PasskeyNameDialog({
	confirmLabel,
	description,
	initialName,
	onOpenChange,
	onSubmit,
	open,
	title,
}: {
	confirmLabel: string;
	description: string;
	initialName: string;
	onOpenChange: (open: boolean) => void;
	onSubmit: (name: string) => Promise<void>;
	open: boolean;
	title: string;
}) {
	const id = useId();
	const [name, setName] = useState(initialName);
	const { error, pending, reset, run, setError } = useAsyncAction();
	useEffect(() => {
		if (open) {
			setName(initialName);
			reset();
		}
	}, [initialName, open, reset]);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	const submit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const trimmed = name.trim();
			if (!trimmed) {
				setError("Give the passkey a name");
				return;
			}
			if (await run(() => onSubmit(trimmed))) {
				onOpenChange(false);
			}
		},
		[name, onOpenChange, onSubmit, run, setError]
	);
	const cancel = useCallback(() => onOpenChange(false), [onOpenChange]);

	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<form className="grid gap-4" noValidate onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
						<DialogDescription>{description}</DialogDescription>
					</DialogHeader>
					<DialogField
						error={error}
						hint="For example: MacBook, Work phone, YubiKey."
						id={id}
						label="Name"
					>
						<Input
							aria-describedby={describedBy(id, error, true)}
							aria-invalid={error ? true : undefined}
							autoComplete="off"
							autoFocus
							id={id}
							maxLength={PASSKEY_NAME_MAX}
							onChange={onChange}
							value={name}
						/>
					</DialogField>
					<DialogFooter>
						<Button onClick={cancel} type="button" variant="ghost">
							Cancel
						</Button>
						<Button disabled={pending} type="submit">
							{pending ? <Loader2 className="animate-spin" /> : null}
							{confirmLabel}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
