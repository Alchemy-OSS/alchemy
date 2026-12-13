"use client";

import type {
	SourceModTarget,
	SourcePlugin,
} from "@alchemy/shared/source-mods";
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
import { Progress } from "@alchemy/ui/components/progress";
import { cn } from "@alchemy/ui/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { FolderOpen, Loader2, Upload, X } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import {
	type ChangeEvent,
	type DragEvent,
	useCallback,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	dragHasFiles,
	filesFromDataTransfer,
	filesFromInput,
	type PendingUpload,
} from "@/lib/panel/dropped-files";
import {
	checkPluginFiles,
	MAX_PLUGIN_UPLOAD_BYTES,
	type PluginFileCandidate,
	type PluginFileRefusal,
	pluginUploadBlock,
	pluginUploadBlockText,
} from "@/lib/panel/plugin-upload";
import { panelKeys } from "@/lib/panel/queries";
import { pluginTitle } from "@/lib/panel/source-mods";

import { usePanel } from "../panel-context";
import type { SourceModChange } from "./use-source-mod-actions";

type Candidate = PluginFileCandidate & { file: File };

function candidates(uploads: PendingUpload[]): Candidate[] {
	return uploads.map((upload) => ({
		file: upload.file,
		name: upload.file.name,
		relativeDir: upload.relativeDir,
		size: upload.file.size,
	}));
}

/** Cancel button of the "Replace?" dialog: new files still go up. */
function keepLabel(
	pending: { accepted: Candidate[]; replacing: Candidate[] } | null
): string {
	if (!pending || pending.accepted.length === 0) {
		return "Cancel";
	}
	return pending.replacing.length === 1
		? "Keep the old one"
		: "Keep the old ones";
}

/**
 * Upload SourceMod plugins straight from the Plugins list: pick or drop
 * .smx files and they go into the plugins folder through the same upload
 * route as the Files tab.
 */
export function PluginUpload({
	onChanged,
	plugins,
	target,
}: {
	onChanged: (change: SourceModChange) => void;
	plugins: SourcePlugin[];
	target: SourceModTarget;
}) {
	const { basePath, can, server } = usePanel();
	const queryClient = useQueryClient();
	const inputRef = useRef<HTMLInputElement>(null);
	const [dragging, setDragging] = useState(false);
	const [refused, setRefused] = useState<PluginFileRefusal[]>([]);
	const [pending, setPending] = useState<{
		accepted: Candidate[];
		replacing: Candidate[];
	} | null>(null);
	const [progress, setProgress] = useState<number | null>(null);
	const uploading = progress !== null;

	const block = pluginUploadBlock({
		canWriteFiles: can("files.write"),
		framework: target.framework,
		frameworkInstalled: true,
	});

	const upload = useCallback(
		async (files: Candidate[]) => {
			if (files.length === 0) {
				return;
			}
			setProgress(0);
			try {
				await api.files.upload(
					server.id,
					target.pluginsDir,
					files.map((item) => item.file),
					setProgress
				);
				await queryClient.invalidateQueries({
					queryKey: panelKeys.sourceMods(server.id),
				});
				toast.success(
					files.length === 1
						? `Uploaded ${pluginTitle(files[0]?.name ?? "")}`
						: `Uploaded ${files.length} plugins`
				);
				onChanged({ notes: [], pluginsOnly: true });
			} catch (error) {
				toast.error(`Upload failed: ${errorMessage(error)}`);
			} finally {
				setProgress(null);
			}
		},
		[onChanged, queryClient, server.id, target.pluginsDir]
	);

	const take = useCallback(
		(uploads: PendingUpload[]) => {
			const result = checkPluginFiles(candidates(uploads), {
				maxBytes: MAX_PLUGIN_UPLOAD_BYTES,
				plugins,
			});
			setRefused(result.refused);
			if (result.replacing.length > 0) {
				setPending({ accepted: result.accepted, replacing: result.replacing });
				return;
			}
			upload(result.accepted);
		},
		[plugins, upload]
	);

	const choose = useCallback(() => inputRef.current?.click(), []);
	const onInput = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => {
			take(filesFromInput(event.target.files));
			event.target.value = "";
		},
		[take]
	);
	const onDragOver = useCallback(
		(event: DragEvent) => {
			if (uploading || !dragHasFiles(event)) {
				return;
			}
			event.preventDefault();
			setDragging(true);
		},
		[uploading]
	);
	const onDragLeave = useCallback(() => setDragging(false), []);
	const onDrop = useCallback(
		(event: DragEvent) => {
			if (uploading || !dragHasFiles(event)) {
				return;
			}
			event.preventDefault();
			setDragging(false);
			filesFromDataTransfer(event.dataTransfer).then(take);
		},
		[take, uploading]
	);

	const replaceAll = useCallback(() => {
		if (pending) {
			upload([...pending.accepted, ...pending.replacing]);
		}
		setPending(null);
	}, [pending, upload]);
	const keepOld = useCallback(() => {
		if (pending) {
			upload(pending.accepted);
		}
		setPending(null);
	}, [pending, upload]);
	const clearRefused = useCallback(() => setRefused([]), []);
	const onDialogOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setPending(null);
		}
	}, []);

	if (block) {
		return (
			<p className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-muted-foreground text-sm">
				{pluginUploadBlockText(block, target.framework)}
				{block === "folders" ? (
					<Link
						className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
						href={
							`${basePath}/files?path=${encodeURIComponent(target.pluginsDir)}` as Route
						}
					>
						<FolderOpen className="size-4" /> Open the plugins folder
					</Link>
				) : null}
			</p>
		);
	}

	return (
		<div className="grid gap-2">
			{/* biome-ignore lint/a11y: drop target only; the Upload plugin button inside is the keyboard path */}
			<div
				className={cn(
					"flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center transition-colors sm:flex-row sm:text-left",
					dragging && "border-primary bg-primary/5"
				)}
				onDragLeave={onDragLeave}
				onDragOver={onDragOver}
				onDrop={onDrop}
			>
				<span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
					<Upload className="size-4" />
				</span>
				<div className="min-w-0 flex-1">
					<p className="font-medium text-sm">
						{dragging ? "Drop to upload" : "Add a plugin"}
					</p>
					<p className="text-muted-foreground text-xs">
						Drop .smx files here or choose them. They go into{" "}
						<code className="font-sans">{target.pluginsDir}/</code>.
					</p>
				</div>
				<Button disabled={uploading} onClick={choose} size="sm">
					{uploading ? <Loader2 className="animate-spin" /> : <Upload />}
					{uploading ? "Uploading" : "Upload plugin"}
				</Button>
				<input
					accept=".smx"
					className="hidden"
					multiple
					onChange={onInput}
					ref={inputRef}
					type="file"
				/>
			</div>
			{uploading ? (
				<Progress aria-label="Upload progress" value={(progress ?? 0) * 100} />
			) : null}
			{refused.length > 0 ? (
				<div className="flex items-start gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm">
					<ul className="grid flex-1 gap-1">
						{refused.map((item) => (
							<li key={`${item.name}:${item.reason}`}>
								<span className="font-medium">{item.name}</span>
								<span className="text-muted-foreground"> {item.reason}</span>
							</li>
						))}
					</ul>
					<Button
						aria-label="Dismiss"
						onClick={clearRefused}
						size="icon-sm"
						variant="ghost"
					>
						<X />
					</Button>
				</div>
			) : null}
			<AlertDialog onOpenChange={onDialogOpenChange} open={pending !== null}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Replace existing plugins?</AlertDialogTitle>
						<AlertDialogDescription>
							{pending?.replacing
								.map((item) => pluginTitle(item.name))
								.join(", ")}{" "}
							{pending?.replacing.length === 1 ? "is" : "are"} already on the
							server. Replacing keeps the plugin's settings.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel onClick={keepOld}>
							{keepLabel(pending)}
						</AlertDialogCancel>
						<AlertDialogAction onClick={replaceAll}>Replace</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
