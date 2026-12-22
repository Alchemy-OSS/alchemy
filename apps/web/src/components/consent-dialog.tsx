"use client";

import { LEGAL_DOCUMENT_LIST, LEGAL_VERSION } from "@alchemy/shared/legal";
import {
	AlertDialog,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";
import { routes } from "@/lib/routes";
import { useSignOut } from "@/lib/sign-out";

/** Asks a signed-in user to accept the current terms (`AccountNotices`). */
export function ConsentDialog({
	kind,
	onDismiss,
}: {
	kind: "updated" | "first";
	onDismiss: () => void;
}) {
	const id = useId();
	const queryClient = useQueryClient();
	const [checked, setChecked] = useState(false);
	const accept = useMutation({
		mutationFn: () => api.account.acceptTerms({ version: LEGAL_VERSION }),
		onError: (error) =>
			toast.error(`Could not save your consent: ${errorMessage(error)}`),
		onSuccess: (next) => {
			queryClient.setQueryData(queryKeys.account, next);
			toast.success("Thanks. You're all set.");
		},
	});
	const onAccept = useCallback(() => accept.mutate(), [accept]);
	const signOut = useSignOut();
	// Dismissing only defers: creating or paying still needs consent (403
	// consent_required), and a banner stays until the user accepts.
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!(open || accept.isPending)) {
				onDismiss();
			}
		},
		[accept.isPending, onDismiss]
	);
	return (
		<AlertDialog onOpenChange={onOpenChange} open>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{kind === "updated"
							? "We've updated our terms"
							: "Please review our terms"}
					</AlertDialogTitle>
					<AlertDialogDescription render={<div />}>
						<p>
							To keep creating and paying for servers, accept the current
							version ({LEGAL_VERSION}) of:
						</p>
						<ul className="mt-2 list-disc space-y-0.5 pl-4 text-left">
							{LEGAL_DOCUMENT_LIST.map((doc) => (
								<li key={doc.id}>
									<a
										className="underline underline-offset-2 hover:text-foreground"
										href={doc.path}
										rel="noopener"
										target="_blank"
									>
										{doc.title}
									</a>
								</li>
							))}
						</ul>
					</AlertDialogDescription>
				</AlertDialogHeader>
				<div className="flex items-start gap-2.5">
					<Checkbox
						checked={checked}
						className="mt-0.5"
						id={id}
						onCheckedChange={setChecked}
					/>
					<label className="text-xs leading-relaxed" htmlFor={id}>
						I agree to the Terms of Service and Acceptable Use Policy, and I
						have read the Privacy Policy and Refund Policy.
					</label>
				</div>
				<p className="text-muted-foreground text-xs">
					Don't want to accept?{" "}
					<Link
						className="underline underline-offset-2 hover:text-foreground"
						href={routes.accountData}
						onClick={onDismiss}
					>
						Manage or delete my account
					</Link>
					. You can still stop or delete servers without accepting.
				</p>
				<AlertDialogFooter>
					<Button onClick={signOut} variant="ghost">
						Sign out
					</Button>
					<Button
						disabled={accept.isPending}
						onClick={onDismiss}
						variant="ghost"
					>
						Not now
					</Button>
					<Button disabled={!checked || accept.isPending} onClick={onAccept}>
						{accept.isPending ? <Loader2 className="animate-spin" /> : null}
						Accept and continue
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
