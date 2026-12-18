"use client";

import {
	EGG_FILE_MAX_BYTES,
	eggToCustomGame,
} from "@alchemy/shared/egg-custom-game";
import type { GameDefinition } from "@alchemy/shared/games";
import { isCustomGameId } from "@alchemy/shared/games-custom";
import { Button } from "@alchemy/ui/components/button";
import { FileUp } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { docsHref } from "@/lib/site";

interface ImportNote {
	kind: "done" | "refused";
	lines: string[];
}

const GUIDE = docsHref("/docs/panel/bring-your-own-game");

/** What an egg file gives, or why it gives nothing. */
async function readEgg(file: File) {
	if (file.size > EGG_FILE_MAX_BYTES) {
		return { ok: false as const, reasons: ["the file is larger than 512 KB"] };
	}
	let raw: unknown;
	try {
		raw = JSON.parse(await file.text());
	} catch {
		return { ok: false as const, reasons: ["the file is not JSON"] };
	}
	return eggToCustomGame(raw);
}

/**
 * Bring your own game: fill the app id, start command and stop signal from
 * a Pterodactyl egg file. The file is read in the browser and never sent;
 * the values land in the fields below, where the customer checks them and
 * the API checks them again.
 */
export function CustomGameImport({
	game,
	onVariableChange,
}: {
	game: GameDefinition;
	onVariableChange: (key: string, value: string) => void;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	const [note, setNote] = useState<ImportNote | null>(null);
	const pick = useCallback(() => inputRef.current?.click(), []);
	const onFile = useCallback(
		async (event: React.ChangeEvent<HTMLInputElement>) => {
			const file = event.target.files?.[0];
			event.target.value = "";
			if (!file) {
				return;
			}
			const result = await readEgg(file);
			if (!result.ok) {
				setNote({ kind: "refused", lines: result.reasons });
				return;
			}
			for (const [key, value] of Object.entries(result.values)) {
				onVariableChange(key, value);
			}
			setNote({ kind: "done", lines: result.notes });
		},
		[onVariableChange]
	);
	if (!isCustomGameId(game.id)) {
		return null;
	}
	return (
		<div className="mb-5 rounded-lg border bg-muted/30 p-4">
			<p className="text-[13px] text-muted-foreground">
				Fill in the Steam app id and the start command of the server, or import
				them from a Pterodactyl egg. Only dedicated servers that download from
				Steam without an account run here.
				{GUIDE ? (
					<>
						{" "}
						<a
							className="text-foreground underline underline-offset-2"
							href={GUIDE}
						>
							How it works
						</a>
					</>
				) : null}
			</p>
			<input
				accept=".json,application/json"
				className="sr-only"
				onChange={onFile}
				ref={inputRef}
				tabIndex={-1}
				type="file"
			/>
			<Button className="mt-3" onClick={pick} size="sm" variant="outline">
				<FileUp />
				Import a Pterodactyl egg
			</Button>
			{note ? (
				<div
					aria-live="polite"
					className={
						note.kind === "refused"
							? "mt-3 text-[13px] text-destructive"
							: "mt-3 text-[13px] text-muted-foreground"
					}
				>
					<p>
						{note.kind === "refused"
							? "This egg cannot be used:"
							: "The egg's values are filled in below. Check them before you deploy."}
					</p>
					{note.lines.length > 0 ? (
						<ul className="mt-1 list-disc space-y-0.5 pl-5">
							{note.lines.map((line) => (
								<li key={line}>{line}</li>
							))}
						</ul>
					) : null}
				</div>
			) : null}
		</div>
	);
}
