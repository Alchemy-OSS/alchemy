"use client";

import { Button } from "@alchemy/ui/components/button";
import { cn } from "@alchemy/ui/lib/utils";
import { Copy, Download } from "lucide-react";
import { useCallback } from "react";
import { toast } from "sonner";

import {
	BACKUP_CODES_FILE_NAME,
	backupCodesText,
} from "@/lib/account-security";

function downloadText(text: string, fileName: string): void {
	const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = fileName;
	document.body.append(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}

/** Longer codes get a line each on a phone, so none of them breaks. */
const SHORT_CODE = 12;

/** Backup codes, shown once after enabling 2FA or regenerating (v6 L8). */
export function BackupCodes({
	autoFocusCopy = false,
	codes,
	email,
	intro = "Save these codes somewhere safe, like a password manager. Each one signs you in once if you lose your authenticator. They won't be shown again.",
}: {
	/** Focus Copy on mount (a dialog step that replaced the focused form). */
	autoFocusCopy?: boolean;
	codes: readonly string[];
	email: string;
	/** What the codes are for. */
	intro?: string;
}) {
	const onDownload = useCallback(
		() => downloadText(backupCodesText(codes, email), BACKUP_CODES_FILE_NAME),
		[codes, email]
	);
	const onCopy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(codes.join("\n"));
			toast.success("Backup codes copied");
		} catch {
			toast.error("Could not access the clipboard");
		}
	}, [codes]);
	return (
		<div className="grid gap-3">
			<p className="text-muted-foreground text-sm">{intro}</p>
			<ul
				aria-label="Backup codes"
				className={cn(
					"grid gap-x-6 gap-y-1.5 rounded-md bg-muted px-4 py-3 font-mono text-sm",
					codes.some((code) => code.length > SHORT_CODE)
						? "sm:grid-cols-2"
						: "grid-cols-2"
				)}
			>
				{codes.map((code) => (
					<li key={code}>{code}</li>
				))}
			</ul>
			<div className="flex flex-wrap gap-2">
				<Button
					autoFocus={autoFocusCopy}
					onClick={onCopy}
					size="sm"
					variant="outline"
				>
					<Copy /> Copy
				</Button>
				<Button onClick={onDownload} size="sm" variant="outline">
					<Download /> Download
				</Button>
			</div>
		</div>
	);
}
