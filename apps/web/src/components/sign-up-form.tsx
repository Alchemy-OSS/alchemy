"use client";

import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { type AnyFieldApi, useForm } from "@tanstack/react-form";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import z from "zod";

import { signUpConsentFields } from "@/lib/account-data";
import { authClient } from "@/lib/auth-client";
import { firstInvalidField } from "@/lib/auth-form";
import {
	SIGN_UP_STEPS,
	type SignUpValues,
	signUpProgress,
} from "@/lib/auth-slime";
import { READY_IN } from "@/lib/copy";
import { routes } from "@/lib/routes";
import { signUpFailureText } from "@/lib/sign-up-failure";
import { verificationCallbackURL } from "@/lib/verify-email";

import { AUTH_BUTTON, AUTH_LINK, AuthShell } from "./auth/auth-shell";
import { VerifyEmailNotice } from "./auth/verify-email-notice";
import { AuthField, FormError } from "./auth-field";

const submitSelector = (state: {
	canSubmit: boolean;
	isSubmitting: boolean;
}) => ({
	canSubmit: state.canSubmit,
	isSubmitting: state.isSubmitting,
});

/** Finished steps of the form: one bubble each above the slime. */
const progressSelector = (state: { values: SignUpValues }) =>
	signUpProgress(state.values);

const FIELD_ORDER = ["name", "email", "password", "acceptTerms"] as const;

const schema = z.object({
	acceptTerms: z.boolean().refine((value) => value, {
		message: "Accept the Terms of Service and Privacy Policy to continue",
	}),
	email: z.email("Invalid email address"),
	name: z.string().min(2, "Name must be at least 2 characters"),
	password: z.string().min(8, "Password must be at least 8 characters"),
});

const LEGAL_LINK =
	"underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Required consent checkbox (v5 B6); the version is sent with the sign-up. */
function ConsentField({ field }: { field: AnyFieldApi }) {
	const onCheckedChange = useCallback(
		(checked: boolean) => field.handleChange(checked),
		[field]
	);
	const errors = (
		field.state.meta.errors as ({ message?: string } | undefined)[]
	)
		.map((error) => error?.message)
		.filter((message): message is string => Boolean(message));
	const errorId = `${field.name}-error`;
	return (
		<div className="grid gap-1.5">
			<div className="flex items-start gap-2.5">
				<Checkbox
					aria-describedby={errors.length ? errorId : undefined}
					aria-invalid={errors.length ? true : undefined}
					aria-required
					checked={field.state.value as boolean}
					className="mt-0.5"
					id={field.name}
					name={field.name}
					onCheckedChange={onCheckedChange}
				/>
				<label
					className="text-[13px] text-muted-foreground leading-relaxed"
					htmlFor={field.name}
				>
					I agree to the{" "}
					<Link
						className={LEGAL_LINK}
						href={routes.legal("terms")}
						rel="noopener"
						target="_blank"
					>
						Terms of Service
					</Link>{" "}
					and{" "}
					<Link
						className={LEGAL_LINK}
						href={routes.legal("acceptable-use")}
						rel="noopener"
						target="_blank"
					>
						Acceptable Use Policy
					</Link>
					, and I have read the{" "}
					<Link
						className={LEGAL_LINK}
						href={routes.legal("privacy")}
						rel="noopener"
						target="_blank"
					>
						Privacy Policy
					</Link>
					.
				</label>
			</div>
			{errors.length ? (
				<p className="text-destructive text-xs" id={errorId}>
					{errors.join(". ")}
				</p>
			) : null}
		</div>
	);
}

/**
 * The create-account page (`/signup`). `signInHref` leads to the sign-in page
 * and keeps the same destination. `checking` holds the form while the
 * catalog says whether sign-ups are open.
 */
export default function SignUpForm({
	checking = false,
	redirectTo = routes.dashboard,
	signInHref = routes.login(),
}: {
	checking?: boolean;
	redirectTo?: Route;
	signInHref?: Route;
}) {
	const router = useRouter();
	const { isPending } = authClient.useSession();
	/** Server-side failure shown under the submit button (v3 U6). */
	const [formError, setFormError] = useState<string | null>(null);
	/** Set when the API requires email verification before the first sign-in. */
	const [verifyEmail, setVerifyEmail] = useState<string | null>(null);

	const form = useForm({
		defaultValues: { acceptTerms: false, email: "", name: "", password: "" },
		onSubmit: async ({ value }) => {
			// No answer at all (offline, or an edge page without CORS headers)
			// makes the client throw: the form says so instead of going quiet.
			await authClient.signUp
				.email(
					{
						// Where the verification link lands (signed in) when verification is on.
						callbackURL: verificationCallbackURL(
							window.location.origin,
							redirectTo
						),
						email: value.email,
						name: value.name,
						password: value.password,
						// v5 B6: the API stores the accepted legal version and time.
						...signUpConsentFields(),
					},
					{
						onError: (error) => {
							setFormError(signUpFailureText(error.error));
						},
						onSuccess: (context) => {
							const data = context.data as { token?: string | null } | null;
							if (!data?.token) {
								// No session yet: the address must be verified first. A
								// repeat sign-up of an unverified address lands here too,
								// and the API sends that address a new link.
								setVerifyEmail(value.email);
								return;
							}
							router.push(redirectTo);
							toast.success("Account created");
						},
					}
				)
				.catch(() => setFormError(signUpFailureText(null)));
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
	const onChangeEmail = useCallback(() => setVerifyEmail(null), []);

	if (verifyEmail) {
		return (
			<VerifyEmailNotice
				bubbles={SIGN_UP_STEPS}
				callbackURL={verificationCallbackURL(
					window.location.origin,
					redirectTo
				)}
				description="We sent a verification link to"
				email={verifyEmail}
				onChangeEmail={onChangeEmail}
				signIn={signInHref}
				steps={SIGN_UP_STEPS}
			/>
		);
	}

	return (
		<form.Subscribe selector={progressSelector}>
			{(progress) => (
				<AuthShell
					bubbles={progress}
					description={`Deploy your first game server in ${READY_IN}.`}
					footer={
						<>
							Already have an account?{" "}
							<Link className={AUTH_LINK} href={signInHref}>
								Sign in
							</Link>
						</>
					}
					pending={isPending || checking}
					steps={SIGN_UP_STEPS}
					title="Create your account"
				>
					<form className="space-y-5" noValidate onSubmit={onSubmit}>
						<form.Field name="name">
							{(field) => (
								<AuthField autoComplete="name" field={field} label="Name" />
							)}
						</form.Field>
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
									autoComplete="new-password"
									field={field}
									hint="At least 8 characters."
									label="Password"
									type="password"
								/>
							)}
						</form.Field>
						<form.Field name="acceptTerms">
							{(field) => <ConsentField field={field} />}
						</form.Field>
						<form.Subscribe selector={submitSelector}>
							{({ canSubmit, isSubmitting }) => (
								<Button
									className={AUTH_BUTTON}
									disabled={!canSubmit || isSubmitting}
									size="lg"
									type="submit"
								>
									{isSubmitting ? "Creating account…" : "Create account"}
								</Button>
							)}
						</form.Subscribe>
						<FormError message={formError} />
					</form>
				</AuthShell>
			)}
		</form.Subscribe>
	);
}
