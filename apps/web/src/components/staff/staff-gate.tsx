"use client";

import type { StaffMethods } from "@alchemy/shared/staff-sign-in";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { buttonVariants } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback } from "react";

import Loader from "@/components/loader";
import { formatDateTime } from "@/lib/panel/format";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { useStaffStatus } from "@/lib/step-up";

import { ConfirmIdentityForm } from "./confirm-identity-form";
import { RecoveryCodesNotice } from "./recovery-codes-notice";

function GateCard({
	children,
	description,
	title,
}: {
	children: ReactNode;
	description: string;
	title: string;
}) {
	return (
		<div className="mx-auto w-full max-w-md px-4 py-16">
			<Card>
				<CardHeader>
					<CardTitle>
						<h1>{title}</h1>
					</CardTitle>
					<CardDescription>{description}</CardDescription>
				</CardHeader>
				<CardContent>{children}</CardContent>
			</Card>
		</div>
	);
}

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

/** Above the admin page, as wide as its content. */
function Strip({ children }: { children: ReactNode }) {
	return (
		<div className="mx-auto w-full max-w-6xl px-4 pt-6 empty:hidden sm:px-6">
			{children}
		</div>
	);
}

/**
 * Around every admin page (#119): asks an admin for the authenticator or
 * passkey the API wants from them. The API is what keeps the area closed;
 * this only explains it. Anyone else gets the page's own "not found".
 */
export function StaffGate({ children }: { children: ReactNode }) {
	const status = useStaffStatus();
	if (status.isPending) {
		return <Loader />;
	}
	const staff = status.data;
	if (!staff?.staff) {
		return <>{children}</>;
	}
	if (staff.methods.authenticator || staff.methods.passkey) {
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
	const setUp = (
		<Link
			className={buttonVariants({ size: "sm" })}
			href={routes.accountSecurity}
		>
			Set it up
		</Link>
	);
	if (staff.deadline === null) {
		return (
			<GateCard
				description="Admins sign in with an authenticator app or a passkey. The admin area opens as soon as you have one."
				title="Set up a second step first"
			>
				{setUp}
			</GateCard>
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
							Admins need one from {formatDateTime(staff.deadline)}. Without it
							the admin area closes for you then.
						</p>
						<div className="mt-2">{setUp}</div>
					</AlertDescription>
				</Alert>
			</Strip>
			{children}
		</>
	);
}
