"use client";

import type { GameId } from "@alchemy/shared/games";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import { cn } from "@alchemy/ui/lib/utils";
import { Bookmark, ChevronRight, History, Loader2, Send } from "lucide-react";
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { Keys } from "@/components/keys";
import { isImeComposing } from "@/lib/ime";
import {
	applyConsoleSuggestion,
	type ConsoleCompletion,
	type ConsoleSuggestion,
	completeConsoleInput,
	consoleCommands,
} from "@/lib/panel/console-commands";
import {
	consoleHistoryKey,
	type HistoryCursor,
	NO_HISTORY_CURSOR,
	parseConsoleHistory,
	pushConsoleHistory,
	searchConsoleHistory,
	stepConsoleHistory,
} from "@/lib/panel/console-history";
import { isPinned, isPinTemplate, pinPrefill } from "@/lib/panel/console-pins";
import {
	joinPastedCommands,
	PASTE_COMMAND_LIMIT,
	splitPastedCommands,
} from "@/lib/panel/console-view";
import type { QuickCommand } from "@/lib/panel/game-helpers";
import { isTypingTarget } from "@/lib/panel/sections";
import { type ConsolePins, SavedCommands } from "./saved-commands";

/** History entries the Ctrl+R list shows. */
const HISTORY_LIST_LIMIT = 50;
/** Pasted lines shown before "and N more". */
const PASTE_PREVIEW_LINES = 4;

const POPUP =
	"absolute bottom-full left-0 z-20 mb-1.5 w-full max-w-lg overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md";

/** Command history of a server, kept in localStorage. */
function useCommandHistory(serverId: string) {
	const [history, setHistory] = useState<string[]>([]);
	useEffect(() => {
		try {
			setHistory(
				parseConsoleHistory(
					window.localStorage.getItem(consoleHistoryKey(serverId))
				)
			);
		} catch {
			setHistory([]);
		}
	}, [serverId]);
	const push = useCallback(
		(command: string) => {
			setHistory((prev) => {
				const next = pushConsoleHistory(prev, command);
				try {
					window.localStorage.setItem(
						consoleHistoryKey(serverId),
						JSON.stringify(next)
					);
				} catch {
					// Storage unavailable (private mode); history stays in memory.
				}
				return next;
			});
		},
		[serverId]
	);
	return { history, push };
}

/** Sends the commands one after another; resolves with how many went out. */
async function sendInOrder(
	commands: readonly string[],
	send: (command: string) => Promise<boolean>,
	index = 0
): Promise<number> {
	const command = commands[index];
	if (command === undefined || !(await send(command))) {
		return index;
	}
	return sendInOrder(commands, send, index + 1);
}

function SuggestionList({
	active,
	completion,
	id,
	onPick,
}: {
	active: number;
	completion: ConsoleCompletion;
	id: string;
	onPick: (suggestion: ConsoleSuggestion) => void;
}) {
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the focus in the command box (scrollbar, footer).
		// biome-ignore lint/a11y/noNoninteractiveElementInteractions: same; the options carry the actions.
		<div className={POPUP} onMouseDown={keepFocus}>
			{completion.items.length > 0 ? (
				<div
					aria-label="Suggestions"
					className="max-h-64 overflow-y-auto py-1"
					id={id}
					role="listbox"
				>
					{completion.items.map((item, index) => (
						<SuggestionOption
							active={index === active}
							id={`${id}-${index}`}
							item={item}
							key={item.value}
							onPick={onPick}
						/>
					))}
				</div>
			) : null}
			<div
				className={cn(
					"flex items-center justify-between gap-3 px-2.5 py-1.5 text-muted-foreground text-xs",
					completion.items.length > 0 && "bg-foreground/[0.03]"
				)}
			>
				<span className="min-w-0 truncate">
					{completion.usage ? (
						<span className="text-foreground">{completion.usage}</span>
					) : null}
					{completion.usage && completion.usageHint ? " · " : null}
					{completion.usageHint}
				</span>
				{completion.items.length > 0 ? (
					<span className="flex shrink-0 items-center gap-1">
						<Keys keys={["Tab"]} /> complete
					</span>
				) : null}
			</div>
		</div>
	);
}

/** Keeps the focus in the command box while a list is clicked. */
function keepFocus(event: React.MouseEvent) {
	event.preventDefault();
}

function SuggestionOption({
	active,
	id,
	item,
	onPick,
}: {
	active: boolean;
	id: string;
	item: ConsoleSuggestion;
	onPick: (suggestion: ConsoleSuggestion) => void;
}) {
	const onClick = useCallback(() => onPick(item), [item, onPick]);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the command box handles the keys (aria-activedescendant).
		<div
			aria-selected={active}
			className={cn(
				"flex cursor-default items-baseline gap-3 px-2.5 py-1 text-sm",
				active && "bg-accent text-accent-foreground"
			)}
			id={id}
			onClick={onClick}
			onMouseDown={keepFocus}
			role="option"
			tabIndex={-1}
		>
			<span className="shrink-0 font-medium">{item.value}</span>
			{item.hint ? (
				<span className="min-w-0 truncate text-muted-foreground text-xs">
					{item.hint}
				</span>
			) : null}
		</div>
	);
}

function HistoryOption({
	active,
	entry,
	id,
	onPick,
}: {
	active: boolean;
	entry: string;
	id: string;
	onPick: (entry: string) => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (active) {
			ref.current?.scrollIntoView({ block: "nearest" });
		}
	}, [active]);
	const onClick = useCallback(() => onPick(entry), [entry, onPick]);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: the command box handles the keys (aria-activedescendant).
		<div
			aria-selected={active}
			className={cn(
				"cursor-default truncate px-2.5 py-1 text-sm",
				active && "bg-accent text-accent-foreground"
			)}
			id={id}
			onClick={onClick}
			onMouseDown={keepFocus}
			ref={ref}
			role="option"
			tabIndex={-1}
		>
			{entry}
		</div>
	);
}

/** Sent commands, newest at the bottom next to the box; typing filters them. */
function HistoryList({
	active,
	entries,
	filtered,
	id,
	onPick,
}: {
	active: number;
	entries: readonly string[];
	filtered: boolean;
	id: string;
	onPick: (entry: string) => void;
}) {
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the focus in the command box (scrollbar, footer).
		// biome-ignore lint/a11y/noNoninteractiveElementInteractions: same; the options carry the actions.
		<div className={POPUP} onMouseDown={keepFocus}>
			<div className="flex items-center justify-between gap-3 bg-foreground/[0.03] px-2.5 py-1.5 text-muted-foreground text-xs">
				<span>Command history</span>
				<span className="flex items-center gap-1">
					Type to filter, <Keys keys={["Enter"]} /> to use
				</span>
			</div>
			{entries.length === 0 ? (
				<p className="px-2.5 py-2 text-muted-foreground text-sm">
					{filtered ? "No command matches." : "No commands sent yet."}
				</p>
			) : (
				<div
					aria-label="Command history"
					className="flex max-h-64 flex-col-reverse overflow-y-auto py-1"
					id={id}
					role="listbox"
				>
					{entries.map((entry, index) => (
						<HistoryOption
							active={index === active}
							entry={entry}
							id={`${id}-${index}`}
							key={entry}
							onPick={onPick}
						/>
					))}
				</div>
			)}
		</div>
	);
}

/** Asks what to do with a paste of several lines. */
function PasteBar({
	commands,
	onCancel,
	onJoin,
	onSendAll,
}: {
	commands: readonly string[];
	onCancel: () => void;
	onJoin: () => void;
	onSendAll: () => void;
}) {
	const tooMany = commands.length > PASTE_COMMAND_LIMIT;
	const rest = commands.length - PASTE_PREVIEW_LINES;
	return (
		<div className={cn(POPUP, "space-y-2 p-2.5")} data-paste-bar="">
			<p aria-live="polite" className="text-sm">
				You pasted {commands.length} lines.
				{tooMany
					? ` Up to ${PASTE_COMMAND_LIMIT} can be sent at once.`
					: " Send each line as its own command?"}
			</p>
			<ol className="space-y-0.5 text-muted-foreground text-xs">
				{commands.slice(0, PASTE_PREVIEW_LINES).map((command, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed preview; lines may repeat.
					<li className="truncate" key={index}>
						{command}
					</li>
				))}
				{rest > 0 ? <li>and {rest} more</li> : null}
			</ol>
			<div className="flex flex-wrap gap-1.5">
				<Button disabled={tooMany} onClick={onSendAll} size="xs">
					Send {commands.length} commands
				</Button>
				<Button onClick={onJoin} size="xs" variant="outline">
					Put on one line
				</Button>
				<Button onClick={onCancel} size="xs" variant="ghost">
					Cancel
				</Button>
			</div>
		</div>
	);
}

type KeyEvent = React.KeyboardEvent<HTMLInputElement>;

/**
 * "/" puts the cursor in the command box from anywhere on the tab. With the
 * log focused (after a click or a selection in it), typing goes to the
 * command box too, as in a terminal. Capture phase: xterm stops keydown.
 */
export function useCommandBoxKeys(
	inputRef: React.RefObject<HTMLInputElement | null>
) {
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const el = inputRef.current;
			const modified = event.ctrlKey || event.metaKey || event.altKey;
			if (modified || !el || el.disabled) {
				return;
			}
			const target = event.target as Element | null;
			const inLog = Boolean(target?.closest?.("[data-console-output]"));
			if (event.key === "/") {
				if (inLog || !isTypingTarget(target)) {
					event.preventDefault();
					el.focus();
				}
			} else if (inLog && event.key.length === 1 && event.key !== " ") {
				// The key itself then lands in the command box.
				el.focus();
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [inputRef]);
}

/**
 * The command box of the console: autocomplete for the game's commands and
 * the players online, history on the arrow keys and Ctrl+R, saved commands,
 * and a question before a paste of several lines is sent.
 */
export function CommandBox({
	canSend,
	consolePins,
	gameId,
	inputRef,
	placeholder,
	players,
	send,
	serverId,
}: {
	canSend: boolean;
	consolePins: ConsolePins;
	gameId: GameId;
	inputRef: React.RefObject<HTMLInputElement | null>;
	placeholder: string;
	/** Names of the players online, for arguments that take a player. */
	players: readonly string[];
	/** Sends one command; resolves false when it failed (and said so). */
	send: (command: string) => Promise<boolean>;
	serverId: string;
}) {
	const id = useId();
	const listId = `${id}-list`;
	const hintId = `${id}-hint`;
	const { history, push } = useCommandHistory(serverId);
	const [value, setValue] = useState("");
	const [sending, setSending] = useState(false);
	const [focused, setFocused] = useState(false);
	const [cursor, setCursor] = useState<HistoryCursor>(NO_HISTORY_CURSOR);
	/** Highlighted suggestion; -1 while the user has not picked one. */
	const [active, setActive] = useState(-1);
	/** Escape hides the suggestions until the text changes. */
	const [dismissed, setDismissed] = useState(false);
	const [historyOpen, setHistoryOpen] = useState(false);
	const [historyActive, setHistoryActive] = useState(0);
	const [pasted, setPasted] = useState<string[] | null>(null);

	const specs = useMemo(() => consoleCommands(gameId), [gameId]);
	const completion = useMemo(
		() => completeConsoleInput(value, specs, players),
		[players, specs, value]
	);
	const matches = useMemo(
		() =>
			historyOpen
				? searchConsoleHistory(history, value, HISTORY_LIST_LIMIT)
				: [],
		[history, historyOpen, value]
	);
	const suggestionsOpen =
		canSend &&
		focused &&
		!dismissed &&
		!historyOpen &&
		pasted === null &&
		cursor.index === null &&
		(completion.items.length > 0 || completion.usage !== null);
	const listOpen =
		(historyOpen && matches.length > 0) ||
		(suggestionsOpen && completion.items.length > 0);

	const edit = useCallback((next: string) => {
		setValue(next);
		setCursor(NO_HISTORY_CURSOR);
		setActive(-1);
		setDismissed(false);
		setHistoryActive(0);
	}, []);
	const focusEnd = useCallback(
		(length: number) => {
			requestAnimationFrame(() => {
				const el = inputRef.current;
				if (el) {
					el.focus();
					el.setSelectionRange(length, length);
				}
			});
		},
		[inputRef]
	);

	const submit = useCallback(
		async (event?: React.FormEvent) => {
			event?.preventDefault();
			const command = value.trim();
			if (!command || sending) {
				return;
			}
			setSending(true);
			const ok = await send(command);
			if (ok) {
				push(command);
				edit("");
			}
			setSending(false);
			inputRef.current?.focus();
		},
		[edit, inputRef, push, send, sending, value]
	);

	const pickSuggestion = useCallback(
		(suggestion: ConsoleSuggestion) => {
			const next = applyConsoleSuggestion(value, completion, suggestion);
			edit(next);
			focusEnd(next.length);
		},
		[completion, edit, focusEnd, value]
	);
	const pickHistory = useCallback(
		(entry: string) => {
			edit(entry);
			setHistoryOpen(false);
			focusEnd(entry.length);
		},
		[edit, focusEnd]
	);
	const toggleHistory = useCallback(() => {
		setHistoryActive(0);
		setHistoryOpen((open) => !open);
		inputRef.current?.focus();
	}, [inputRef]);

	/** Keys while the history list is open. True when the key was used. */
	const historyKey = useCallback(
		(event: KeyEvent): boolean => {
			switch (event.key) {
				case "ArrowUp":
					setHistoryActive((index) =>
						Math.min(Math.max(0, matches.length - 1), index + 1)
					);
					return true;
				case "ArrowDown":
					setHistoryActive((index) => Math.max(0, index - 1));
					return true;
				case "Enter":
				case "Tab": {
					const entry = matches[historyActive];
					if (entry === undefined) {
						setHistoryOpen(false);
					} else {
						pickHistory(entry);
					}
					return true;
				}
				case "Escape":
					setHistoryOpen(false);
					return true;
				default:
					return false;
			}
		},
		[historyActive, matches, pickHistory]
	);

	/** Keys while suggestions show. True when the key was used. */
	const suggestionKey = useCallback(
		(event: KeyEvent): boolean => {
			const { items } = completion;
			if (event.key === "Escape") {
				setDismissed(true);
				return true;
			}
			if (items.length === 0) {
				return false;
			}
			switch (event.key) {
				case "ArrowDown":
					setActive((index) => (index + 1) % items.length);
					return true;
				case "ArrowUp":
					setActive((index) => (index <= 0 ? items.length - 1 : index - 1));
					return true;
				case "Tab": {
					const item = items[Math.max(0, active)];
					if (item) {
						pickSuggestion(item);
					}
					return true;
				}
				case "Enter": {
					// Enter sends what is typed unless a suggestion was picked.
					const item = items[active];
					if (!item) {
						return false;
					}
					pickSuggestion(item);
					return true;
				}
				default:
					return false;
			}
		},
		[active, completion, pickSuggestion]
	);

	/** Up and Down walk the history; Escape empties the box. */
	const browseKey = useCallback(
		(event: KeyEvent): boolean => {
			if (event.key === "Escape") {
				if (value === "") {
					return false;
				}
				edit("");
				return true;
			}
			if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
				return false;
			}
			const step = stepConsoleHistory(
				history,
				cursor,
				event.key === "ArrowUp" ? "older" : "newer",
				value
			);
			if (!step) {
				return false;
			}
			setValue(step.value);
			setCursor(step.cursor);
			focusEnd(step.value.length);
			return true;
		},
		[cursor, edit, focusEnd, history, value]
	);

	const onKeyDown = useCallback(
		(event: KeyEvent) => {
			if (
				isImeComposing(event) ||
				event.altKey ||
				event.metaKey ||
				(event.key === "Tab" && event.shiftKey)
			) {
				return;
			}
			if (event.ctrlKey) {
				// Ctrl+R: search the history, as in a shell.
				if (event.key.toLowerCase() === "r" && !event.shiftKey) {
					event.preventDefault();
					toggleHistory();
				}
				return;
			}
			let used = false;
			if (historyOpen) {
				used = historyKey(event);
			} else if (suggestionsOpen) {
				used = suggestionKey(event) || browseKey(event);
			} else {
				used = browseKey(event);
			}
			if (used) {
				event.preventDefault();
			}
		},
		[
			browseKey,
			historyKey,
			historyOpen,
			suggestionKey,
			suggestionsOpen,
			toggleHistory,
		]
	);

	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => edit(event.target.value),
		[edit]
	);
	const onFocus = useCallback(() => setFocused(true), []);
	const onBlur = useCallback(() => {
		setFocused(false);
		setHistoryOpen(false);
	}, []);

	// A paste of several lines would run together in a one-line box: ask first.
	const pasteAtRef = useRef<[number, number]>([0, 0]);
	const onPaste = useCallback(
		(event: React.ClipboardEvent<HTMLInputElement>) => {
			const commands = splitPastedCommands(event.clipboardData.getData("text"));
			if (commands.length < 2) {
				return;
			}
			event.preventDefault();
			const el = event.currentTarget;
			pasteAtRef.current = [
				el.selectionStart ?? value.length,
				el.selectionEnd ?? value.length,
			];
			setHistoryOpen(false);
			setPasted(commands);
		},
		[value.length]
	);
	const cancelPaste = useCallback(() => {
		setPasted(null);
		inputRef.current?.focus();
	}, [inputRef]);
	const joinPaste = useCallback(() => {
		if (!pasted) {
			return;
		}
		const [start, end] = pasteAtRef.current;
		const joined = joinPastedCommands(pasted);
		const next = `${value.slice(0, start)}${joined}${value.slice(end)}`;
		setPasted(null);
		edit(next);
		focusEnd(start + joined.length);
	}, [edit, focusEnd, pasted, value]);
	const sendPaste = useCallback(async () => {
		if (!pasted || sending) {
			return;
		}
		const commands = pasted;
		setPasted(null);
		setSending(true);
		const sent = await sendInOrder(commands, send);
		setSending(false);
		if (sent === commands.length) {
			toast.success(`Sent ${sent} commands`);
		} else {
			toast.error(`Stopped after ${sent} of ${commands.length} commands`);
		}
		inputRef.current?.focus();
	}, [inputRef, pasted, send, sending]);

	const onPick = useCallback(
		(pin: QuickCommand) => {
			if (isPinTemplate(pin.command)) {
				const prefix = pinPrefill(pin.command);
				edit(prefix);
				focusEnd(prefix.length);
				return;
			}
			return send(pin.command);
		},
		[edit, focusEnd, send]
	);

	const pinned = isPinned(consolePins.pins, value);
	const togglePin = consolePins.toggle;
	const onTogglePin = useCallback(() => togglePin(value), [togglePin, value]);

	let activeId: string | undefined;
	if (historyOpen && matches.length > 0) {
		activeId = `${listId}-${historyActive}`;
	} else if (suggestionsOpen && active >= 0) {
		activeId = `${listId}-${active}`;
	}

	return (
		<div className="space-y-2 p-3">
			<SavedCommands
				consolePins={consolePins}
				disabled={!canSend}
				onPick={onPick}
			/>
			<form className="flex items-center gap-1.5 sm:gap-2" onSubmit={submit}>
				<div className="relative min-w-0 flex-1">
					{pasted ? (
						<PasteBar
							commands={pasted}
							onCancel={cancelPaste}
							onJoin={joinPaste}
							onSendAll={sendPaste}
						/>
					) : null}
					{historyOpen ? (
						<HistoryList
							active={historyActive}
							entries={matches}
							filtered={value.trim() !== ""}
							id={listId}
							onPick={pickHistory}
						/>
					) : null}
					{suggestionsOpen ? (
						<SuggestionList
							active={active}
							completion={completion}
							id={listId}
							onPick={pickSuggestion}
						/>
					) : null}
					<ChevronRight className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
					<Input
						aria-activedescendant={activeId}
						aria-autocomplete="list"
						aria-controls={listOpen ? listId : undefined}
						aria-describedby={hintId}
						aria-expanded={listOpen}
						aria-keyshortcuts="/ Tab ArrowUp ArrowDown Control+R Escape"
						aria-label="Console command"
						autoCapitalize="off"
						autoComplete="off"
						autoCorrect="off"
						className="pl-7"
						disabled={!canSend}
						maxLength={4096}
						onBlur={onBlur}
						onChange={onChange}
						onFocus={onFocus}
						onKeyDown={onKeyDown}
						onPaste={onPaste}
						placeholder={placeholder}
						ref={inputRef}
						role="combobox"
						spellCheck={false}
						value={value}
					/>
				</div>
				<Button
					aria-label={
						pinned ? "Remove from saved commands" : "Save this command"
					}
					aria-pressed={pinned}
					disabled={!value.trim()}
					onClick={onTogglePin}
					size="icon"
					title={pinned ? "Remove from saved commands" : "Save this command"}
					type="button"
					variant="ghost"
				>
					<Bookmark className={cn(pinned && "fill-current")} />
				</Button>
				<Button
					aria-expanded={historyOpen}
					aria-keyshortcuts="Control+R"
					aria-label="Command history"
					disabled={!canSend}
					onClick={toggleHistory}
					onMouseDown={keepFocus}
					size="icon"
					title="Command history (Ctrl R)"
					type="button"
					variant="ghost"
				>
					<History />
				</Button>
				<Button
					aria-label="Send"
					disabled={!canSend || sending || !value.trim()}
					type="submit"
				>
					{sending ? <Loader2 className="animate-spin" /> : <Send />}
					<span className="hidden sm:inline">Send</span>
				</Button>
			</form>
			<p className="sr-only" id={hintId}>
				Tab completes a command. Up and down arrows browse the command history,
				Control R searches it. Escape clears the input.
			</p>
		</div>
	);
}
