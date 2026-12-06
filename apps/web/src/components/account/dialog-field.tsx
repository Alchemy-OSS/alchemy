import { Label } from "@alchemy/ui/components/label";
import type { ReactNode } from "react";

/** Field + inline error, wired with `aria-describedby`. */
export function DialogField({
	id,
	label,
	error,
	children,
	hint,
}: {
	id: string;
	label: string;
	error: string | null;
	hint?: string;
	children: ReactNode;
}) {
	return (
		<div className="grid gap-2">
			<Label htmlFor={id}>{label}</Label>
			{children}
			{hint ? (
				<p className="text-muted-foreground text-xs" id={`${id}-hint`}>
					{hint}
				</p>
			) : null}
			{error ? (
				<p className="text-destructive text-xs" id={`${id}-error`} role="alert">
					{error}
				</p>
			) : null}
		</div>
	);
}

/** `aria-describedby` of a {@link DialogField}'s input. */
export function describedBy(id: string, error: string | null, hint?: boolean) {
	return (
		[hint ? `${id}-hint` : null, error ? `${id}-error` : null]
			.filter(Boolean)
			.join(" ") || undefined
	);
}
