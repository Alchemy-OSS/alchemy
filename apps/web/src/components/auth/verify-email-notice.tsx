"use client";

import { Button } from "@alchemy/ui/components/button";
import type { Route } from "next";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useState } from "react";

import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-form";
import { writeSignedInHint } from "@/lib/signed-in-hint";
import {
	RESEND_COOLDOWN_SECONDS,
	resendErrorMessage,
} from "@/lib/verify-email";

import { FormError } from "../auth-field";
import {
	AUTH_BUTTON,
	AUTH_LINK,
	AUTH_QUIET_LINK,
	AuthShell,
} from "./auth-shell";

/** Seconds left before "Resend email" works again; counts down to 0. */
function useCooldown(initial: number) {
	const [left, setLeft] = useState(initial);
	useEffect(() => {
		if (left <= 0) {
			return;
		}
		const timer = window.setTimeout(() => setLeft((value) => value - 1), 1000);
		return () => window.clearTimeout(timer);
	}, [left]);
	return [left, setLeft] as const;
}

/**
 * "Check your email": shown after sign-up, after a repeat sign-up of an
 * unverified address, and when a sign-in is refused because the address is
 * not verified yet. A link has just been sent each time; "Resend email"
 * sends another (Better Auth answers the same for any address).
 */
export function VerifyEmailNotice({
	bubbles,
	callbackURL,
	description,
	email,
	onChangeEmail,
	signIn,
	steps,
}: {
	bubbles?: number;
	/** Where the verification link lands, signed in. */
	callbackURL: string;
	description: ReactNode;
	email: string;
	/** Back to the form to use another address. */
	onChangeEmail?: () => void;
	/** The sign-in page, or back to the sign-in form already on screen. */
	signIn: Route | (() => void);
	steps?: number;
}) {
	const [cooldown, setCooldown] = useCooldown(RESEND_COOLDOWN_SECONDS);
	const [sending, setSending] = useState(false);
	const [sentAgain, setSentAgain] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// The link signs in: its page then opens without a stop at the sign-in page.
	useEffect(() => writeSignedInHint(true), []);

	const onResend = useCallback(async () => {
		setSending(true);
		setError(null);
		const { error: failure } = await authClient.sendVerificationEmail({
			callbackURL,
			email,
		});
		setSending(false);
		if (failure) {
			setError(resendErrorMessage(failure.status) ?? authErrorMessage(failure));
			return;
		}
		setSentAgain(true);
		setCooldown(RESEND_COOLDOWN_SECONDS);
	}, [callbackURL, email, setCooldown]);

	let label = "Resend email";
	if (sending) {
		label = "Sending…";
	} else if (cooldown > 0) {
		label = `Resend email in ${cooldown}s`;
	}

	return (
		<AuthShell
			bubbles={bubbles}
			description={
				<>
					{description}{" "}
					<span className="break-all text-foreground">{email}</span>.
				</>
			}
			footer={
				<>
					{onChangeEmail ? (
						<p>
							<button
								className={AUTH_QUIET_LINK}
								onClick={onChangeEmail}
								type="button"
							>
								Use a different email
							</button>
						</p>
					) : null}
					<p>
						Already verified?{" "}
						{typeof signIn === "function" ? (
							<button className={AUTH_LINK} onClick={signIn} type="button">
								Sign in
							</button>
						) : (
							<Link className={AUTH_LINK} href={signIn}>
								Sign in
							</Link>
						)}
					</p>
				</>
			}
			happy
			steps={steps}
			title="Check your email"
		>
			<div className="space-y-4">
				<p className="text-muted-foreground text-sm">
					Open the link in the email to finish. You will be signed in
					automatically. Nothing there? Check your spam folder.
				</p>
				<p
					aria-live="polite"
					className="min-h-5 text-foreground text-sm"
					role="status"
				>
					{sentAgain ? "Sent. A new link is on its way." : null}
				</p>
				<FormError message={error} />
				<Button
					className={AUTH_BUTTON}
					disabled={sending || cooldown > 0}
					onClick={onResend}
					size="lg"
					type="button"
					variant="outline"
				>
					{label}
				</Button>
			</div>
		</AuthShell>
	);
}
