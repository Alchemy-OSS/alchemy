"use client";

import { PASSWORD_MIN_LENGTH } from "@alchemy/shared/account-security";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardDescription,
	CardFooter,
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
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { DialogField, describedBy } from "./dialog-field";
import { useAsyncAction } from "./use-async-action";

export interface ChangePasswordInput {
	currentPassword: string;
	newPassword: string;
	/** Sign out every other device (on by default). */
	revokeOtherSessions: boolean;
}

export interface PasswordSectionProps {
	onChangePassword: (input: ChangePasswordInput) => Promise<void>;
}

type FieldName = "confirm" | "current" | "next";

function PasswordInput({
	autoComplete,
	error,
	id,
	label,
	onChange,
	value,
}: {
	autoComplete: "current-password" | "new-password";
	error: string | null;
	id: string;
	label: string;
	onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
	value: string;
}) {
	return (
		<DialogField error={error} id={id} label={label}>
			<Input
				aria-describedby={describedBy(id, error)}
				aria-invalid={error ? true : undefined}
				autoComplete={autoComplete}
				id={id}
				onChange={onChange}
				type="password"
				value={value}
			/>
		</DialogField>
	);
}

/** The first problem with the form, or null. */
function validate(values: Record<FieldName, string>): {
	field: FieldName;
	message: string;
} | null {
	if (!values.current) {
		return { field: "current", message: "Enter your current password" };
	}
	if (values.next.length < PASSWORD_MIN_LENGTH) {
		return {
			field: "next",
			message: `Use at least ${PASSWORD_MIN_LENGTH} characters`,
		};
	}
	if (values.next !== values.confirm) {
		return { field: "confirm", message: "The passwords do not match" };
	}
	return null;
}

function ChangePasswordDialog({
	onChangePassword,
	onOpenChange,
	open,
}: PasswordSectionProps & {
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const id = useId();
	const [values, setValues] = useState<Record<FieldName, string>>({
		confirm: "",
		current: "",
		next: "",
	});
	const [invalid, setInvalid] = useState<FieldName | null>(null);
	const [signOutOthers, setSignOutOthers] = useState(true);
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
			const problem = validate(values);
			setInvalid(problem?.field ?? "current");
			if (problem) {
				setError(problem.message);
				return;
			}
			const done = await run(() =>
				onChangePassword({
					currentPassword: values.current,
					newPassword: values.next,
					revokeOtherSessions: signOutOthers,
				})
			);
			if (done) {
				toast.success("Password changed");
				setValues({ confirm: "", current: "", next: "" });
				onOpenChange(false);
			}
		},
		[onChangePassword, onOpenChange, run, setError, signOutOthers, values]
	);
	const cancel = useCallback(() => onOpenChange(false), [onOpenChange]);
	const onSignOutOthers = useCallback(
		(checked: boolean) => setSignOutOthers(checked),
		[]
	);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<form className="grid gap-4" noValidate onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>Change password</DialogTitle>
						<DialogDescription>
							We email you a notice after every password change.
						</DialogDescription>
					</DialogHeader>
					<PasswordInput
						autoComplete="current-password"
						error={errorFor("current")}
						id={`${id}-current`}
						label="Current password"
						onChange={field("current")}
						value={values.current}
					/>
					<PasswordInput
						autoComplete="new-password"
						error={errorFor("next")}
						id={`${id}-next`}
						label="New password"
						onChange={field("next")}
						value={values.next}
					/>
					<PasswordInput
						autoComplete="new-password"
						error={errorFor("confirm")}
						id={`${id}-confirm`}
						label="Repeat new password"
						onChange={field("confirm")}
						value={values.confirm}
					/>
					<div className="flex items-center gap-2">
						<Checkbox
							checked={signOutOthers}
							id={`${id}-others`}
							onCheckedChange={onSignOutOthers}
						/>
						<Label className="font-normal" htmlFor={`${id}-others`}>
							Sign out every other device
						</Label>
					</div>
					<DialogFooter>
						<Button onClick={cancel} type="button" variant="ghost">
							Cancel
						</Button>
						<Button disabled={pending} type="submit">
							{pending ? <Loader2 className="animate-spin" /> : null}
							Change password
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** Account → Security → Password: change it while signed in. */
export function PasswordSection({ onChangePassword }: PasswordSectionProps) {
	const [open, setOpen] = useState(false);
	const start = useCallback(() => setOpen(true), []);
	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Password</CardTitle>
				<CardDescription>
					Use a long password you do not use anywhere else.
				</CardDescription>
			</CardHeader>
			<CardFooter>
				<Button onClick={start} variant="outline">
					Change password
				</Button>
			</CardFooter>
			<ChangePasswordDialog
				onChangePassword={onChangePassword}
				onOpenChange={setOpen}
				open={open}
			/>
		</Card>
	);
}
