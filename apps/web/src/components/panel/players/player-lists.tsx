"use client";

import type { PlayerAction } from "@alchemy/shared/players";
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
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Input } from "@alchemy/ui/components/input";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@alchemy/ui/components/tabs";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus, Undo2, X } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	inverseListAction,
	listEntryInput,
	PLAYER_ACTION_LABELS,
} from "@/lib/panel/players";
import {
	filterListEntries,
	isSourceGame,
	listAddAction,
	type PlayerList,
	type PlayerListEntry,
	parsePlayerNames,
	targetInput,
} from "@/lib/panel/players-pro";
import {
	bulkQuestion,
	entryCountLabel,
	selectionState,
	toggleSelected,
} from "@/lib/panel/players-pro-rows";
import { panelKeys } from "@/lib/panel/queries";

import { usePanel } from "../panel-context";
import { type PendingReason, PlayerReasonDialog } from "./player-action-dialog";
import { usePlayerAction, usePlayerBatch } from "./use-player-action";

type Batch = ReturnType<typeof usePlayerBatch>;

const NEWLINES = /[\r\n]+/g;
const HAS_NEWLINE = /[\r\n]/;
const NO_SELECTION: ReadonlySet<string> = new Set();

function entryKey(entry: PlayerListEntry): string {
	return `${entry.name.toLowerCase()}|${entry.uuid ?? ""}`;
}

function EntryRow({
	listKey,
	entry,
	checked,
	disabled,
	onToggle,
}: {
	listKey: string;
	entry: PlayerListEntry;
	checked: boolean;
	disabled: boolean;
	onToggle: (key: string) => void;
}) {
	const { server } = usePanel();
	const mutation = usePlayerAction();
	const input = listEntryInput(server.gameId, listKey, entry);
	const action = inverseListAction(server.gameId, listKey);
	const key = entryKey(entry);
	const onClick = useCallback(() => {
		if (input) {
			mutation.mutate(input);
		}
	}, [input, mutation]);
	const onCheckedChange = useCallback(() => onToggle(key), [key, onToggle]);
	const canAct = Boolean(input && action);
	return (
		<li
			className="-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-card data-[state=selected]:bg-foreground/[0.06]"
			data-state={checked ? "selected" : undefined}
		>
			{canAct ? (
				<Checkbox
					aria-label={`Select ${entry.name}`}
					checked={checked}
					disabled={disabled}
					onCheckedChange={onCheckedChange}
				/>
			) : null}
			<div className="min-w-0 flex-1">
				<p className="truncate font-medium text-sm">{entry.name}</p>
				{entry.uuid || entry.detail ? (
					<p className="truncate text-muted-foreground text-xs">
						{[entry.detail, entry.uuid].filter(Boolean).join(" · ")}
					</p>
				) : null}
			</div>
			{input && action ? (
				<Button
					disabled={disabled || mutation.isPending}
					onClick={onClick}
					size="xs"
					variant="outline"
				>
					{mutation.isPending ? (
						<Loader2 className="animate-spin" />
					) : (
						<Undo2 />
					)}
					{PLAYER_ACTION_LABELS[action]}
				</Button>
			) : null}
		</li>
	);
}

/** One field that takes one name or a pasted list of names. */
function AddToList({
	list,
	action,
	batch,
	addRef,
}: {
	list: PlayerList;
	action: PlayerAction;
	batch: Batch;
	addRef: React.RefObject<HTMLInputElement | null>;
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

function ListPanel({
	list,
	query,
	addRef,
}: {
	list: PlayerList;
	query: string;
	addRef: React.RefObject<HTMLInputElement | null>;
}) {
	const { server } = usePanel();
	const { gameId } = server;
	const batch = usePlayerBatch();
	const removeAction = inverseListAction(gameId, list.key);
	const addAction = listAddAction(gameId, list.key);
	const [selected, setSelected] = useState(NO_SELECTION);
	const [confirming, setConfirming] = useState(false);

	const visible = useMemo(
		() => filterListEntries(list.entries, query),
		[list.entries, query]
	);
	const removable = useMemo(
		() =>
			visible.filter(
				(entry) => listEntryInput(gameId, list.key, entry) !== null
			),
		[gameId, list.key, visible]
	);
	const ids = useMemo(() => removable.map(entryKey), [removable]);
	const chosen = useMemo(
		() => removable.filter((entry) => selected.has(entryKey(entry))),
		[removable, selected]
	);
	const state = selectionState(selected, ids);

	const onToggle = useCallback(
		(key: string) => setSelected((current) => toggleSelected(current, key)),
		[]
	);
	const onToggleAll = useCallback(
		() => setSelected(state === "all" ? NO_SELECTION : new Set(ids)),
		[ids, state]
	);
	const clear = useCallback(() => setSelected(NO_SELECTION), []);
	const removeChosen = useCallback(() => {
		const inputs = chosen
			.map((entry) => listEntryInput(gameId, list.key, entry))
			.filter((input) => input !== null);
		setConfirming(false);
		setSelected(NO_SELECTION);
		batch.run(inputs);
	}, [batch, chosen, gameId, list.key]);
	const onRemove = useCallback(() => {
		if (chosen.length > 1) {
			setConfirming(true);
		} else {
			removeChosen();
		}
	}, [chosen.length, removeChosen]);

	let rows: React.ReactNode;
	if (list.entries.length === 0) {
		rows = (
			<p className="py-6 text-center text-muted-foreground text-sm">
				<span className="font-medium">{list.path}</span> is empty.
			</p>
		);
	} else if (visible.length === 0) {
		rows = (
			<p className="py-6 text-center text-muted-foreground text-sm">
				Nothing in this list matches "{query.trim()}".
			</p>
		);
	} else {
		rows = (
			<ul>
				{visible.map((entry) => (
					<EntryRow
						checked={selected.has(entryKey(entry))}
						disabled={batch.running}
						entry={entry}
						key={entryKey(entry)}
						listKey={list.key}
						onToggle={onToggle}
					/>
				))}
			</ul>
		);
	}

	const question = removeAction
		? bulkQuestion(removeAction, chosen.length)
		: null;
	return (
		<div>
			<div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 pb-2">
				{removeAction && ids.length > 0 ? (
					<Checkbox
						aria-label="Select all"
						checked={state === "all"}
						disabled={batch.running}
						indeterminate={state === "some"}
						onCheckedChange={onToggleAll}
					/>
				) : null}
				{removeAction && chosen.length > 0 ? (
					<div className="flex items-center gap-1">
						<span className="mr-1 font-medium text-xs">
							{chosen.length} selected
						</span>
						<Button
							disabled={batch.running}
							onClick={onRemove}
							size="xs"
							variant="ghost"
						>
							<Undo2 /> {PLAYER_ACTION_LABELS[removeAction]}
						</Button>
						<Button
							aria-label="Clear selection"
							onClick={clear}
							size="icon-xs"
							variant="ghost"
						>
							<X />
						</Button>
					</div>
				) : (
					<span className="text-muted-foreground text-xs tabular-nums">
						{entryCountLabel(visible.length, list.entries.length)}
					</span>
				)}
				{addAction ? (
					<AddToList
						action={addAction}
						addRef={addRef}
						batch={batch}
						list={list}
					/>
				) : null}
			</div>
			{rows}
			<AlertDialog onOpenChange={setConfirming} open={confirming}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{question?.title}</AlertDialogTitle>
						<AlertDialogDescription>{question?.body}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction onClick={removeChosen}>
							{removeAction ? PLAYER_ACTION_LABELS[removeAction] : "Remove"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/**
 * The list files (ops, whitelist, bans): search, add one name or a pasted
 * list, and take entries off again one by one or as a selection.
 */
export function PlayerLists({
	query = "",
	addRef,
	tab,
	onTab,
}: {
	query?: string;
	addRef: React.RefObject<HTMLInputElement | null>;
	/** Key of the open list; the first one when null. */
	tab: string | null;
	onTab: (key: string) => void;
}) {
	const { server } = usePanel();
	const listsQuery = useQuery({
		queryFn: () => api.players.lists(server.id),
		queryKey: panelKeys.playerLists(server.id),
		refetchInterval: 60_000,
	});
	const lists = listsQuery.data?.lists ?? [];
	const open = lists.find((list) => list.key === tab)?.key ?? lists[0]?.key;
	const searching = query.trim().length > 0;

	let body: React.ReactNode;
	if (listsQuery.isPending) {
		body = <Skeleton className="h-32" />;
	} else if (listsQuery.isError) {
		body = (
			<p className="text-muted-foreground text-sm">
				Couldn't read the list files: {errorMessage(listsQuery.error)}
			</p>
		);
	} else if (lists.length === 0) {
		body = (
			<p className="text-muted-foreground text-sm">
				This game has no player list files.
			</p>
		);
	} else {
		body = (
			<Tabs onValueChange={onTab} value={open}>
				<TabsList className="max-w-full justify-start overflow-x-auto">
					{lists.map((list) => (
						<TabsTrigger key={list.key} value={list.key}>
							{list.label}
							<span className="text-muted-foreground text-xs tabular-nums">
								{searching
									? filterListEntries(list.entries, query).length
									: list.entries.length}
							</span>
						</TabsTrigger>
					))}
				</TabsList>
				{lists.map((list) => (
					<TabsContent key={list.key} value={list.key}>
						<ListPanel addRef={addRef} list={list} query={query} />
					</TabsContent>
				))}
			</Tabs>
		);
	}

	return (
		<Card className="mt-8" variant="plain">
			<CardHeader>
				<CardTitle>Lists</CardTitle>
				<CardDescription>
					Operators, whitelist and bans as stored in the server's files.
				</CardDescription>
			</CardHeader>
			<CardContent className="py-4">{body}</CardContent>
		</Card>
	);
}
