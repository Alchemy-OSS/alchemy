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
import { Input } from "@alchemy/ui/components/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { Loader2 } from "lucide-react";
import { useCallback, useId, useState } from "react";

import { api } from "@/lib/api";
import {
	parsePathInput,
	planTransfer,
	type TransferMode,
} from "@/lib/panel/files-ops";
import {
	basename,
	dirname,
	joinPath,
	validateFileName,
} from "@/lib/panel/paths";

import {
	type DialogProps,
	DialogShell,
	Field,
	useSubmit,
	useTextInput,
} from "./file-dialog-shell";
import { type TransferFn, useFileOps } from "./use-file-ops";

export function MoveCopyDialog({
	kind,
	paths,
	dir,
	onClose,
	onTransfer,
}: DialogProps & {
	kind: TransferMode;
	paths: string[];
	onTransfer: TransferFn;
}) {
	const id = useId();
	const target = useTextInput(dir ? `/${dir}` : "/");
	const destination = parsePathInput(target.value);
	const plan = planTransfer(paths, destination, kind);
	const error = plan.ok ? null : plan.error;
	const verb = kind === "move" ? "Move" : "Copy";
	const action = useCallback(
		() => onTransfer(paths, destination, kind),
		[destination, kind, onTransfer, paths]
	);
	const { submit, submitting } = useSubmit(action, onClose);
	return (
		<DialogShell
			description={`${verb} ${paths.length} item${paths.length === 1 ? "" : "s"} to another folder. Missing folders are created.`}
			disabled={Boolean(error)}
			onClose={onClose}
			onSubmit={submit}
			submitLabel={verb}
			submitting={submitting}
			title={`${verb} to…`}
		>
			<Field
				error={error}
				hint="Path relative to the server's data folder, e.g. /plugins"
				id={id}
				label="Destination folder"
			>
				<Input
					autoFocus
					className="font-mono"
					id={id}
					onChange={target.onChange}
					value={target.value}
				/>
			</Field>
		</DialogShell>
	);
}

const ARCHIVE_FORMATS = [
	{ label: ".tar.gz", value: "tar.gz" },
	{ label: ".zip", value: "zip" },
] as const;
type ArchiveFormat = (typeof ARCHIVE_FORMATS)[number]["value"];

export function CompressDialog({
	paths,
	dir,
	serverId,
	onClose,
}: DialogProps & { paths: string[] }) {
	const id = useId();
	const defaultName =
		paths.length === 1 ? basename(paths[0] ?? "archive") : "archive";
	const name = useTextInput(defaultName);
	const [format, setFormat] = useState<ArchiveFormat>("tar.gz");
	const onFormatChange = useCallback((value: ArchiveFormat | null) => {
		if (value) {
			setFormat(value);
		}
	}, []);
	const { run } = useFileOps(serverId);
	const fileName = `${name.value.trim()}.${format}`;
	const error = validateFileName(fileName);
	const action = useCallback(
		() =>
			run(() => api.files.compress(serverId, paths, joinPath(dir, fileName)), {
				dirs: [dir],
				error: "Compress failed",
				success: `Created ${fileName}`,
			}),
		[dir, fileName, paths, run, serverId]
	);
	const { submit, submitting } = useSubmit(action, onClose);
	return (
		<DialogShell
			description={`Archive ${paths.length} item${paths.length === 1 ? "" : "s"} into this folder.`}
			disabled={Boolean(error) || !name.value.trim()}
			onClose={onClose}
			onSubmit={submit}
			submitLabel="Compress"
			submitting={submitting}
			title="Compress"
		>
			<Field
				error={name.value.trim() ? error : null}
				id={id}
				label="Archive name"
			>
				<div className="flex gap-2">
					<Input
						autoFocus
						className="flex-1"
						id={id}
						onChange={name.onChange}
						value={name.value}
					/>
					<Select
						items={ARCHIVE_FORMATS}
						onValueChange={onFormatChange}
						value={format}
					>
						<SelectTrigger aria-label="Archive format" className="w-28">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{ARCHIVE_FORMATS.map((f) => (
								<SelectItem key={f.value} value={f.value}>
									{f.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
			</Field>
		</DialogShell>
	);
}

export function DeleteDialog({
	paths,
	dir,
	serverId,
	onClose,
	onDeleted,
}: DialogProps & { paths: string[]; onDeleted: (paths: string[]) => void }) {
	const { run } = useFileOps(serverId);
	const [submitting, setSubmitting] = useState(false);
	const onConfirm = useCallback(async () => {
		setSubmitting(true);
		const ok = await run(() => api.files.delete(serverId, paths), {
			dirs: [dir, ...paths.map(dirname)],
			error: "Delete failed",
			success: `Deleted ${paths.length} item${paths.length === 1 ? "" : "s"}`,
		});
		setSubmitting(false);
		if (ok) {
			onDeleted(paths);
			onClose();
		}
	}, [dir, onClose, onDeleted, paths, run, serverId]);
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!(open || submitting)) {
				onClose();
			}
		},
		[onClose, submitting]
	);
	const preview = paths.slice(0, 5);
	return (
		<AlertDialog onOpenChange={onOpenChange} open>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						Delete{" "}
						{paths.length === 1
							? basename(paths[0] ?? "")
							: `${paths.length} items`}
						?
					</AlertDialogTitle>
					<AlertDialogDescription>
						This permanently deletes the selected files and folders (including
						everything inside folders). Make a backup first if unsure.
					</AlertDialogDescription>
				</AlertDialogHeader>
				{paths.length > 1 ? (
					<ul className="max-h-32 overflow-auto font-mono text-muted-foreground text-xs">
						{preview.map((p) => (
							<li className="truncate" key={p}>
								/{p}
							</li>
						))}
						{paths.length > preview.length ? (
							<li>…and {paths.length - preview.length} more</li>
						) : null}
					</ul>
				) : null}
				<AlertDialogFooter>
					<AlertDialogCancel disabled={submitting}>Cancel</AlertDialogCancel>
					<AlertDialogAction
						disabled={submitting}
						onClick={onConfirm}
						variant="destructive"
					>
						{submitting ? <Loader2 className="animate-spin" /> : null}
						Delete
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
