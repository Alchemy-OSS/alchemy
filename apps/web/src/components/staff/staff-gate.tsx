"use client";

import type { StaffMethods } from "@alchemy/shared/staff-sign-in";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";

import Loader from "@/components/loader";
import { queryKeys } from "@/lib/query-keys";
import { useStaffStatus } from "@/lib/step-up";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { ConfirmIdentityForm } from "./confirm-identity-form";
import { GateCard } from "./gate-card";
import { RecoveryCodesNotice } from "./recovery-codes-notice";
import { SecondStepSetup } from "./second-step-setup";

function ConfirmScreen({ methods }: { methods: StaffMethods }) {
	const queryClient = useQueryClient();
	// What the admin area refused before is asked for again.
	const onConfirmed = useCallback(
		() => queryClient.invalidateQueries({ queryKey: queryKeys.admin }),
		[queryClient]
	);
	return (
		<GateCard
			description="The admin area opens after one more step. You do this once per sign-in."
			title="Confirm it's you"
		>
			<ConfirmIdentityForm
				action={null}
				methods={methods}
				onConfirmed={onConfirmed}
			/>
		</GateCard>
	);
}

/** The setup in place of the page; "busy" once a way was chosen in it. */
type Setup = "busy" | "closed" | "open";

/** Above the admin page, as wide as its content. */
function Strip({ children }: { children: ReactNode }) {
	return (
		<div className="mx-auto w-full max-w-6xl px-4 pt-6 empty:hidden sm:px-6">
			{children}
		</div>
	);
}

/**
 * Around every admin page (#119): has an admin set up the authenticator or
 * passkey the API wants from them, or confirm with it, and then shows the
 * page they opened. The API is what keeps the area closed; this only leads
 * through it. Anyone else gets the page's own "not found".
 */
export function StaffGate({ children }: { children: ReactNode }) {
	const formatDateTime = useFormatDateTime();
	const queryClient = useQueryClient();
	const status = useStaffStatus();
	const [setup, setSetup] = useState<Setup>("closed");
	const openSetup = useCallback(() => setSetup("open"), []);
	const closeSetup = useCallback(() => setSetup("closed"), []);
	const onBusy = useCallback((busy: boolean) => {
		if (busy) {
			setSetup("busy");
		} else {
			setSetup((now) => (now === "busy" ? "open" : now));
		}
	}, []);
	const onSetUp = useCallback(async () => {
		// The status is under the account; the admin pages were refused before.
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: queryKeys.account }),
			queryClient.invalidateQueries({ queryKey: queryKeys.admin }),
		]);
		setSetup("closed");
	}, [queryClient]);
	// Only before the first answer: a page that asks again after a failed one
	// would otherwise be taken away, come back and ask again, without end.
	if (!status.isFetched) {
		return <Loader />;
	}
	const staff = status.data;
	if (!staff?.staff) {
		return <>{children}</>;
	}
	const hasMethod = staff.methods.authenticator || staff.methods.passkey;
	const closed = !hasMethod && staff.deadline === null;
	if (setup === "busy" || closed || (setup === "open" && !hasMethod)) {
		return (
			<SecondStepSetup
				onBusy={onBusy}
				onDone={onSetUp}
				onLater={closed ? undefined : closeSetup}
			/>
		);
	}
	if (hasMethod) {
		if (!staff.proven) {
			return <ConfirmScreen methods={staff.methods} />;
		}
		return (
			<>
				<Strip>
					<RecoveryCodesNotice status={staff} />
				</Strip>
				{children}
			</>
		);
	}
	return (
		<>
			<Strip>
				<Alert>
					<ShieldAlert />
					<AlertTitle>Set up an authenticator app or a passkey</AlertTitle>
					<AlertDescription>
						<p>
							Admins need one from {formatDateTime(staff.deadline ?? "")}.
							Without it the admin area closes for you then.
						</p>
						<div className="mt-2">
							<Button onClick={openSetup} size="sm">
								Set it up
							</Button>
						</div>
					</AlertDescription>
				</Alert>
			</Strip>
			{children}
		</>
	);
}
