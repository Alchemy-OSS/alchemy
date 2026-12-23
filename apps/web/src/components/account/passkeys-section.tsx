"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { PasskeyDialog, type PasskeyFormValues } from "./passkey-dialog";

/** One registered passkey, as Better Auth's passkey plugin lists it. */
export interface PasskeyItem {
	/** Synced through a password manager or cloud keychain (`backedUp`). */
	backedUp: boolean;
	/** ISO date. */
	createdAt: string;
	id: string;
	name: string | null;
}

export interface PasskeysSectionProps {
	/**
	 * Adding and deleting ask for the password first. False for an account
	 * without one; the handlers then get null.
	 */
	hasPassword: boolean;
	/** Registers a passkey under `name` (the browser asks for it). */
	onAdd: (name: string, password: string | null) => Promise<void>;
	onDelete: (id: string, password: string | null) => Promise<void>;
	onRename: (id: string, name: string) => Promise<void>;
	passkeys: readonly PasskeyItem[];
	/** False when this browser has no WebAuthn; adding is then hidden. */
	supported: boolean;
}

type Dialog =
	| { kind: "add" }
	| { kind: "delete"; passkey: PasskeyItem }
	| { kind: "rename"; passkey: PasskeyItem };

function passkeyLabel(passkey: PasskeyItem): string {
	return passkey.name?.trim() || "Passkey";
}

function PasskeyRow({
	onDelete,
	onRename,
	passkey,
}: {
	onDelete: (passkey: PasskeyItem) => void;
	onRename: (passkey: PasskeyItem) => void;
	passkey: PasskeyItem;
}) {
	const formatDateTime = useFormatDateTime();
	const rename = useCallback(() => onRename(passkey), [onRename, passkey]);
	const remove = useCallback(() => onDelete(passkey), [onDelete, passkey]);
	const label = passkeyLabel(passkey);
	return (
		<li className="flex items-center gap-3 py-3">
			<KeyRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
			<div className="min-w-0 flex-1">
				<p className="truncate text-sm">{label}</p>
				<p className="text-muted-foreground text-xs">
					Added{" "}
					<time dateTime={passkey.createdAt}>
						{formatDateTime(passkey.createdAt)}
					</time>
					{passkey.backedUp ? " · Synced" : " · This device only"}
				</p>
			</div>
			<div className="flex shrink-0 gap-1">
				<Button
					aria-label={`Rename ${label}`}
					onClick={rename}
					size="icon-sm"
					title="Rename"
					variant="ghost"
				>
					<Pencil />
				</Button>
				<Button
					aria-label={`Delete ${label}`}
					onClick={remove}
					size="icon-sm"
					title="Delete"
					variant="ghost"
				>
					<Trash2 />
				</Button>
			</div>
		</li>
	);
}

/**
 * Account → Security → Passkeys: sign in with a fingerprint, face or
 * security key instead of a password. Data and actions come from the page.
 */
export function PasskeysSection({
	hasPassword,
	onAdd,
	onDelete,
	onRename,
	passkeys,
	supported,
}: PasskeysSectionProps) {
	// What the dialog is about outlives `open`, so it still reads right while
	// it fades out.
	const [dialog, setDialog] = useState<Dialog>({ kind: "add" });
	const [open, setOpen] = useState(false);
	const start = useCallback((next: Dialog) => {
		setDialog(next);
		setOpen(true);
	}, []);
	const close = useCallback(() => setOpen(false), []);
	const startAdd = useCallback(() => start({ kind: "add" }), [start]);
	const startRename = useCallback(
		(passkey: PasskeyItem) => start({ kind: "rename", passkey }),
		[start]
	);
	const startDelete = useCallback(
		(passkey: PasskeyItem) => start({ kind: "delete", passkey }),
		[start]
	);
	const renamed = dialog.kind === "rename" ? dialog.passkey : null;
	const deleting = dialog.kind === "delete" ? dialog.passkey : null;
	const submit = useCallback(
		async ({ name, password }: PasskeyFormValues) => {
			if (dialog.kind === "add") {
				await onAdd(name ?? "", password);
				toast.success("Passkey added");
			} else if (dialog.kind === "rename") {
				await onRename(dialog.passkey.id, name ?? "");
				toast.success("Passkey renamed");
			} else {
				await onDelete(dialog.passkey.id, password);
				toast.success(`Deleted ${passkeyLabel(dialog.passkey)}`);
			}
		},
		[dialog, onAdd, onDelete, onRename]
	);

	return (
		<Card variant="plain">
			<CardHeader>
				<CardTitle>Passkeys</CardTitle>
				<CardDescription>
					Sign in with your fingerprint, face or a security key instead of your
					password.
				</CardDescription>
				{supported ? (
					<CardAction>
						<Button onClick={startAdd} size="sm" variant="outline">
							<Plus /> Add passkey
						</Button>
					</CardAction>
				) : null}
			</CardHeader>
			<CardContent className="grid gap-3">
				{supported ? null : (
					<p className="text-muted-foreground text-sm">
						This browser cannot create passkeys. Try a current version of
						Chrome, Safari, Edge or Firefox.
					</p>
				)}
				{passkeys.length === 0 ? (
					<p className="text-muted-foreground text-sm">No passkeys yet.</p>
				) : (
					<ul
						aria-label="Passkeys"
						className="divide-y divide-background overflow-hidden rounded-xl bg-card *:px-4"
					>
						{passkeys.map((passkey) => (
							<PasskeyRow
								key={passkey.id}
								onDelete={startDelete}
								onRename={startRename}
								passkey={passkey}
							/>
						))}
					</ul>
				)}
			</CardContent>
			<PasskeyDialog
				askPassword={hasPassword}
				confirmLabel="Continue"
				description="Name it after the device or key it lives on. Your browser asks you to confirm next."
				initialName=""
				onClose={close}
				onSubmit={submit}
				open={open && dialog.kind === "add"}
				title="Add a passkey"
			/>
			<PasskeyDialog
				askPassword={false}
				confirmLabel="Save"
				description="Only you see this name."
				initialName={renamed?.name ?? ""}
				onClose={close}
				onSubmit={submit}
				open={open && renamed !== null}
				title="Rename passkey"
			/>
			<PasskeyDialog
				askPassword={hasPassword}
				confirmLabel="Delete"
				description="It can't sign in to your account any more. Your password and other passkeys keep working."
				destructive
				initialName={null}
				onClose={close}
				onSubmit={submit}
				open={open && deleting !== null}
				title={`Delete ${deleting ? passkeyLabel(deleting) : "passkey"}?`}
			/>
		</Card>
	);
}
