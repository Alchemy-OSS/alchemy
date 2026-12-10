"use client";

import { TURNSTILE_ACTIONS } from "@alchemy/shared/turnstile";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { MailWarning } from "lucide-react";

import { TurnstileWidget } from "@/components/turnstile-widget";

/** Extra checks on the last step of a trial draft: verified email and Turnstile (v4 F10). */
export function TrialChecks({
	emailVerified,
	siteKey,
	onToken,
	resetKey,
}: {
	emailVerified: boolean;
	siteKey: string | null;
	onToken: (token: string | null) => void;
	resetKey: number;
}) {
	return (
		<div className="mt-8 grid gap-4 pt-6">
			<h3 className="font-medium text-sm">Verification</h3>
			{emailVerified ? null : (
				<Alert>
					<MailWarning />
					<AlertTitle>Verify your email first</AlertTitle>
					<AlertDescription>
						Open the link we sent you, then come back to deploy.
					</AlertDescription>
				</Alert>
			)}
			{siteKey ? (
				<TurnstileWidget
					action={TURNSTILE_ACTIONS.createServer}
					onToken={onToken}
					resetKey={resetKey}
					siteKey={siteKey}
				/>
			) : null}
		</div>
	);
}
