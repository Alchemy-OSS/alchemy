import { errorMessage } from "@/lib/errors";

import { isEmptyDirMarker, type PendingUpload } from "./dropped-files";
import { joinPath } from "./paths";
import { rateLimitWait } from "./rate-limit";

/** Parallel uploads (each file is its own request so progress is per-file). */
const CONCURRENCY = 3;

export type UploadStatus = "queued" | "uploading" | "done" | "error";

export interface UploadItem {
	error?: string;
	/** Present for files; null for "create empty folder" items. */
	file: File | null;
	id: string;
	/** Display path relative to the drop target, e.g. "plugins/foo.jar". */
	label: string;
	/** 0..1 */
	progress: number;
	size: number;
	status: UploadStatus;
	/** Destination directory (relative to the data root). */
	targetDir: string;
}

interface UploadRunnerOptions {
	/** Runs `run` after `ms`; returns how to cancel it. */
	later: (run: () => void, ms: number) => () => void;
	onChange: (items: UploadItem[]) => void;
	/** The queue drained; `dirs` received files. */
	onSettled: (dirs: string[]) => void;
	send: (
		item: UploadItem,
		onProgress: (fraction: number) => void
	) => Promise<unknown>;
}

let nextId = 0;

/** Still to be uploaded, or on its way. */
export function isPendingUpload(item: UploadItem): boolean {
	return item.status === "queued" || item.status === "uploading";
}

/**
 * The upload queue behind `useUploads`. When the API answers "too many
 * requests", the file goes back in the queue and no other one starts until
 * the time the API named is over. It goes on when the view is left, such as
 * for the editor.
 */
export class UploadRunner {
	#cancelResume: (() => void) | null = null;
	#items: UploadItem[] = [];
	readonly #options: UploadRunnerOptions;
	#paused = false;
	#running = 0;
	readonly #touchedDirs = new Set<string>();

	constructor(options: UploadRunnerOptions) {
		this.#options = options;
	}

	readonly enqueue = (uploads: PendingUpload[], baseDir: string): void => {
		if (uploads.length === 0) {
			return;
		}
		const added = uploads.map((upload): UploadItem => {
			nextId += 1;
			const marker = isEmptyDirMarker(upload);
			return {
				file: marker ? null : upload.file,
				id: `upload-${nextId}`,
				label: marker
					? `${upload.relativeDir}/`
					: joinPath(upload.relativeDir, upload.file.name),
				progress: 0,
				size: marker ? 0 : upload.file.size,
				status: "queued",
				targetDir: joinPath(baseDir, upload.relativeDir),
			};
		});
		this.#setItems([...this.#items, ...added]);
		this.#pump();
	};

	readonly retry = (id: string): void => {
		this.#update(id, { error: undefined, progress: 0, status: "queued" });
		this.#pump();
	};

	readonly retryFailed = (): void => {
		this.#setItems(
			this.#items.map((item) =>
				item.status === "error"
					? { ...item, error: undefined, progress: 0, status: "queued" }
					: item
			)
		);
		this.#pump();
	};

	readonly clearFinished = (): void => {
		this.#setItems(this.#items.filter(isPendingUpload));
	};

	readonly dismiss = (id: string): void => {
		this.#setItems(
			this.#items.filter(
				(item) => item.id !== id || item.status === "uploading"
			)
		);
		// During a pause nothing else notices that the last file is gone.
		if (this.#touchedDirs.size > 0) {
			this.#settle();
		}
	};

	#setItems(items: UploadItem[]): void {
		this.#items = items;
		this.#options.onChange(items);
	}

	#update(id: string, patch: Partial<UploadItem>): void {
		this.#setItems(
			this.#items.map((item) => (item.id === id ? { ...item, ...patch } : item))
		);
	}

	#pump(): void {
		while (!this.#paused && this.#running < CONCURRENCY) {
			const next = this.#items.find((item) => item.status === "queued");
			if (!next) {
				break;
			}
			this.#running += 1;
			// Mark immediately so the next loop iteration skips it.
			this.#update(next.id, {
				error: undefined,
				progress: 0,
				status: "uploading",
			});
			this.#run(next).finally(() => {
				this.#running -= 1;
				this.#settle();
				this.#pump();
			});
		}
	}

	async #run(item: UploadItem): Promise<void> {
		try {
			await this.#options.send(item, (progress) =>
				this.#update(item.id, { progress })
			);
			this.#touchedDirs.add(item.targetDir);
			this.#update(item.id, { progress: 1, status: "done" });
		} catch (error) {
			const seconds = rateLimitWait(error);
			if (seconds === null) {
				this.#update(item.id, { error: errorMessage(error), status: "error" });
				return;
			}
			this.#update(item.id, { progress: 0, status: "queued" });
			this.#pause(seconds);
		}
	}

	/** The newest answer decides: it knows best how long the wait still is. */
	#pause(seconds: number): void {
		this.#paused = true;
		this.#cancelResume?.();
		this.#cancelResume = this.#options.later(
			() => this.#resume(),
			seconds * 1000
		);
	}

	#resume(): void {
		this.#cancelResume?.();
		this.#cancelResume = null;
		this.#paused = false;
		this.#pump();
	}

	#settle(): void {
		if (this.#running > 0 || this.#items.some(isPendingUpload)) {
			return;
		}
		const dirs = [...this.#touchedDirs];
		this.#touchedDirs.clear();
		this.#options.onSettled(dirs);
	}
}
