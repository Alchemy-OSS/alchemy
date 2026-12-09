"use client";

import { TWO_FACTOR_ISSUER } from "@alchemy/shared/account-security";
import { Button } from "@alchemy/ui/components/button";
import {
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import {
	formatTotpSecret,
	parseTwoFactorCode,
	totpSecretFromUri,
} from "@/lib/account-security";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-form";
import { qrSvg } from "@/lib/qr";

type PasswordAction = "disable" | "enable" | "regenerate";

export type Flow =
	| { step: "closed" }
	| { action: PasswordAction; step: "password" }
	| { backupCodes: string[]; step: "scan"; totpURI: string }
	| { backupCodes: string[]; reason: "enabled" | "regenerated"; step: "codes" };

const PASSWORD_COPY: Record<
	PasswordAction,
	{ confirm: string; description: string; title: string }
> = {
	disable: {
		confirm: "Turn off",
		description:
			"Signing in will only need your password. Your backup codes stop working.",
		title: "Turn off two-factor authentication?",
	},
	enable: {
		confirm: "Continue",
		description:
			"Confirm your password to set up an authenticator app such as 1Password, Google Authenticator or Authy.",
		title: "Turn on two-factor authentication",
	},
	regenerate: {
		confirm: "Generate new codes",
		description:
			"Your current backup codes stop working and you get a new set.",
		title: "Generate new backup codes?",
	},
};

/** Field + inline error, wired with `aria-describedby`. */
function DialogField({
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
	children: React.ReactNode;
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

function describedBy(id: string, error: string | null, hint?: boolean) {
	return (
		[hint ? `${id}-hint` : null, error ? `${id}-error` : null]
			.filter(Boolean)
			.join(" ") || undefined
	);
}

export function PasswordStep({
	action,
	onDone,
	onCancel,
}: {
	action: PasswordAction;
	onDone: (flow: Flow) => void;
	onCancel: () => void;
}) {
	const id = useId();
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const copy = PASSWORD_COPY[action];
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setPassword(event.target.value),
		[]
	);
	const onSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (!password) {
				setError("Enter your password");
				return;
			}
			setPending(true);
			setError(null);
			try {
				if (action === "enable") {
					const { data, error: apiError } = await authClient.twoFactor.enable({
						password,
					});
					if (apiError || !data || !("totpURI" in data)) {
						setError(authErrorMessage(apiError, "Wrong password"));
						return;
					}
					onDone({
						backupCodes: data.backupCodes,
						step: "scan",
						totpURI: data.totpURI,
					});
				} else if (action === "disable") {
					const { error: apiError } = await authClient.twoFactor.disable({
						password,
					});
					if (apiError) {
						setError(authErrorMessage(apiError, "Wrong password"));
						return;
					}
					toast.success("Two-factor authentication is off");
					onDone({ step: "closed" });
				} else {
					const { data, error: apiError } =
						await authClient.twoFactor.generateBackupCodes({ password });
					if (apiError || !data) {
						setError(authErrorMessage(apiError, "Wrong password"));
						return;
					}
					onDone({
						backupCodes: data.backupCodes,
						reason: "regenerated",
						step: "codes",
					});
				}
			} finally {
				setPending(false);
			}
		},
		[action, onDone, password]
	);
	return (
		<form className="grid gap-4" noValidate onSubmit={onSubmit}>
			<DialogHeader>
				<DialogTitle>{copy.title}</DialogTitle>
				<DialogDescription>{copy.description}</DialogDescription>
			</DialogHeader>
			<DialogField error={error} id={id} label="Password">
				<Input
					aria-describedby={describedBy(id, error)}
					aria-invalid={error ? true : undefined}
					autoComplete="current-password"
					id={id}
					onChange={onChange}
					type="password"
					value={password}
				/>
			</DialogField>
			<DialogFooter>
				<Button onClick={onCancel} type="button" variant="ghost">
					Cancel
				</Button>
				<Button
					disabled={pending}
					type="submit"
					variant={action === "disable" ? "destructive" : "default"}
				>
					{pending ? <Loader2 className="animate-spin" /> : null}
					{copy.confirm}
				</Button>
			</DialogFooter>
		</form>
	);
}

function TotpQr({ uri }: { uri: string }) {
	const qr = useMemo(() => qrSvg(uri), [uri]);
	const titleId = useId();
	return (
		<svg
			aria-labelledby={titleId}
			className="size-44 rounded-md"
			role="img"
			shapeRendering="crispEdges"
			viewBox={`0 0 ${qr.size} ${qr.size}`}
		>
			<title id={titleId}>
				QR code to add {TWO_FACTOR_ISSUER} to your authenticator app
			</title>
			{/* Scanners need dark modules on a light field, even in dark mode. */}
			<rect fill="#fff" height={qr.size} width={qr.size} />
			<path d={qr.path} fill="#000" />
		</svg>
	);
}

export function ScanStep({
	totpURI,
	backupCodes,
	onDone,
	onCancel,
}: {
	totpURI: string;
	backupCodes: string[];
	onDone: (flow: Flow) => void;
	onCancel: () => void;
}) {
	const id = useId();
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const secret = totpSecretFromUri(totpURI);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setCode(event.target.value),
		[]
	);
	const onSubmit = useCallback(
		async (event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			const parsed = parseTwoFactorCode("totp", code);
			if (!parsed.ok) {
				setError(parsed.error);
				return;
			}
			setPending(true);
			setError(null);
			try {
				const { error: apiError } = await authClient.twoFactor.verifyTotp({
					code: parsed.code,
				});
				if (apiError) {
					setError(
						authErrorMessage(
							apiError,
							"That code didn't work. Check the time on your phone and try again."
						)
					);
					return;
				}
				onDone({ backupCodes, reason: "enabled", step: "codes" });
			} finally {
				setPending(false);
			}
		},
		[backupCodes, code, onDone]
	);
	return (
		<form className="grid gap-4" noValidate onSubmit={onSubmit}>
			<DialogHeader>
				<DialogTitle>Scan the QR code</DialogTitle>
				<DialogDescription>
					Scan it with your authenticator app, then enter the 6-digit code it
					shows.
				</DialogDescription>
			</DialogHeader>
			<div className="flex flex-col items-center gap-3">
				<TotpQr uri={totpURI} />
				{secret ? (
					<details className="motion-details w-full text-center text-muted-foreground text-xs">
						<summary className="cursor-pointer rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
							Can't scan it? Enter this key instead
						</summary>
						<code className="mt-2 block break-all font-mono text-foreground text-sm">
							{formatTotpSecret(secret)}
						</code>
					</details>
				) : null}
			</div>
			<DialogField
				error={error}
				hint="The code changes every 30 seconds."
				id={id}
				label="Authentication code"
			>
				<Input
					aria-describedby={describedBy(id, error, true)}
					aria-invalid={error ? true : undefined}
					autoComplete="one-time-code"
					id={id}
					inputMode="numeric"
					onChange={onChange}
					value={code}
				/>
			</DialogField>
			<DialogFooter>
				<Button onClick={onCancel} type="button" variant="ghost">
					Cancel
				</Button>
				<Button disabled={pending} type="submit">
					{pending ? <Loader2 className="animate-spin" /> : null}
					Verify and turn on
				</Button>
			</DialogFooter>
		</form>
	);
}
