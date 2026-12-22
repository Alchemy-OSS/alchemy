"use client";

import { STAFF_CONFIRM_MINUTES } from "@alchemy/shared/staff-sign-in";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { useCallback, useEffect, useState } from "react";

import type { ConfirmPrompt } from "@/lib/confirm-identity";

import { ConfirmIdentityForm } from "./confirm-identity-form";

/**
 * "Confirm it's you" (#119), over whatever asked for it. The request behind
 * it goes on when this is answered, and stays refused when it is closed.
 */
export function ConfirmIdentityDialog({ prompt }: { prompt: ConfirmPrompt }) {
	const { details, settle } = prompt;
	const [box, setBox] = useState<HTMLDivElement | null>(null);
	const confirmed = useCallback(() => settle(true), [settle]);
	const cancel = useCallback(() => settle(false), [settle]);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				settle(false);
			}
		},
		[settle]
	);
	// It is no child of the dialog that asked, so Escape would close both.
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.stopPropagation();
				settle(false);
			}
		};
		box?.addEventListener("keydown", onKeyDown);
		return () => box?.removeEventListener("keydown", onKeyDown);
	}, [box, settle]);
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<div className="grid gap-4" ref={setBox}>
					<DialogHeader>
						<DialogTitle>Confirm it's you</DialogTitle>
						<DialogDescription>
							{details.action === null
								? `This changes something important. After this you won't be asked again for ${STAFF_CONFIRM_MINUTES} minutes.`
								: "This changes how someone signs in, so it asks every time."}
						</DialogDescription>
					</DialogHeader>
					<ConfirmIdentityForm
						action={details.action}
						methods={details.methods}
						onCancel={cancel}
						onConfirmed={confirmed}
					/>
				</div>
			</DialogContent>
		</Dialog>
	);
}
