"use client";

import type { FileEntry } from "@alchemy/shared/protocol";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Input } from "@alchemy/ui/components/input";
import { useCallback, useId } from "react";

import { api } from "@/lib/api";
import {
	dirname,
	flagsToMode,
	isValidMode,
	joinPath,
	modeToFlags,
	modeToString,
	normalizePath,
	stripArchiveExtension,
	validateFileName,
} from "@/lib/panel/paths";

import {
	type DialogProps,
	DialogShell,
	Field,
	useSubmit,
	useTextInput,
} from "./file-dialog-shell";
import { useFileOps } from "./use-file-ops";

/** Select the base name (without extension) when the input is focused. */
function selectBaseName(event: React.FocusEvent<HTMLInputElement>) {
	const el = event.currentTarget;
	const dot = el.value.lastIndexOf(".");
	el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
}

export function RenameDialog({
	entry,
	serverId,
	onClose,
}: DialogProps & { entry: FileEntry }) {
	const id = useId();
	const name = useTextInput(entry.name);
	const { run } = useFileOps(serverId);
	const error = validateFileName(name.value);
	const parent = dirname(entry.path);
	const action = useCallback(
		() =>
			run(
				() =>
					api.files.rename(
						serverId,
						entry.path,
						joinPath(parent, name.value.trim())
					),
				{
					dirs: [parent],
					error: "Rename failed",
					success: `Renamed to ${name.value.trim()}`,
				}
			),
		[entry.path, name.value, parent, run, serverId]
	);
	const { submit, submitting } = useSubmit(action, onClose);
	return (
		<DialogShell
			disabled={Boolean(error) || name.value.trim() === entry.name}
			onClose={onClose}
			onSubmit={submit}
			submitLabel="Rename"
			submitting={submitting}
			title={`Rename ${entry.type === "directory" ? "folder" : "file"}`}
		>
			<Field error={name.value ? error : null} id={id} label="New name">
				<Input
					aria-invalid={name.value && error ? true : undefined}
					autoComplete="off"
					autoFocus
					id={id}
					onChange={name.onChange}
					onFocus={selectBaseName}
					spellCheck={false}
					value={name.value}
				/>
			</Field>
		</DialogShell>
	);
}

export function ExtractDialog({
	entry,
	serverId,
	onClose,
}: DialogProps & { entry: FileEntry }) {
	const id = useId();
	const parent = dirname(entry.path);
	const target = useTextInput(
		`/${joinPath(parent, stripArchiveExtension(entry.name))}`
	);
	const { run } = useFileOps(serverId);
	const destination = normalizePath(target.value);
	const action = useCallback(
		() =>
			run(() => api.files.extract(serverId, entry.path, destination), {
				dirs: [parent, destination, dirname(destination)],
				error: "Extract failed",
				success: `Extracted ${entry.name}`,
			}),
		[destination, entry.name, entry.path, parent, run, serverId]
	);
	const { submit, submitting } = useSubmit(action, onClose);
	return (
		<DialogShell
			description={`Unpack ${entry.name}. Existing files with the same names are overwritten.`}
			onClose={onClose}
			onSubmit={submit}
			submitLabel="Extract"
			submitting={submitting}
			title="Extract archive"
		>
			<Field
				hint="To put items back where they were, enter the folder they were in, such as /plugins. Use / for the main folder of the server."
				id={id}
				label="Extract into"
			>
				<Input
					autoFocus
					id={id}
					onChange={target.onChange}
					value={target.value}
				/>
			</Field>
		</DialogShell>
	);
}

const MODE_CLASSES = ["Owner", "Group", "Others"] as const;
const MODE_BITS = ["Read", "Write", "Execute"] as const;

function ModeCheckbox({
	row,
	col,
	checked,
	onToggle,
}: {
	row: number;
	col: number;
	checked: boolean;
	onToggle: (row: number, col: number, checked: boolean) => void;
}) {
	const onCheckedChange = useCallback(
		(value: boolean) => onToggle(row, col, value),
		[col, onToggle, row]
	);
	return (
		<Checkbox
			aria-label={`${MODE_CLASSES[row]} ${MODE_BITS[col]}`}
			checked={checked}
			onCheckedChange={onCheckedChange}
		/>
	);
}

export function ChmodDialog({
	entry,
	serverId,
	onClose,
}: DialogProps & { entry: FileEntry }) {
	const id = useId();
	const mode = useTextInput(entry.mode.slice(-3));
	const { run } = useFileOps(serverId);
	const valid = isValidMode(mode.value);
	const flags = modeToFlags(valid ? mode.value : "000");
	const onToggle = useCallback(
		(row: number, col: number, checked: boolean) => {
			const next = modeToFlags(isValidMode(mode.value) ? mode.value : "000");
			const target = next[row];
			if (target) {
				target[col] = checked;
			}
			mode.setValue(flagsToMode(next));
		},
		[mode]
	);
	const action = useCallback(
		() =>
			run(() => api.files.chmod(serverId, entry.path, mode.value), {
				dirs: [dirname(entry.path)],
				error: "Permission change failed",
				success: `Permissions set to ${mode.value}`,
			}),
		[entry.path, mode.value, run, serverId]
	);
	const { submit, submitting } = useSubmit(action, onClose);
	return (
		<DialogShell
			description={entry.name}
			disabled={!valid}
			onClose={onClose}
			onSubmit={submit}
			submitLabel="Apply"
			submitting={submitting}
			title="Change permissions"
		>
			<div className="grid grid-cols-[auto_repeat(3,1fr)] items-center gap-x-4 gap-y-2 text-xs">
				<span />
				{MODE_BITS.map((bit) => (
					<span className="text-center text-muted-foreground" key={bit}>
						{bit}
					</span>
				))}
				{MODE_CLASSES.map((cls, row) => (
					<div className="contents" key={cls}>
						<span className="font-medium">{cls}</span>
						{MODE_BITS.map((bit, col) => (
							<div className="flex justify-center" key={bit}>
								<ModeCheckbox
									checked={flags[row]?.[col] ?? false}
									col={col}
									onToggle={onToggle}
									row={row}
								/>
							</div>
						))}
					</div>
				))}
			</div>
			<Field
				error={valid ? null : "Use 3 or 4 octal digits, e.g. 644"}
				hint={valid ? modeToString(mode.value) : undefined}
				id={id}
				label="Octal mode"
			>
				<Input
					className="w-24"
					id={id}
					inputMode="numeric"
					maxLength={4}
					onChange={mode.onChange}
					value={mode.value}
				/>
			</Field>
		</DialogShell>
	);
}
