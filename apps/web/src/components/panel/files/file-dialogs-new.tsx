"use client";

import { Input } from "@alchemy/ui/components/input";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { joinPath, validateFileName } from "@/lib/panel/paths";
import { findPullClash } from "@/lib/panel/upload-clashes";

import {
	type DialogProps,
	DialogShell,
	Field,
	useSubmit,
	useTextInput,
} from "./file-dialog-shell";
import { useFileOps } from "./use-file-ops";

export function NewEntryDialog({
	kind,
	dir,
	serverId,
	onClose,
	onCreatedFile,
}: DialogProps & {
	kind: "new-file" | "new-folder";
	onCreatedFile: (path: string) => void;
}) {
	const id = useId();
	const name = useTextInput("");
	const { run } = useFileOps(serverId);
	const error = validateFileName(name.value);
	const isFile = kind === "new-file";
	const action = useCallback(async () => {
		const path = joinPath(dir, name.value.trim());
		const ok = await run(
			() =>
				isFile
					? api.files.write(serverId, path, "", { createOnly: true })
					: api.files.mkdir(serverId, path),
			{
				dirs: [dir],
				error: isFile ? "Could not create file" : "Could not create folder",
				success: isFile ? undefined : `Created ${name.value.trim()}`,
			}
		);
		if (ok && isFile) {
			onCreatedFile(path);
		}
		return ok;
	}, [dir, isFile, name.value, onCreatedFile, run, serverId]);
	const { submit, submitting } = useSubmit(action, onClose);
	return (
		<DialogShell
			description={`In /${dir}`}
			disabled={Boolean(error)}
			onClose={onClose}
			onSubmit={submit}
			submitLabel="Create"
			submitting={submitting}
			title={isFile ? "New file" : "New folder"}
		>
			<Field error={name.value ? error : null} id={id} label="Name">
				<Input
					aria-invalid={name.value && error ? true : undefined}
					autoComplete="off"
					autoFocus
					id={id}
					onChange={name.onChange}
					placeholder={isFile ? "config.yml" : "plugins"}
					spellCheck={false}
					value={name.value}
				/>
			</Field>
		</DialogShell>
	);
}

function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}

function pullLabel(submitting: boolean, replaces: boolean): string {
	if (submitting) {
		return "Downloading…";
	}
	return replaces ? "Replace" : "Download";
}

export function PullDialog({ dir, serverId, onClose }: DialogProps) {
	const urlId = useId();
	const nameId = useId();
	const url = useTextInput("");
	const name = useTextInput("");
	const { run } = useFileOps(serverId);
	const source = url.value.trim();
	const fileName = name.value.trim();
	const urlValid = isHttpUrl(source);
	const nameError = fileName ? validateFileName(fileName) : null;
	/** The file that this URL and name would replace, once that was asked. */
	const [clash, setClash] = useState<{ asked: string; path: string } | null>(
		null
	);
	const asked = `${source}\n${fileName}`;
	const replaced = clash?.asked === asked ? clash.path : null;
	const action = useCallback(async () => {
		if (replaced === null) {
			try {
				const path = await findPullClash(
					{ dir, name: fileName, url: source },
					(folder) => api.files.list(serverId, folder)
				);
				if (path !== null) {
					setClash({ asked, path });
					return false;
				}
			} catch (error) {
				toast.error(`Download failed: ${errorMessage(error)}`);
				return false;
			}
		}
		return run(
			() =>
				api.files.pull(
					serverId,
					source,
					// A directory target makes the agent derive the file name from the URL.
					fileName ? joinPath(dir, fileName) : dir
				),
			{
				dirs: [dir],
				error: "Download failed",
				success: "Download finished on the server",
			}
		);
	}, [asked, dir, fileName, replaced, run, serverId, source]);
	const { submit, submitting } = useSubmit(action, onClose);
	return (
		<DialogShell
			description="The server downloads the file directly — much faster than uploading big mods, maps or modpacks from your computer."
			disabled={!urlValid || Boolean(nameError)}
			onClose={onClose}
			onSubmit={submit}
			submitLabel={pullLabel(submitting, replaced !== null)}
			submitting={submitting}
			title="Pull from URL"
		>
			<Field
				error={url.value && !urlValid ? "Enter an http(s) URL" : null}
				id={urlId}
				label="URL"
			>
				<Input
					autoFocus
					id={urlId}
					onChange={url.onChange}
					placeholder="https://example.com/plugin.jar"
					type="url"
					value={url.value}
				/>
			</Field>
			<Field
				error={
					replaced === null
						? nameError
						: `/${replaced} already exists. Replace it, or enter another name.`
				}
				hint={`Saved into /${dir}. Leave empty to use the name from the URL.`}
				id={nameId}
				label="File name (optional)"
			>
				<Input id={nameId} onChange={name.onChange} value={name.value} />
			</Field>
		</DialogShell>
	);
}
