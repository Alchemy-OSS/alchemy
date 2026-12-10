"use client";

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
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

import { formatDateTime } from "@/lib/panel/format";

import { PasskeyNameDialog } from "./passkey-name-dialog";
import { useAsyncAction } from "./use-async-action";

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
	/** Registers a passkey under `name` (the browser asks for it). */
	onAdd: (name: string) => Promise<void>;
	onDelete: (id: string) => Promise<void>;
	onRename: (id: string, name: string) => Promise<void>;
	passkeys: readonly PasskeyItem[];
	/** False when this browser has no WebAuthn; adding is then hidden. */
	supported: boolean;
}

type Dialog =
	| { kind: "add" }
	| { kind: "delete"; passkey: PasskeyItem }
	| { kind: "none" }
	| { kind: "rename"; passkey: PasskeyItem };

const NONE: Dialog = { kind: "none" };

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
	onAdd,
	onDelete,
	onRename,
	passkeys,
	supported,
}: PasskeysSectionProps) {
	const [dialog, setDialog] = useState<Dialog>(NONE);
	const remove = useAsyncAction();
	const close = useCallback(() => setDialog(NONE), []);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				close();
			}
		},
		[close]
	);
	const startAdd = useCallback(() => setDialog({ kind: "add" }), []);
	const startRename = useCallback(
		(passkey: PasskeyItem) => setDialog({ kind: "rename", passkey }),
		[]
	);
	const startDelete = useCallback(
		(passkey: PasskeyItem) => setDialog({ kind: "delete", passkey }),
		[]
	);
	const add = useCallback(
		async (name: string) => {
			await onAdd(name);
			toast.success("Passkey added");
		},
		[onAdd]
	);
	const renamed = dialog.kind === "rename" ? dialog.passkey : null;
	const rename = useCallback(
		async (name: string) => {
			if (renamed) {
				await onRename(renamed.id, name);
				toast.success("Passkey renamed");
			}
		},
		[onRename, renamed]
	);
	const deleting = dialog.kind === "delete" ? dialog.passkey : null;
	const { run } = remove;
	const confirmDelete = useCallback(async () => {
		if (!deleting) {
			return;
		}
		if (await run(() => onDelete(deleting.id))) {
			toast.success(`Deleted ${passkeyLabel(deleting)}`);
			close();
		}
	}, [close, deleting, onDelete, run]);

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
			<PasskeyNameDialog
				confirmLabel="Continue"
				description="Name it after the device or key it lives on. Your browser asks you to confirm next."
				initialName=""
				onOpenChange={onOpenChange}
				onSubmit={add}
				open={dialog.kind === "add"}
				title="Add a passkey"
			/>
			<PasskeyNameDialog
				confirmLabel="Save"
				description="Only you see this name."
				initialName={renamed?.name ?? ""}
				onOpenChange={onOpenChange}
				onSubmit={rename}
				open={dialog.kind === "rename"}
				title="Rename passkey"
			/>
			<AlertDialog onOpenChange={onOpenChange} open={dialog.kind === "delete"}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							Delete {deleting ? passkeyLabel(deleting) : "passkey"}?
						</AlertDialogTitle>
						<AlertDialogDescription>
							You can no longer sign in with it. Your password and other
							passkeys keep working.
						</AlertDialogDescription>
					</AlertDialogHeader>
					{remove.error ? (
						<p className="text-destructive text-sm" role="alert">
							{remove.error}
						</p>
					) : null}
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							disabled={remove.pending}
							onClick={confirmDelete}
							variant="destructive"
						>
							Delete
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}
