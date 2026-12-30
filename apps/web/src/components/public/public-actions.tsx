"use client";

import { TURNSTILE_ACTIONS } from "@alchemy/shared/turnstile";
import { Button } from "@alchemy/ui/components/button";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { TurnstileWidget } from "@/components/turnstile-widget";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { wakeLinkApi } from "@/lib/wake-link";

/** Refresh the server-rendered page while the server is starting or waking. */
export function AutoRefresh({
	active,
	intervalMs,
}: {
	active: boolean;
	intervalMs: number;
}) {
	const router = useRouter();
	useEffect(() => {
		if (!active) {
			return;
		}
		const timer = window.setInterval(() => router.refresh(), intervalMs);
		return () => window.clearInterval(timer);
	}, [active, intervalMs, router]);
	return null;
}

/** A public status page (v4 F12), or the private wake link of a server (#49). */
type WakeTarget = { label: string } | { token: string };

const wakeTarget = (target: WakeTarget, turnstileToken?: string) =>
	"token" in target
		? wakeLinkApi.wake(target.token, turnstileToken)
		: api.public.wake(target.label, turnstileToken);

/** "Wake now" on a public page, behind Turnstile when configured. */
export function WakeNow({
	requiresTurnstile,
	siteKey,
	target,
}: {
	requiresTurnstile: boolean;
	siteKey: string | null;
	target: WakeTarget;
}) {
	const router = useRouter();
	const [token, setToken] = useState<string | null>(null);
	const [resetKey, setResetKey] = useState(0);
	const [pending, setPending] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const needsToken = requiresTurnstile && siteKey !== null;
	const wake = useCallback(async () => {
		setPending(true);
		try {
			const result = await wakeTarget(target, token ?? undefined);
			setMessage(result.message);
			if (result.status === "queued" || result.status === "already_waking") {
				router.refresh();
			}
		} catch (error) {
			setMessage(errorMessage(error, "Could not wake the server"));
		} finally {
			setPending(false);
			if (token) {
				// Turnstile tokens are single use: get a fresh one for a retry.
				setToken(null);
				setResetKey((key) => key + 1);
			}
		}
	}, [router, target, token]);
	if (requiresTurnstile && !siteKey) {
		// The API would refuse every press: no check can be shown (#169).
		return (
			<p className="text-[13px] text-muted-foreground">
				It cannot be woken from this page right now. Ask the owner.
			</p>
		);
	}
	return (
		<div className="grid gap-3">
			{needsToken && siteKey ? (
				<TurnstileWidget
					action={TURNSTILE_ACTIONS.publicWake}
					onToken={setToken}
					resetKey={resetKey}
					siteKey={siteKey}
				/>
			) : null}
			<Button
				className="w-fit"
				disabled={pending || (needsToken && !token)}
				onClick={wake}
			>
				{pending ? <Loader2 className="animate-spin" /> : null}
				Wake now
			</Button>
			<p
				aria-live="polite"
				className="min-h-4 text-[13px] text-muted-foreground"
			>
				{message}
			</p>
		</div>
	);
}
