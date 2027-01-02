"use client";

import type { PlayerAction } from "@alchemy/shared/players";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { Loader2, Plus } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";

import {
	isSourceGame,
	type PlayerList,
	parsePlayerNames,
	targetInput,
} from "@/lib/panel/players-pro";

import { usePanel } from "../panel-context";
import { type PendingReason, PlayerReasonDialog } from "./player-action-dialog";
import type { usePlayerBatch } from "./use-player-action";

type PlayerBatch = ReturnType<typeof usePlayerBatch>;

const NEWLINES = /[\r\n]+/g;
const HAS_NEWLINE = /[\r\n]/;

/** One field that takes one name or a pasted list of names. */
export function AddToList({
	list,
	action,
	batch,
	addRef,
}: {
	list: PlayerList;
	action: PlayerAction;
	batch: PlayerBatch;
	addRef: React.RefObject<HTMLInputElement | null> | undefined;
}) {
	const { server } = usePanel();
	const { gameId } = server;
	const hintId = useId();
	const [text, setText] = useState("");
	const [banning, setBanning] = useState<PendingReason | null>(null);
	const parsed = useMemo(() => parsePlayerNames(text, gameId), [gameId, text]);
	const count = parsed.valid.length;

	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setText(event.target.value),
		[]
	);
	// A one-line field drops line breaks, which would glue pasted names together.
	const onPaste = useCallback(
		(event: React.ClipboardEvent<HTMLInputElement>) => {
			const pasted = event.clipboardData.getData("text");
			if (!HAS_NEWLINE.test(pasted)) {
				return;
			}
			event.preventDefault();
			const joined = pasted.trim().replace(NEWLINES, ", ");
			setText((current) =>
				current.trim() ? `${current.trim()}, ${joined}` : joined
			);
		},
		[]
	);
	const send = useCallback(
		(reason?: string) => {
			batch.run(
				parsed.valid.map((name) => targetInput(gameId, action, name, reason))
			);
			// What could not be sent stays in the field to be fixed.
			setText(parsed.invalid.join(", "));
		},
		[action, batch, gameId, parsed]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			const [first] = parsed.valid;
			if (!first) {
				return;
			}
			if (action === "ban") {
				setBanning({
					action,
					name: count === 1 ? first : `${count} players`,
				});
				return;
			}
			send();
		},
		[action, count, parsed.valid, send]
	);
	const cancelBan = useCallback(() => setBanning(null), []);
	const confirmBan = useCallback(
		(reason: string) => {
			setBanning(null);
			send(reason);
		},
		[send]
	);

	const source = isSourceGame(gameId);
	const verb = action === "ban" ? "Ban" : "Add";
	const hasHint = parsed.invalid.length > 0;
	return (
		<form
			className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap"
			onSubmit={onSubmit}
		>
			{hasHint ? (
				<p className="w-full text-destructive text-xs sm:w-auto" id={hintId}>
					Not a valid {source ? "SteamID" : "name"}:{" "}
					{parsed.invalid.slice(0, 3).join(", ")}
					{parsed.invalid.length > 3
						? ` and ${parsed.invalid.length - 3} more`
						: ""}
				</p>
			) : null}
			<Input
				aria-describedby={hasHint ? hintId : undefined}
				aria-invalid={hasHint && count === 0 ? true : undefined}
				aria-label={`${verb === "Ban" ? "Ban" : "Add to"} ${list.label.toLowerCase()}`}
				autoComplete="off"
				className="h-8 min-w-0 flex-1 sm:w-64 sm:flex-none"
				onChange={onChange}
				onPaste={onPaste}
				placeholder={
					source ? "SteamID, or paste several" : "Name, or paste several"
				}
				ref={addRef}
				spellCheck={false}
				value={text}
			/>
			<Button
				disabled={count === 0 || batch.running}
				size="sm"
				type="submit"
				variant="outline"
			>
				{batch.running ? <Loader2 className="animate-spin" /> : <Plus />}
				{batch.progress
					? `${batch.progress.done} of ${batch.progress.total}`
					: `${verb}${count > 1 ? ` ${count}` : ""}`}
			</Button>
			<PlayerReasonDialog
				busy={false}
				onCancel={cancelBan}
				onConfirm={confirmBan}
				pending={banning}
			/>
		</form>
	);
}
