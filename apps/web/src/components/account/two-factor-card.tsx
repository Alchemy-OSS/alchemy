"use client";

import type { AccountSecurityDto } from "@alchemy/shared/account-security";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { accountLoad } from "@/lib/account-load";
import {
	backupCodesRemainingLabel,
	LOW_BACKUP_CODES,
} from "@/lib/account-security";
import { queryKeys } from "@/lib/query-keys";
import { useAccount } from "@/lib/use-billing";

import { BackupCodes } from "./backup-codes";
import { LoadFailure } from "./load-failure";
import { SAMPLE_SECURITY } from "./skeleton-samples";
import { type Flow, PasswordStep, ScanStep } from "./two-factor-steps";

/** Whether two-factor is on, and a warning when backup codes run low. */
function TwoFactorStatus({ security }: { security: AccountSecurityDto }) {
	if (!security.twoFactorEnabled) {
		return (
			<p className="text-muted-foreground text-sm">
				Two-factor is off. Add a code from your phone to every sign-in.
			</p>
		);
	}
	const remaining = security.backupCodesRemaining;
	const low = remaining !== null && remaining <= LOW_BACKUP_CODES;
	return (
		<div className="grid gap-3">
			<p className="text-muted-foreground text-sm">
				<span className="text-foreground">Two-factor is on</span> ·
				Authenticator app · {backupCodesRemainingLabel(remaining)}
			</p>
			{low ? (
				<Alert>
					<ShieldAlert />
					<AlertTitle>Running low on backup codes</AlertTitle>
					<AlertDescription>
						Generate a new set so you can still sign in if you lose your phone.
					</AlertDescription>
				</Alert>
			) : null}
		</div>
	);
}

/**
 * Account → Security → Two-factor authentication (v6 L8): enable with an
 * authenticator app (password, QR, verify, backup codes once), disable,
 * and regenerate backup codes.
 */
export function TwoFactorCard() {
	const account = useAccount();
	const queryClient = useQueryClient();
	const [flow, setFlow] = useState<Flow>({ step: "closed" });
	const security = account.data?.security;
	const email = account.data?.user.email ?? "";

	const close = useCallback(() => {
		setFlow({ step: "closed" });
		queryClient.invalidateQueries({ queryKey: queryKeys.account });
	}, [queryClient]);
	// The backup codes are shown once: on the codes step Escape, outside
	// presses and the X button must not close the dialog and lose them.
	// "I saved my codes" (which calls `close` directly) is the only way out.
	const isCodesStep = flow.step === "codes";
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!(open || isCodesStep)) {
				close();
			}
		},
		[close, isCodesStep]
	);
	const onFlow = useCallback(
		(next: Flow) => {
			if (next.step === "closed") {
				close();
				return;
			}
			if (next.step === "codes" && next.reason === "enabled") {
				toast.success("Two-factor authentication is on");
				queryClient.invalidateQueries({ queryKey: queryKeys.account });
			}
			setFlow(next);
		},
		[close, queryClient]
	);
	const startEnable = useCallback(
		() => setFlow({ action: "enable", step: "password" }),
		[]
	);
	const startDisable = useCallback(
		() => setFlow({ action: "disable", step: "password" }),
		[]
	);
	const startRegenerate = useCallback(
		() => setFlow({ action: "regenerate", step: "password" }),
		[]
	);

	const { refetch } = account;
	const onRetry = useCallback(() => {
		refetch();
	}, [refetch]);

	let body: React.ReactNode;
	if (accountLoad(account) === "error") {
		body = (
			<LoadFailure
				busy={account.isFetching}
				error={account.error}
				onRetry={onRetry}
				title="Couldn't load two-factor authentication"
			/>
		);
	} else if (account.isPending || security) {
		body = (
			<SkeletonOf
				data={security}
				id="account-two-factor"
				label="Loading two-factor authentication"
				sample={SAMPLE_SECURITY}
			>
				{(value) => <TwoFactorStatus security={value} />}
			</SkeletonOf>
		);
	} else {
		body = (
			<p className="text-muted-foreground text-sm">
				Two-factor authentication needs a newer control plane. Ask your operator
				to update the API.
			</p>
		);
	}

	let footer: React.ReactNode = null;
	if (security?.twoFactorEnabled) {
		footer = (
			<CardFooter className="gap-2">
				<Button onClick={startDisable} variant="ghost">
					<ShieldOff /> Turn off
				</Button>
				<Button onClick={startRegenerate} variant="outline">
					Generate new backup codes
				</Button>
			</CardFooter>
		);
	} else if (security) {
		footer = (
			<CardFooter>
				<Button onClick={startEnable}>
					<ShieldCheck /> Turn on two-factor
				</Button>
			</CardFooter>
		);
	}

	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Two-factor authentication</CardTitle>
				<CardDescription>
					Protect your account with a code from an authenticator app.
				</CardDescription>
			</CardHeader>
			<CardContent>{body}</CardContent>
			{footer}
			<Dialog
				disablePointerDismissal={isCodesStep}
				onOpenChange={onOpenChange}
				open={flow.step !== "closed"}
			>
				<DialogContent
					className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
					showCloseButton={!isCodesStep}
				>
					{flow.step === "password" ? (
						<PasswordStep
							action={flow.action}
							key={flow.action}
							onCancel={close}
							onDone={onFlow}
						/>
					) : null}
					{flow.step === "scan" ? (
						<ScanStep
							backupCodes={flow.backupCodes}
							onCancel={close}
							onDone={onFlow}
							totpURI={flow.totpURI}
						/>
					) : null}
					{flow.step === "codes" ? (
						<div className="grid gap-4">
							<DialogHeader>
								<DialogTitle>
									{flow.reason === "enabled"
										? "Two-factor authentication is on"
										: "New backup codes"}
								</DialogTitle>
								<DialogDescription>
									{flow.reason === "enabled"
										? "Next time you sign in, enter a code from your authenticator app."
										: "Your old backup codes no longer work."}
								</DialogDescription>
							</DialogHeader>
							<BackupCodes
								autoFocusCopy
								codes={flow.backupCodes}
								email={email}
							/>
							<DialogFooter>
								<Button onClick={close}>I saved my codes</Button>
							</DialogFooter>
						</div>
					) : null}
				</DialogContent>
			</Dialog>
		</Card>
	);
}
