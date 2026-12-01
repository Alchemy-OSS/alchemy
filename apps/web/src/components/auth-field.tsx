"use client";

import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { cn } from "@alchemy/ui/lib/utils";
import type { AnyFieldApi } from "@tanstack/react-form";
import { Eye, EyeOff } from "lucide-react";
import { useCallback, useState } from "react";

/**
 * The large fields of the auth pages, the same height as their buttons
 * (AUTH_BUTTON in ./auth/auth-shell.tsx), as on ryuhq.com.
 */
const AUTH_INPUT =
	"h-14 rounded-[20px] px-5 text-[15px] placeholder:text-muted-foreground md:text-[15px]";

/** One-time codes: large spaced digits; the placeholder keeps normal text. */
const CODE_INPUT =
	"text-center font-medium text-xl tracking-[0.35em] placeholder:font-normal placeholder:text-[15px] placeholder:tracking-normal md:text-xl";

/**
 * Text input bound to a TanStack Form field, with accessible error output,
 * an optional hint (both wired to `aria-describedby`) and a show/hide
 * toggle for passwords (v3 U6). No label on screen: the label is the
 * placeholder, and stays the field's name for screen readers.
 */
export function AuthField({
	field,
	label,
	type = "text",
	autoComplete,
	hint,
	inputMode,
	autoFocus,
	disabled,
	action,
	code = false,
}: {
	field: AnyFieldApi;
	label: string;
	type?: "text" | "email" | "password";
	autoComplete?: string;
	hint?: string;
	/** v6: `numeric` for one-time codes. */
	inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
	autoFocus?: boolean;
	disabled?: boolean;
	/** A link under the field, at its end. */
	action?: React.ReactNode;
	/** A one-time code: large spaced digits. */
	code?: boolean;
}) {
	const [revealed, setRevealed] = useState(false);
	const toggleReveal = useCallback(() => setRevealed((value) => !value), []);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			field.handleChange(event.target.value),
		[field]
	);
	const errors = (
		field.state.meta.errors as ({ message?: string } | undefined)[]
	)
		.map((error) => error?.message)
		.filter((message): message is string => Boolean(message));
	const errorId = `${field.name}-error`;
	const hintId = `${field.name}-hint`;
	const describedBy =
		[hint ? hintId : null, errors.length ? errorId : null]
			.filter(Boolean)
			.join(" ") || undefined;
	const isPassword = type === "password";

	return (
		<div className="space-y-2">
			<Label className="sr-only" htmlFor={field.name}>
				{label}
			</Label>
			<div className="relative">
				<Input
					aria-describedby={describedBy}
					aria-invalid={errors.length ? true : undefined}
					autoComplete={autoComplete}
					autoFocus={autoFocus}
					className={cn(
						AUTH_INPUT,
						code ? CODE_INPUT : null,
						isPassword ? "pr-14" : null
					)}
					disabled={disabled}
					id={field.name}
					inputMode={inputMode}
					name={field.name}
					onBlur={field.handleBlur}
					onChange={onChange}
					placeholder={label}
					type={isPassword && revealed ? "text" : type}
					value={field.state.value as string}
				/>
				{isPassword ? (
					<button
						aria-controls={field.name}
						aria-label={revealed ? "Hide password" : "Show password"}
						aria-pressed={revealed}
						className="absolute inset-y-0 right-2 my-auto flex size-10 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
						onClick={toggleReveal}
						type="button"
					>
						{revealed ? (
							<EyeOff aria-hidden className="size-4" />
						) : (
							<Eye aria-hidden className="size-4" />
						)}
					</button>
				) : null}
			</div>
			{hint ? (
				<p className="px-5 text-[13px] text-muted-foreground" id={hintId}>
					{hint}
				</p>
			) : null}
			{errors.length ? (
				<p className="px-5 text-[13px] text-destructive" id={errorId}>
					{errors.join(". ")}
				</p>
			) : null}
			{action ? <div className="flex justify-end px-1">{action}</div> : null}
		</div>
	);
}

/** Form-level error (wrong password, taken email…) announced as an alert. */
export function FormError({ message }: { message: string | null }) {
	if (!message) {
		return null;
	}
	return (
		<div
			className="rounded-[20px] bg-destructive/10 px-5 py-3 text-destructive text-sm"
			role="alert"
		>
			{message}
		</div>
	);
}
