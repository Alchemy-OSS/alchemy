"use client";

import type { StaffStatusDto } from "@alchemy/shared/staff-sign-in";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldAlert } from "lucide-react";
import { useCallback, useState } from "react";

import { BackupCodes } from "@/components/account/backup-codes";
import { useAsyncAction } from "@/components/account/use-async-action";
import { LOW_BACKUP_CODES } from "@/lib/account-security";
import { queryKeys } from "@/lib/query-keys";
import { createRecoveryCodes, useStaffStatus } from "@/lib/step-up";
import { useAccount } from "@/lib/use-billing";

/** Creates a set and shows it once; only "I saved my codes" closes it. */
function CreateRecoveryCodes({ label }: { label: string }) {
	const email = useAccount().data?.user.email ?? "";
	const queryClient = useQueryClient();
	const [codes, setCodes] = useState<string[] | null>(null);
	const { error, pending, run } = useAsyncAction();
	const create = useCallback(
		() => run(async () => setCodes(await createRecoveryCodes())),
		[run]
	);
	// The notice goes away once there are codes, so not before they are saved.
	const close = useCallback(() => {
		setCodes(null);
		queryClient.invalidateQueries({ queryKey: queryKeys.accountStaffStatus });
	}, [queryClient]);
	return (
		<>
			<Button disabled={pending} onClick={create} size="sm">
				{pending ? <Loader2 className="animate-spin" /> : null}
				{label}
			</Button>
			{error ? (
				<p className="mt-2 text-destructive text-xs" role="alert">
					{error}
				</p>
			) : null}
			<Dialog disablePointerDismissal open={codes !== null}>
				<DialogContent
					className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
					showCloseButton={false}
				>
					<div className="grid gap-4">
						<DialogHeader>
							<DialogTitle>Your recovery codes</DialogTitle>
							<DialogDescription>
								They are your way in when you lose your device.
							</DialogDescription>
						</DialogHeader>
						<BackupCodes
							autoFocusCopy
							codes={codes ?? []}
							email={email}
							intro="Save these codes somewhere safe, like a password manager. Each one confirms once that it's you. They won't be shown again, and older recovery codes no longer work."
						/>
						<DialogFooter>
							<Button onClick={close}>I saved my codes</Button>
						</DialogFooter>
					</div>
				</DialogContent>
			</Dialog>
		</>
	);
}

/** Asks an admin whose recovery codes are missing or running out for a set. */
export function RecoveryCodesNotice({ status }: { status: StaffStatusDto }) {
	const { methods, recoveryCodesLeft, staff } = status;
	const hasMethod = methods.authenticator || methods.passkey;
	if (!(staff && hasMethod) || recoveryCodesLeft > LOW_BACKUP_CODES) {
		return null;
	}
	const none = recoveryCodesLeft === 0;
	return (
		<Alert>
			<ShieldAlert />
			<AlertTitle>
				{none ? "You have no recovery codes" : "Running low on recovery codes"}
			</AlertTitle>
			<AlertDescription>
				<p>
					Without them, losing your device means another admin has to let you
					back in.
				</p>
				<div className="mt-2">
					<CreateRecoveryCodes
						label={none ? "Create recovery codes" : "Create new codes"}
					/>
				</div>
			</AlertDescription>
		</Alert>
	);
}

/** The same on Account → Security; nothing for anyone who is no admin. */
export function AccountRecoveryCodesNotice() {
	const isAdmin = useAccount().data?.isAdmin === true;
	const status = useStaffStatus(isAdmin);
	return status.data ? <RecoveryCodesNotice status={status.data} /> : null;
}
