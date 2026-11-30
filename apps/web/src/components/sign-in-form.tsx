"use client";

import { Button } from "@alchemy/ui/components/button";
import { useForm } from "@tanstack/react-form";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { needsTwoFactor, twoFactorPath } from "@/lib/account-security";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage, firstInvalidField } from "@/lib/auth-form";
import { routes } from "@/lib/routes";

import { AUTH_LINK, AuthShell } from "./auth/auth-shell";
import { AuthField, FormError } from "./auth-field";

const submitSelector = (state: {
	canSubmit: boolean;
	isSubmitting: boolean;
}) => ({
	canSubmit: state.canSubmit,
	isSubmitting: state.isSubmitting,
});

const FIELD_ORDER = ["email", "password"] as const;

const schema = z.object({
	email: z.email("Invalid email address"),
	password: z.string().min(8, "Password must be at least 8 characters"),
});

const FORGOT_LINK =
	"rounded-sm text-[13px] text-muted-foreground leading-none outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The sign-in page (`/login`). `continuing` is set when the visitor was sent
 * here from a page that needs an account; `signUpHref` leads to the
 * create-account page and keeps the same destination.
 */
export default function SignInForm({
	continuing = false,
	redirectTo = routes.dashboard,
	signUpHref = routes.signup(),
}: {
	continuing?: boolean;
	redirectTo?: Route;
	signUpHref?: Route;
}) {
	const router = useRouter();
	const { isPending } = authClient.useSession();
	/** Server-side failure shown inline above the submit button (v3 U6). */
	const [formError, setFormError] = useState<string | null>(null);

	const form = useForm({
		defaultValues: { email: "", password: "" },
		onSubmit: async ({ value }) => {
			await authClient.signIn.email(
				{ email: value.email, password: value.password },
				{
					onError: (error) => {
						setFormError(authErrorMessage(error.error));
					},
					onSuccess: (context) => {
						// v6 L8: accounts with 2FA get a challenge instead of a session.
						if (needsTwoFactor(context.data)) {
							router.push(twoFactorPath(redirectTo));
							return;
						}
						router.push(redirectTo);
						toast.success("Signed in");
					},
				}
			);
		},
		validators: { onSubmit: schema },
	});

	const onSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			event.stopPropagation();
			setFormError(null);
			await form.handleSubmit();
			// Move focus to the first field that failed validation.
			const invalid = firstInvalidField(FIELD_ORDER, form.state.fieldMeta);
			if (invalid) {
				document.getElementById(invalid)?.focus();
			}
		},
		[form]
	);

	return (
		<AuthShell
			description={
				continuing ? "Sign in to continue." : "Sign in to manage your servers."
			}
			footer={
				<>
					New to Alchemy?{" "}
					<Link className={AUTH_LINK} href={signUpHref}>
						Create an account
					</Link>
				</>
			}
			pending={isPending}
			title="Welcome back"
		>
			<form className="space-y-5" noValidate onSubmit={onSubmit}>
				<form.Field name="email">
					{(field) => (
						<AuthField
							autoComplete="email"
							field={field}
							label="Email"
							type="email"
						/>
					)}
				</form.Field>
				<form.Field name="password">
					{(field) => (
						<AuthField
							action={
								<Link className={FORGOT_LINK} href={routes.forgotPassword}>
									Forgot password?
								</Link>
							}
							autoComplete="current-password"
							field={field}
							label="Password"
							type="password"
						/>
					)}
				</form.Field>
				<FormError message={formError} />
				<form.Subscribe selector={submitSelector}>
					{({ canSubmit, isSubmitting }) => (
						<Button
							className="w-full"
							disabled={!canSubmit || isSubmitting}
							size="lg"
							type="submit"
						>
							{isSubmitting ? "Signing in…" : "Sign in"}
						</Button>
					)}
				</form.Subscribe>
			</form>
		</AuthShell>
	);
}
