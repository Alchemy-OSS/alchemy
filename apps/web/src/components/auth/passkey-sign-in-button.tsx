"use client";

import { Button } from "@alchemy/ui/components/button";
import { KeyRound } from "lucide-react";
import { useCallback, useState } from "react";

import { passkeySignInMessage } from "@/components/account/passkey-errors";
import { usePasskeysSupported } from "@/components/account/use-passkeys";
import { authClient } from "@/lib/auth-client";

import { AUTH_BUTTON } from "./auth-shell";

/**
 * Sign in with a passkey: the browser lists the ones it has, so no address
 * is asked for. Hidden in a browser without passkeys.
 */
export function PasskeySignInButton({
	onError,
	onSignedIn,
}: {
	/** Null when a new try starts. */
	onError: (message: string | null) => void;
	onSignedIn: () => void;
}) {
	const supported = usePasskeysSupported();
	const [pending, setPending] = useState(false);
	const signIn = useCallback(async () => {
		setPending(true);
		onError(null);
		const { error } = await authClient.signIn.passkey();
		setPending(false);
		if (error) {
			onError(passkeySignInMessage(error));
			return;
		}
		onSignedIn();
	}, [onError, onSignedIn]);
	return supported ? (
		<Button
			className={AUTH_BUTTON}
			disabled={pending}
			onClick={signIn}
			size="lg"
			type="button"
			variant="outline"
		>
			<KeyRound />
			{pending ? "Waiting for your passkey…" : "Sign in with a passkey"}
		</Button>
	) : null;
}
