"use client";

import type { FileEntry } from "@alchemy/shared/protocol";
import { Input } from "@alchemy/ui/components/input";
import { useCallback, useRef, useState } from "react";
import { isImeComposing } from "@/lib/ime";
import { validateFileName } from "@/lib/panel/paths";
import { FileIcon } from "./file-icon";

/** The name of a row as a text field (F2). Enter saves, Escape cancels. */
export function RenameInput({
	entry,
	onCommit,
	onCancel,
}: {
	entry: FileEntry;
	onCommit: (entry: FileEntry, name: string) => Promise<boolean>;
	onCancel: () => void;
}) {
	const [value, setValue] = useState(entry.name);
	const [busy, setBusy] = useState(false);
	const settled = useRef<boolean>(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const error = validateFileName(value);

	const commit = useCallback(
		async (viaBlur: boolean) => {
			if (settled.current) {
				return;
			}
			const name = value.trim();
			if (name === entry.name || (viaBlur && error)) {
				settled.current = true;
				onCancel();
				return;
			}
			if (error) {
				return;
			}
			settled.current = true;
			setBusy(true);
			const ok = await onCommit(entry, name);
			if (ok) {
				return;
			}
			if (viaBlur) {
				onCancel();
				return;
			}
			settled.current = false;
			setBusy(false);
			inputRef.current?.focus();
		},
		[entry, error, onCancel, onCommit, value]
	);

	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setValue(event.target.value),
		[]
	);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			event.stopPropagation();
			if (event.key === "Enter") {
				event.preventDefault();
				if (!isImeComposing(event)) {
					commit(false);
				}
			} else if (event.key === "Escape") {
				event.preventDefault();
				settled.current = true;
				onCancel();
			}
		},
		[commit, onCancel]
	);
	const onBlur = useCallback(() => {
		commit(true);
	}, [commit]);
	// Select the name without its extension, as a desktop file manager does.
	const onFocus = useCallback((event: React.FocusEvent<HTMLInputElement>) => {
		const el = event.currentTarget;
		const dot = el.value.lastIndexOf(".");
		el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
	}, []);
	const showError = value !== "" && error !== null;
	return (
		<div className="flex min-w-0 items-center gap-2">
			<FileIcon entry={entry} />
			<div className="min-w-0 flex-1">
				<Input
					aria-invalid={showError ? true : undefined}
					aria-label={`New name for ${entry.name}`}
					autoCapitalize="off"
					autoComplete="off"
					autoCorrect="off"
					autoFocus
					className="h-7 px-2 text-[13px]"
					disabled={busy}
					onBlur={onBlur}
					onChange={onChange}
					onFocus={onFocus}
					onKeyDown={onKeyDown}
					ref={inputRef}
					spellCheck={false}
					value={value}
				/>
				{showError ? (
					<p className="mt-1 text-destructive text-xs" role="alert">
						{error}
					</p>
				) : null}
			</div>
		</div>
	);
}
