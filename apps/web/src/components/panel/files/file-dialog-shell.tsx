"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Label } from "@alchemy/ui/components/label";
import { Loader2 } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";

export interface DialogProps {
	dir: string;
	onClose: () => void;
	serverId: string;
}

export function DialogShell({
	title,
	description,
	children,
	submitLabel,
	submitting,
	disabled,
	onSubmit,
	onClose,
	destructive,
}: {
	title: string;
	description?: ReactNode;
	children: ReactNode;
	submitLabel: string;
	submitting: boolean;
	disabled?: boolean;
	onSubmit: () => void;
	onClose: () => void;
	destructive?: boolean;
}) {
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!(open || submitting)) {
				onClose();
			}
		},
		[onClose, submitting]
	);
	const handleSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			if (!(disabled || submitting)) {
				onSubmit();
			}
		},
		[disabled, onSubmit, submitting]
	);
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent className="sm:max-w-md">
				<form className="grid gap-4" onSubmit={handleSubmit}>
					<DialogHeader>
						<DialogTitle>{title}</DialogTitle>
						{description ? (
							<DialogDescription>{description}</DialogDescription>
						) : null}
					</DialogHeader>
					{children}
					<DialogFooter>
						<DialogClose
							disabled={submitting}
							render={<Button type="button" variant="outline" />}
						>
							Cancel
						</DialogClose>
						<Button
							disabled={disabled || submitting}
							type="submit"
							variant={destructive ? "destructive" : "default"}
						>
							{submitting ? <Loader2 className="animate-spin" /> : null}
							{submitLabel}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

export function Field({
	label,
	error,
	hint,
	children,
	id,
}: {
	label: string;
	error?: string | null;
	hint?: ReactNode;
	children: ReactNode;
	id: string;
}) {
	return (
		<div className="grid gap-1.5">
			<Label htmlFor={id}>{label}</Label>
			{children}
			{error ? <p className="text-destructive text-xs">{error}</p> : null}
			{!error && hint ? (
				<p className="text-muted-foreground text-xs">{hint}</p>
			) : null}
		</div>
	);
}

export function useSubmit(action: () => Promise<boolean>, onClose: () => void) {
	const [submitting, setSubmitting] = useState(false);
	const submit = useCallback(async () => {
		setSubmitting(true);
		const ok = await action();
		setSubmitting(false);
		if (ok) {
			onClose();
		}
	}, [action, onClose]);
	return { submit, submitting };
}

export function useTextInput(initial: string) {
	const [value, setValue] = useState(initial);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setValue(event.target.value),
		[]
	);
	return { onChange, setValue, value };
}
