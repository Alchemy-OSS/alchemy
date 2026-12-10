"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { useCallback } from "react";

import { CopyButton } from "@/components/copy-button";

/** Where focus goes when a dialog closes (Base UI `finalFocus`). */
export type FinalFocus = React.ComponentProps<
	typeof DialogContent
>["finalFocus"];

/** Shown once after creating a webhook channel: its signing secret. */
export function SigningSecretDialog({
	secret,
	finalFocus,
	onClose,
}: {
	secret: string;
	finalFocus?: FinalFocus;
	onClose: () => void;
}) {
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				onClose();
			}
		},
		[onClose]
	);
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent className="sm:max-w-lg" finalFocus={finalFocus}>
				<DialogHeader>
					<DialogTitle>Save your signing secret</DialogTitle>
					<DialogDescription>
						Use it to verify the X-Alchemy-Signature header of each delivery. It
						is shown only once.
					</DialogDescription>
				</DialogHeader>
				<div className="flex items-center gap-1 rounded-md bg-card p-2 dark:bg-background">
					<code className="min-w-0 flex-1 break-all font-mono text-xs">
						{secret}
					</code>
					<CopyButton label="Copy signing secret" value={secret} />
				</div>
				<DialogFooter>
					<Button onClick={onClose}>Done</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
