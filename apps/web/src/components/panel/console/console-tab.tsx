"use client";

import type { GameId } from "@alchemy/shared/games";
import { Button } from "@alchemy/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import { Skeleton } from "@alchemy/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import {
	Copy,
	Download,
	Eraser,
	FileText,
	History,
	Loader2,
	MoreHorizontal,
	Search,
} from "lucide-react";
import type { Route } from "next";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	appendPlainLog,
	CONSOLE_HISTORY_LINES,
	type ConsoleHistoryState,
	consoleLogFileName,
	consoleLogText,
	consolePlaceholder,
	historyButtonLabel,
	isConsoleFindShortcut,
	isValidConsoleSearch,
	loadScreenReaderMode,
	type PlainLogLine,
	reapplyConsoleSearch,
	saveScreenReaderMode,
} from "@/lib/panel/console";
import {
	type ConsoleViewFilter,
	consoleViewFilters,
	stepConsoleFontSize,
	terminalConsoleLine,
} from "@/lib/panel/console-view";
import { filesHref } from "@/lib/panel/paths";
import { panelKeys } from "@/lib/panel/queries";
import { consoleFillHeight } from "@/lib/panel/sections";
import {
	type ConsoleListener,
	useServerSocket,
} from "@/lib/panel/use-server-socket";

import { CrashBanner } from "../crash-banner";
import { usePanel } from "../panel-context";
import { AgentGate } from "../state-screens";
import { CommandBox, useCommandBoxKeys } from "./command-box";
import {
	ConnectionStatus,
	PauseButton,
	ViewMenuItems,
} from "./console-toolbar";
import {
	ConsoleFilterSelect,
	ConsoleSearchBar,
	type ConsoleSearchState,
	FilteredLog,
	LatestButton,
} from "./console-tools";
import { useConsolePins } from "./saved-commands";
import { useConsoleRegistrations } from "./use-console-registrations";
import { useConsoleStream, useConsoleViewPrefs } from "./use-console-stream";
import type {
	ConsoleSearchController,
	ConsoleSearchResults,
} from "./xterm-view";

const XtermView = dynamic(() => import("./xterm-view"), {
	loading: () => <Skeleton className="h-full w-full rounded-none" />,
	ssr: false,
});

/** How long the screen-reader log stays silent after a reset rebuilds it. */
const QUIET_RESET_MS = 250;
/** Minecraft Java's current log, opened from the console toolbar. */
const LATEST_LOG_PATH = "logs/latest.log";
const EMPTY_SEARCH: ConsoleSearchState = {
	caseSensitive: false,
	regex: false,
	term: "",
};

const NARROW_QUERY = "(max-width: 639px)";

/** True below the `sm` breakpoint (phones). */
function useNarrowViewport(): boolean {
	const [narrow, setNarrow] = useState(false);
	useEffect(() => {
		const media = window.matchMedia(NARROW_QUERY);
		const update = () => setNarrow(media.matches);
		update();
		media.addEventListener("change", update);
		return () => media.removeEventListener("change", update);
	}, []);
	return narrow;
}

/** Plain-text console for screen readers (U5): one list item per line, polite live region. */
function ScreenReaderLog({
	fontSize,
	subscribe,
}: {
	fontSize: number;
	subscribe: (listener: ConsoleListener) => () => void;
}) {
	const [lines, setLines] = useState<PlainLogLine[]>([]);
	// A reset (history load, reconnect, Clear) rebuilds every line; announcing
	// them would queue hundreds of lines, so the log is quiet until they render.
	const [quiet, setQuiet] = useState(false);
	const nextIdRef = useRef(0);
	const endRef = useRef<HTMLLIElement>(null);
	useEffect(() => {
		if (!quiet) {
			return;
		}
		const timer = window.setTimeout(() => setQuiet(false), QUIET_RESET_MS);
		return () => window.clearTimeout(timer);
	}, [quiet]);
	useEffect(
		() =>
			subscribe((event) => {
				if (event.type === "reset") {
					setQuiet(true);
				}
				setLines((prev) => {
					const base = event.type === "reset" ? [] : prev;
					const result = appendPlainLog(base, event.lines, nextIdRef.current);
					nextIdRef.current = result.nextId;
					return result.lines;
				});
			}),
		[subscribe]
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: follow the newest line.
	useEffect(() => {
		endRef.current?.scrollIntoView({ block: "nearest" });
	}, [lines]);
	return (
		<ol
			aria-label="Server console output"
			aria-live={quiet ? "off" : "polite"}
			aria-relevant="additions"
			className="h-[var(--console-h,55vh)] min-h-72 w-full overflow-y-auto bg-black p-3 font-mono text-neutral-200 leading-relaxed"
			role="log"
			style={{ fontSize }}
		>
			{lines.length === 0 ? (
				<li className="text-neutral-500">No console output yet.</li>
			) : null}
			{lines.map((line, index) => (
				<li
					className="whitespace-pre-wrap break-words"
					key={line.id}
					ref={index === lines.length - 1 ? endRef : undefined}
				>
					{line.text}
				</li>
			))}
		</ol>
	);
}

/** "Load more history" (once): merges `GET …/console?lines=5000` into the buffer. */
function useMoreHistory(
	serverId: string,
	loadConsoleHistory: (lines: string[]) => void
) {
	const [state, setState] = useState<ConsoleHistoryState>("idle");
	const load = useCallback(async () => {
		setState("loading");
		try {
			const { lines } = await api.consoleHistory(
				serverId,
				CONSOLE_HISTORY_LINES
			);
			loadConsoleHistory(lines);
			setState("loaded");
			toast.success(`Loaded ${lines.length} lines of history`);
		} catch (error) {
			setState("idle");
			toast.error(`Could not load history: ${errorMessage(error)}`);
		}
	}, [loadConsoleHistory, serverId]);
	const reset = useCallback(() => setState("idle"), []);
	return { load, reset, state };
}

/** State of the Ctrl/Cmd+F search bar, driving the xterm search addon. */
function useConsoleSearch() {
	const [open, setOpen] = useState(false);
	const [state, setState] = useState<ConsoleSearchState>(EMPTY_SEARCH);
	const [results, setResults] = useState<ConsoleSearchResults | null>(null);
	const [focusRequest, setFocusRequest] = useState(0);
	const controllerRef = useRef<ConsoleSearchController | null>(null);
	const unsubscribeRef = useRef<(() => void) | null>(null);
	/** The toolbar's Search button; focus returns here when the bar closes. */
	const triggerRef = useRef<HTMLButtonElement>(null);
	const openRef = useRef(open);
	const stateRef = useRef(state);
	useEffect(() => {
		openRef.current = open;
		stateRef.current = state;
	}, [open, state]);

	const onReady = useCallback((controller: ConsoleSearchController | null) => {
		unsubscribeRef.current?.();
		unsubscribeRef.current = controller
			? controller.onResults((next) => setResults(next))
			: null;
		controllerRef.current = controller;
		// Results belong to the previous terminal; a remounted xterm (filter
		// back to "All") re-runs the open search so highlights and count match.
		setResults(null);
		reapplyConsoleSearch(controller, openRef.current, stateRef.current);
	}, []);
	const run = useCallback(
		(
			direction: "next" | "previous" | "incremental",
			query: ConsoleSearchState
		) => {
			const controller = controllerRef.current;
			if (!controller) {
				return;
			}
			if (!(query.term && isValidConsoleSearch(query.term, query))) {
				controller.clear();
				setResults(null);
				return;
			}
			if (direction === "previous") {
				controller.findPrevious(query);
			} else {
				controller.findNext(query, direction === "incremental");
			}
		},
		[]
	);
	const onChange = useCallback(
		(next: ConsoleSearchState) => {
			setState(next);
			run("incremental", next);
		},
		[run]
	);
	const findNext = useCallback(() => run("next", state), [run, state]);
	const findPrevious = useCallback(() => run("previous", state), [run, state]);
	const close = useCallback(() => {
		setOpen(false);
		controllerRef.current?.clear();
		setResults(null);
		// The bar held focus and unmounts; keep keyboard users in place.
		triggerRef.current?.focus();
	}, []);
	const show = useCallback(() => {
		setOpen(true);
		setFocusRequest((count) => count + 1);
	}, []);

	// Ctrl/Cmd+F opens the console search instead of the browser's find.
	// Capture phase: xterm handles keydown on its focused textarea and stops
	// it there, so a bubbling listener never sees the shortcut.
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (isConsoleFindShortcut(event, navigator.platform)) {
				event.preventDefault();
				show();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			unsubscribeRef.current?.();
		};
	}, [show]);

	return {
		close,
		findNext,
		findPrevious,
		focusRequest,
		onChange,
		onReady,
		open,
		results,
		show,
		state,
		triggerRef,
	};
}

/** What every console view needs to know about how to show the log. */
interface ConsoleViewProps {
	fontSize: number;
	onFollowChange: (following: boolean) => void;
	scrollRequest: number;
	timestamps: boolean;
	wrap: boolean;
}

/** xterm, the screen-reader log, or the filtered plain view (v7 P5). */
function ConsoleOutput({
	plainView,
	screenReader,
	filter,
	gameId,
	plainSearch,
	subscribe,
	getLines,
	onCount,
	onSearchReady,
	view,
}: {
	plainView: boolean;
	screenReader: boolean;
	filter: ConsoleViewFilter;
	gameId: GameId;
	plainSearch: ConsoleSearchState | null;
	subscribe: (listener: ConsoleListener) => () => void;
	getLines: () => string[];
	onCount: (count: number) => void;
	onSearchReady: (controller: ConsoleSearchController | null) => void;
	view: ConsoleViewProps;
}) {
	const { timestamps } = view;
	// Warnings in yellow, errors in red, and the time hidden when asked.
	const formatLine = useMemo(
		() => (line: string) => terminalConsoleLine(gameId, line, { timestamps }),
		[gameId, timestamps]
	);
	if (plainView) {
		return (
			<FilteredLog
				filter={filter}
				fontSize={view.fontSize}
				gameId={gameId}
				getLines={getLines}
				onCount={onCount}
				onFollowChange={view.onFollowChange}
				scrollRequest={view.scrollRequest}
				search={plainSearch}
				subscribe={subscribe}
				timestamps={timestamps}
				wrap={view.wrap}
			/>
		);
	}
	if (screenReader) {
		return <ScreenReaderLog fontSize={view.fontSize} subscribe={subscribe} />;
	}
	return (
		<div aria-label="Server console output" role="log">
			<XtermView
				className="h-[var(--console-h,55vh)] min-h-72 w-full overflow-hidden bg-black p-2 sm:p-3"
				fontSize={view.fontSize}
				formatLine={formatLine}
				onFollowChange={view.onFollowChange}
				onSearchReady={onSearchReady}
				scrollRequest={view.scrollRequest}
				subscribe={subscribe}
			/>
		</div>
	);
}

/**
 * Where the console card rests once the tab strip is stuck: the site header
 * (56px), the strip (45px) and the gap under it (16px).
 */
const CONSOLE_STUCK_TOP = 117;

/**
 * Sizes the console output so the card ends at the bottom of the window:
 * the command box is on screen without scrolling, on any window height.
 * The height goes into `--console-h` on the card; the outputs read it.
 */
function useConsoleFill(ref: React.RefObject<HTMLDivElement | null>) {
	useEffect(() => {
		const card = ref.current;
		if (!card) {
			return;
		}
		let frame = 0;
		const measure = () => {
			frame = 0;
			const output = card.querySelector<HTMLElement>("[data-console-output]");
			if (!output) {
				return;
			}
			const height = consoleFillHeight({
				chrome: card.offsetHeight - output.offsetHeight,
				stickyTop: CONSOLE_STUCK_TOP,
				top: card.getBoundingClientRect().top + window.scrollY,
				viewport: window.innerHeight,
			});
			card.style.setProperty("--console-h", `${height}px`);
		};
		const schedule = () => {
			if (!frame) {
				frame = window.requestAnimationFrame(measure);
			}
		};
		measure();
		// Banners above the card come and go; the body's height follows them.
		const observer = new ResizeObserver(schedule);
		observer.observe(document.body);
		window.addEventListener("resize", schedule);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", schedule);
			if (frame) {
				window.cancelAnimationFrame(frame);
			}
		};
	}, [ref]);
}

/** Shown instead of the command box for games whose console reads no commands. */
const NO_CONSOLE_INPUT_NOTE =
	"This game does not take commands from the console. Change its settings in the Settings and Files tabs.";

function ConsolePanel() {
	const { server, game, can, basePath } = usePanel();
	const cardRef = useRef<HTMLDivElement>(null);
	useConsoleFill(cardRef);
	const socket = useServerSocket();
	const {
		subscribeConsole,
		getConsoleLines,
		clearConsole,
		sendCommand,
		echoCommand,
	} = socket;
	const [screenReader, setScreenReader] = useState(false);
	useEffect(() => {
		setScreenReader(loadScreenReaderMode());
	}, []);
	const onScreenReader = useCallback((checked: boolean) => {
		setScreenReader(checked);
		saveScreenReaderMode(checked);
	}, []);
	const consoleSearch = useConsoleSearch();
	const [filter, setFilter] = useState<ConsoleViewFilter>("all");
	const { prefs, update: updatePrefs } = useConsoleViewPrefs();
	const stream = useConsoleStream(subscribeConsole);
	const [plainCount, setPlainCount] = useState(0);
	const moreHistory = useMoreHistory(server.id, socket.loadConsoleHistory);
	const searchTerm = consoleSearch.open ? consoleSearch.state.term : "";
	// Phones get the plain DOM log: it wraps at word boundaries, where the
	// terminal canvas breaks lines at its column width mid-word.
	const narrow = useNarrowViewport();
	// So does "wrap off": the terminal cannot scroll sideways.
	const plainView =
		filter !== "all" ||
		narrow ||
		!prefs.wrap ||
		(screenReader && searchTerm !== "");
	const plainSearch =
		searchTerm && isValidConsoleSearch(searchTerm, consoleSearch.state)
			? consoleSearch.state
			: null;

	const powerState = socket.powerState ?? server.powerState;
	const canWrite = can("console.write");
	const running = powerState === "running" || powerState === "starting";
	const canSend = canWrite && running;
	const onLargerText = useCallback(
		() => updatePrefs({ fontSize: stepConsoleFontSize(prefs.fontSize, 1) }),
		[prefs.fontSize, updatePrefs]
	);
	const onSmallerText = useCallback(
		() => updatePrefs({ fontSize: stepConsoleFontSize(prefs.fontSize, -1) }),
		[prefs.fontSize, updatePrefs]
	);
	const view = useMemo<ConsoleViewProps>(
		() => ({
			fontSize: prefs.fontSize,
			onFollowChange: stream.onFollowChange,
			scrollRequest: stream.scrollRequest,
			timestamps: prefs.timestamps,
			wrap: prefs.wrap,
		}),
		[
			prefs.fontSize,
			prefs.timestamps,
			prefs.wrap,
			stream.onFollowChange,
			stream.scrollRequest,
		]
	);

	const inputRef = useRef<HTMLInputElement>(null);
	const consolePins = useConsolePins(server.id, game.id);

	// Names of the players online, offered where a command takes a player.
	const playersQuery = useQuery({
		enabled: canSend && can("players"),
		queryFn: () => api.players.list(server.id),
		queryKey: panelKeys.players(server.id),
	});
	const playerNames = useMemo(
		() => playersQuery.data?.players.map((player) => player.name) ?? [],
		[playersQuery.data]
	);

	useCommandBoxKeys(inputRef);

	const { jumpToLatest } = stream;
	const send = useCallback(
		async (command: string) => {
			try {
				await sendCommand(command);
				echoCommand(command);
				// Show the answer: resume a paused log and go to the newest line.
				jumpToLatest();
				return true;
			} catch (error) {
				toast.error(`Command failed: ${errorMessage(error)}`);
				return false;
			}
		},
		[echoCommand, jumpToLatest, sendCommand]
	);

	const copyLog = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(consoleLogText(getConsoleLines()));
			toast.success("Console log copied");
		} catch {
			toast.error("Could not access the clipboard");
		}
	}, [getConsoleLines]);

	const downloadLog = useCallback(() => {
		const text = consoleLogText(getConsoleLines());
		const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
		const a = document.createElement("a");
		a.href = url;
		a.download = consoleLogFileName(server.slug, new Date());
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}, [getConsoleLines, server.slug]);

	const resetMoreHistory = moreHistory.reset;
	const onClear = useCallback(() => {
		clearConsole();
		// History can be loaded again after a Clear.
		resetMoreHistory();
	}, [clearConsole, resetMoreHistory]);

	const toggleTimestamps = useCallback(
		() => updatePrefs({ timestamps: !prefs.timestamps }),
		[prefs.timestamps, updatePrefs]
	);
	const toggleWrap = useCallback(
		() => updatePrefs({ wrap: !prefs.wrap }),
		[prefs.wrap, updatePrefs]
	);
	useConsoleRegistrations({
		clear: onClear,
		copy: copyLog,
		download: downloadLog,
		jumpToLatest,
		largerText: onLargerText,
		paused: stream.paused,
		search: consoleSearch.show,
		smallerText: onSmallerText,
		timestamps: prefs.timestamps,
		togglePaused: stream.togglePaused,
		toggleTimestamps,
		toggleWrap,
		wrap: prefs.wrap,
	});
	// More games: no Chat or Commands filter where the game has none.
	const filters = useMemo(() => consoleViewFilters(game.id), [game.id]);

	const latestLogHref =
		game.family === "minecraft-java" && can("files.read")
			? filesHref(`${basePath}/files`, {
					edit: LATEST_LOG_PATH,
					path: "logs",
				})
			: null;

	return (
		<div
			className="flex flex-col overflow-hidden rounded-md border"
			ref={cardRef}
		>
			<div className="flex items-center justify-between gap-2 border-b px-2 py-1.5 sm:px-3">
				<ConnectionStatus />
				<div className="flex items-center gap-1">
					<Button
						aria-expanded={consoleSearch.open}
						aria-keyshortcuts="Control+F Meta+F"
						aria-label="Search"
						onClick={consoleSearch.show}
						ref={consoleSearch.triggerRef}
						size="sm"
						variant="ghost"
					>
						<Search />
						<span className="hidden sm:inline">Search</span>
					</Button>
					<ConsoleFilterSelect
						onChange={setFilter}
						options={filters}
						value={filter}
					/>
					<PauseButton onToggle={stream.togglePaused} paused={stream.paused} />
					<Button
						aria-label="Download log"
						onClick={downloadLog}
						size="sm"
						variant="ghost"
					>
						<Download />
						<span className="hidden sm:inline">Download log</span>
					</Button>
					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									aria-label="More console actions"
									size="icon-sm"
									variant="ghost"
								/>
							}
						>
							<MoreHorizontal />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="w-56">
							<ViewMenuItems
								onLargerText={onLargerText}
								onScreenReader={onScreenReader}
								onSmallerText={onSmallerText}
								prefs={prefs}
								screenReader={screenReader}
								updatePrefs={updatePrefs}
							/>
							<DropdownMenuSeparator />
							<DropdownMenuGroup>
								<DropdownMenuItem
									disabled={moreHistory.state !== "idle"}
									onClick={moreHistory.load}
								>
									{moreHistory.state === "loading" ? (
										<Loader2 className="animate-spin" />
									) : (
										<History />
									)}
									{historyButtonLabel(moreHistory.state)}
								</DropdownMenuItem>
								{latestLogHref ? (
									<DropdownMenuItem
										render={<Link href={latestLogHref as Route} />}
									>
										<FileText /> Open logs/latest.log
									</DropdownMenuItem>
								) : null}
								<DropdownMenuItem onClick={copyLog}>
									<Copy /> Copy
								</DropdownMenuItem>
								<DropdownMenuItem onClick={onClear}>
									<Eraser /> Clear
								</DropdownMenuItem>
							</DropdownMenuGroup>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</div>
			{consoleSearch.open ? (
				<ConsoleSearchBar
					focusRequest={consoleSearch.focusRequest}
					onChange={consoleSearch.onChange}
					onClose={consoleSearch.close}
					onNext={consoleSearch.findNext}
					onPrevious={consoleSearch.findPrevious}
					plainCount={plainView ? plainCount : null}
					results={consoleSearch.results}
					state={consoleSearch.state}
				/>
			) : null}
			<div className="relative" data-console-output="">
				<ConsoleOutput
					filter={filter}
					gameId={game.id}
					getLines={getConsoleLines}
					onCount={setPlainCount}
					onSearchReady={consoleSearch.onReady}
					plainSearch={plainSearch}
					plainView={plainView}
					screenReader={screenReader}
					subscribe={stream.subscribe}
					view={view}
				/>
				{stream.paused || !stream.following ? (
					<LatestButton
						count={stream.newLines}
						onClick={stream.jumpToLatest}
						paused={stream.paused}
					/>
				) : null}
			</div>
			{game.consoleInput ? (
				<CommandBox
					canSend={canSend}
					consolePins={consolePins}
					gameId={game.id}
					inputRef={inputRef}
					placeholder={consolePlaceholder(canWrite, running)}
					players={playerNames}
					send={send}
					serverId={server.id}
				/>
			) : (
				<p className="border-t p-3 text-[13px] text-muted-foreground">
					{NO_CONSOLE_INPUT_NOTE}
				</p>
			)}
		</div>
	);
}

export function ConsoleTab() {
	return (
		<div className="space-y-4">
			<CrashBanner />
			<AgentGate>
				<ConsolePanel />
			</AgentGate>
		</div>
	);
}
