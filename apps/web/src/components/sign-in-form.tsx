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
import {
	isEmailNotVerified,
	LINK_FAILED_TEXT,
	verificationCallbackURL,
} from "@/lib/verify-email";
import {
	AUTH_BUTTON,
	AUTH_LINK,
	AUTH_QUIET_LINK,
	AuthShell,
} from "./auth/auth-shell";
import { PasskeySignInButton } from "./auth/passkey-sign-in-button";
import { VerifyEmailNotice } from "./auth/verify-email-notice";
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

function introText(continuing: boolean, linkFailed: boolean): string {
	if (linkFailed) {
		return LINK_FAILED_TEXT;
	}
	return continuing
		? "Sign in to continue."
		: "Sign in to manage your servers.";
}

/**
 * The sign-in page (`/login`). `continuing` is set when the visitor was sent
 * here from a page that needs an account, `linkFailed` when a verification
 * link that no longer works led here; `signUpHref` leads to the
 * create-account page and keeps the same destination.
 */
export default function SignInForm({
	continuing = false,
	linkFailed = false,
	redirectTo = routes.dashboard,
	signUpHref = routes.signup(),
}: {
	continuing?: boolean;
	linkFailed?: boolean;
	redirectTo?: Route;
	signUpHref?: Route;
}) {
	const router = useRouter();
	const { isPending } = authClient.useSession();
	/** Server-side failure shown inline above the submit button (v3 U6). */
	const [formError, setFormError] = useState<string | null>(null);
	/** Set when the address is not verified yet (the API sent a new link). */
	const [verifyEmail, setVerifyEmail] = useState<string | null>(null);

	const form = useForm({
		defaultValues: { email: "", password: "" },
		onSubmit: async ({ value }) => {
			await authClient.signIn.email(
				{
					// Where the link lands that an unverified address is mailed.
					callbackURL: verificationCallbackURL(
						window.location.origin,
						redirectTo
					),
					email: value.email,
					password: value.password,
				},
				{
					onError: (error) => {
						if (isEmailNotVerified(error.error)) {
							setVerifyEmail(value.email);
							return;
						}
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
	const onPasskeySignIn = useCallback(() => {
		router.push(redirectTo);
		toast.success("Signed in");
	}, [redirectTo, router]);
	const onBackToForm = useCallback(() => setVerifyEmail(null), []);

	if (verifyEmail) {
		return (
			<VerifyEmailNotice
				callbackURL={verificationCallbackURL(
					window.location.origin,
					redirectTo
				)}
				description="Your email is not verified yet. We sent a new verification link to"
				email={verifyEmail}
				signIn={onBackToForm}
			/>
		);
	}

	return (
		<AuthShell
			description={introText(continuing, linkFailed)}
			footer={
				<>
					<p>
						<Link className={AUTH_QUIET_LINK} href={routes.forgotPassword}>
							Forgot your password?
						</Link>
					</p>
					<p>
						New to Alchemy?{" "}
						<Link className={AUTH_LINK} href={signUpHref}>
							Create an account
						</Link>
					</p>
				</>
			}
			pending={isPending}
			textFirst
			title="Welcome back"
		>
			<form className="space-y-4" noValidate onSubmit={onSubmit}>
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
							className={AUTH_BUTTON}
							disabled={!canSubmit || isSubmitting}
							size="lg"
							type="submit"
						>
							{isSubmitting ? "Signing in…" : "Sign in"}
						</Button>
					)}
				</form.Subscribe>
				<PasskeySignInButton
					onError={setFormError}
					onSignedIn={onPasskeySignIn}
				/>
			</form>
		</AuthShell>
	);
}
