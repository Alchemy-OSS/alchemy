"use client";

import type { GameId } from "@alchemy/shared/games";
import { Button } from "@alchemy/ui/components/button";
import { Input } from "@alchemy/ui/components/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { cn } from "@alchemy/ui/lib/utils";
import {
	ArrowDown,
	ChevronDown,
	ChevronUp,
	Regex,
	Search,
	X,
} from "lucide-react";
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { isImeComposing } from "@/lib/ime";
import {
	advanceConsoleTotal,
	type ConsoleSearchOptions,
	consoleSearchMatcher,
	isValidConsoleSearch,
	searchStatusText,
} from "@/lib/panel/console";
import {
	CONSOLE_VIEW_FILTER_LABELS,
	CONSOLE_VIEW_FILTERS,
	type ConsoleLevel,
	type ConsoleViewFilter,
	consoleViewEntries,
	isConsoleViewFilter,
} from "@/lib/panel/console-view";
import { newLinesLabel } from "@/lib/panel/console-view-pause";
import type { ConsoleListener } from "@/lib/panel/use-console-buffer";
import type { ConsoleSearchResults } from "./xterm-view";

function filterLabel(value: ConsoleViewFilter): string {
	return CONSOLE_VIEW_FILTER_LABELS[value];
}

/** Filter select of the console toolbar: by level, chat or commands. */
export function ConsoleFilterSelect({
	value,
	onChange,
	options = CONSOLE_VIEW_FILTERS,
}: {
	value: ConsoleViewFilter;
	onChange: (value: ConsoleViewFilter) => void;
	/** Filters this game offers (no Chat or Commands where they make no sense). */
	options?: readonly ConsoleViewFilter[];
}) {
	const onValueChange = useCallback(
		(next: unknown) => {
			if (isConsoleViewFilter(next)) {
				onChange(next);
			}
		},
		[onChange]
	);
	return (
		<Select onValueChange={onValueChange} value={value}>
			<SelectTrigger
				aria-label="Filter console"
				className="h-8 text-xs"
				size="sm"
			>
				<SelectValue>{filterLabel}</SelectValue>
			</SelectTrigger>
			<SelectContent>
				{options.map((item) => (
					<SelectItem key={item} value={item}>
						{CONSOLE_VIEW_FILTER_LABELS[item]}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

export interface ConsoleSearchState extends ConsoleSearchOptions {
	term: string;
}

/** Ctrl/Cmd+F search bar: next/previous, match count, case and regex toggles. */
export function ConsoleSearchBar({
	state,
	onChange,
	onNext,
	onPrevious,
	onClose,
	results,
	plainCount,
	focusRequest,
}: {
	/** Bumped on every Ctrl/Cmd+F or Search click: focuses and selects the term. */
	focusRequest: number;
	state: ConsoleSearchState;
	onChange: (state: ConsoleSearchState) => void;
	onNext: () => void;
	onPrevious: () => void;
	onClose: () => void;
	results: ConsoleSearchResults | null;
	/** Matching lines in the plain-text views; null while xterm searches. */
	plainCount: number | null;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	const statusId = useId();
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-focus on each request.
	useEffect(() => {
		inputRef.current?.focus();
		inputRef.current?.select();
	}, [focusRequest]);
	const valid = isValidConsoleSearch(state.term, state);
	const onInput = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onChange({ ...state, term: event.target.value }),
		[onChange, state]
	);
	const toggleCase = useCallback(
		() => onChange({ ...state, caseSensitive: !state.caseSensitive }),
		[onChange, state]
	);
	const toggleRegex = useCallback(
		() => onChange({ ...state, regex: !state.regex }),
		[onChange, state]
	);
	const onKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onClose();
			} else if (event.key === "Enter") {
				event.preventDefault();
				if (isImeComposing(event)) {
					return;
				}
				if (event.shiftKey) {
					onPrevious();
				} else {
					onNext();
				}
			}
		},
		[onClose, onNext, onPrevious]
	);
	const navigable = plainCount === null && valid && state.term !== "";
	return (
		<search
			aria-label="Search the console"
			className="flex flex-wrap items-center gap-1.5 px-3 py-1.5"
		>
			<div className="relative min-w-40 flex-1">
				<Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
				<Input
					aria-describedby={statusId}
					aria-invalid={!valid}
					aria-keyshortcuts="Enter Shift+Enter Escape"
					aria-label="Search console"
					autoCapitalize="off"
					autoComplete="off"
					autoCorrect="off"
					className="h-7 pl-7 text-xs"
					maxLength={200}
					onChange={onInput}
					onKeyDown={onKeyDown}
					placeholder="Search"
					ref={inputRef}
					spellCheck={false}
					value={state.term}
				/>
			</div>
			<span
				aria-live="polite"
				className="min-w-20 text-muted-foreground text-xs tabular-nums"
				id={statusId}
				role="status"
			>
				{searchStatusText(state.term, valid, results, plainCount)}
			</span>
			<Button
				aria-label="Match case"
				aria-pressed={state.caseSensitive}
				onClick={toggleCase}
				size="icon-xs"
				title="Match case"
				variant={state.caseSensitive ? "secondary" : "ghost"}
			>
				<span aria-hidden className="text-[11px]">
					Aa
				</span>
			</Button>
			<Button
				aria-label="Regular expression"
				aria-pressed={state.regex}
				onClick={toggleRegex}
				size="icon-xs"
				title="Regular expression"
				variant={state.regex ? "secondary" : "ghost"}
			>
				<Regex />
			</Button>
			<Button
				aria-label="Previous match"
				disabled={!navigable}
				onClick={onPrevious}
				size="icon-xs"
				variant="ghost"
			>
				<ChevronUp />
			</Button>
			<Button
				aria-label="Next match"
				disabled={!navigable}
				onClick={onNext}
				size="icon-xs"
				variant="ghost"
			>
				<ChevronDown />
			</Button>
			<Button
				aria-label="Close search"
				onClick={onClose}
				size="icon-xs"
				variant="ghost"
			>
				<X />
			</Button>
		</search>
	);
}

interface ConsoleSnapshot {
	/** Absolute stream position of `lines[0]` (see {@link advanceConsoleTotal}). */
	base: number;
	lines: string[];
}

/** Batches console events into one snapshot per animation frame. */
function useConsoleSnapshot(
	subscribe: (listener: ConsoleListener) => () => void,
	getLines: () => string[]
): ConsoleSnapshot {
	const [snapshot, setSnapshot] = useState<ConsoleSnapshot>({
		base: 0,
		lines: [],
	});
	useEffect(() => {
		let frame = 0;
		let total = 0;
		const take = () => {
			const buffer = getLines();
			setSnapshot({
				base: Math.max(0, total - buffer.length),
				lines: [...buffer],
			});
		};
		const unsubscribe = subscribe((event) => {
			total = advanceConsoleTotal(total, event);
			if (frame) {
				return;
			}
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				take();
			});
		});
		total = Math.max(total, getLines().length);
		take();
		return () => {
			window.cancelAnimationFrame(frame);
			unsubscribe();
		};
	}, [getLines, subscribe]);
	return snapshot;
}

/**
 * Sits over the bottom of the log while it is paused or scrolled up: says how
 * many lines arrived meanwhile and jumps to the newest one.
 */
export function LatestButton({
	count,
	onClick,
	paused,
}: {
	count: number;
	onClick: () => void;
	paused: boolean;
}) {
	return (
		<Button
			className="absolute right-4 bottom-3 z-10 shadow-md"
			onClick={onClick}
			size="xs"
			title={paused ? "Resume and jump to the newest line" : undefined}
			variant="secondary"
		>
			<ArrowDown />
			<span aria-live="polite" className="tabular-nums">
				{newLinesLabel(paused, count)}
			</span>
		</Button>
	);
}

/** Warnings and errors stand out; everything else stays calm. */
const LEVEL_CLASS: Record<ConsoleLevel, string> = {
	error: "bg-red-500/10 text-red-300",
	info: "",
	warn: "bg-amber-500/10 text-amber-200",
};

/** How close to the end still counts as following the newest line. */
const FOLLOW_SLACK_PX = 8;

/**
 * Plain-text console view, used for a filter, with line wrap off, on phones
 * and for a search in screen-reader mode: matching lines, newest last, as a
 * polite log. It follows the newest line until the user scrolls up.
 */
export function FilteredLog({
	gameId,
	filter,
	fontSize,
	search,
	subscribe,
	getLines,
	onCount,
	onFollowChange,
	scrollRequest,
	timestamps,
	wrap,
}: {
	gameId: GameId;
	filter: ConsoleViewFilter;
	/** Text size in pixels. */
	fontSize: number;
	search: ConsoleSearchState | null;
	subscribe: (listener: ConsoleListener) => () => void;
	getLines: () => string[];
	onCount: (count: number) => void;
	/** Told when the view starts or stops following the newest line. */
	onFollowChange: (following: boolean) => void;
	/** Bumped to scroll to the newest line. */
	scrollRequest: number;
	timestamps: boolean;
	wrap: boolean;
}) {
	const { base, lines } = useConsoleSnapshot(subscribe, getLines);
	const matcher = useMemo(
		() => (search ? consoleSearchMatcher(search.term, search) : null),
		[search]
	);
	const visible = useMemo(
		() =>
			consoleViewEntries(lines, gameId, filter, { base, matcher, timestamps }),
		[base, filter, gameId, lines, matcher, timestamps]
	);
	useEffect(() => {
		onCount(visible.length);
	}, [onCount, visible.length]);
	const listRef = useRef<HTMLOListElement>(null);
	const followingRef = useRef(true);
	const onFollowChangeRef = useRef(onFollowChange);
	useEffect(() => {
		onFollowChangeRef.current = onFollowChange;
	}, [onFollowChange]);
	useEffect(() => {
		followingRef.current = true;
		onFollowChangeRef.current(true);
	}, []);
	const onScroll = useCallback(() => {
		const list = listRef.current;
		if (!list) {
			return;
		}
		const following =
			list.scrollTop + list.clientHeight >= list.scrollHeight - FOLLOW_SLACK_PX;
		if (following !== followingRef.current) {
			followingRef.current = following;
			onFollowChangeRef.current(following);
		}
	}, []);
	// Follow the newest line by scrolling the log itself, never the page, and
	// only while the user has not scrolled up to read.
	// biome-ignore lint/correctness/useExhaustiveDependencies: follow the newest line.
	useEffect(() => {
		const list = listRef.current;
		if (list && followingRef.current) {
			list.scrollTop = list.scrollHeight;
		}
	}, [visible, fontSize, wrap]);
	useEffect(() => {
		const list = listRef.current;
		if (list && scrollRequest > 0) {
			list.scrollTop = list.scrollHeight;
		}
	}, [scrollRequest]);
	return (
		<ol
			aria-label={`Server console output, ${CONSOLE_VIEW_FILTER_LABELS[filter].toLowerCase()}`}
			aria-live="polite"
			aria-relevant="additions"
			className="h-[var(--console-h,55vh)] min-h-72 w-full overflow-auto bg-black py-2 font-mono text-neutral-200 leading-relaxed sm:py-3"
			onScroll={onScroll}
			ref={listRef}
			role="log"
			style={{ fontSize }}
		>
			{visible.length === 0 ? (
				<li className="px-3 text-neutral-500">No matching console lines.</li>
			) : null}
			{visible.map((entry) => (
				<li
					className={cn(
						"px-3",
						wrap
							? "whitespace-pre-wrap break-words"
							: "w-max min-w-full whitespace-pre",
						LEVEL_CLASS[entry.level]
					)}
					data-level={entry.level}
					// Absolute stream position: an evicted line's node leaves at the
					// head and a new one is added at the tail (announced as an addition).
					key={entry.id}
				>
					{entry.text}
				</li>
			))}
		</ol>
	);
}
