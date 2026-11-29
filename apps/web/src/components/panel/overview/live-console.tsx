"use client";

import { cn } from "@alchemy/ui/lib/utils";
import { ArrowRight, CornerDownLeft } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import {
	type ChangeEvent,
	type FormEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { Keys } from "@/components/keys";
import { errorMessage } from "@/lib/errors";
import {
	appendTail,
	EMPTY_TAIL,
	type TailLine,
} from "@/lib/panel/overview-live";
import { useServerSocket } from "@/lib/panel/use-server-socket";

import { usePanel } from "../panel-context";

/** Lines kept in memory; the box shows about ten and scrolls for the rest. */
const TAIL_MAX = 80;
/** How close to the bottom still counts as "following the log". */
const FOLLOW_SLACK_PX = 24;

const LEVEL_CLASS: Record<NonNullable<TailLine["level"]>, string> = {
	error: "text-red-400",
	warn: "text-amber-300",
};

/**
 * The last lines of the server log on the Overview, live, with a one-line
 * command box. A look at the server's pulse without leaving the page; the
 * Console section has search, history and the rest.
 */
export function LiveConsole() {
	const { basePath, can } = usePanel();
	const { subscribeConsole, sendCommand, echoCommand } = useServerSocket();
	const [tail, setTail] = useState(EMPTY_TAIL);
	const [command, setCommand] = useState("");
	const [sending, setSending] = useState(false);
	const boxRef = useRef<HTMLOListElement>(null);
	const followRef = useRef(true);
	const canWrite = can("console.write");

	useEffect(
		() =>
			subscribeConsole((event) => {
				setTail((current) =>
					event.type === "reset"
						? appendTail(EMPTY_TAIL, event.lines.slice(-TAIL_MAX), TAIL_MAX)
						: appendTail(current, event.lines, TAIL_MAX)
				);
			}),
		[subscribeConsole]
	);

	// Follow the newest line unless the reader scrolled up to look at something.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when lines change.
	useLayoutEffect(() => {
		const box = boxRef.current;
		if (box && followRef.current) {
			box.scrollTop = box.scrollHeight;
		}
	}, [tail]);

	const onScroll = useCallback(() => {
		const box = boxRef.current;
		if (box) {
			followRef.current =
				box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_SLACK_PX;
		}
	}, []);

	const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
		setCommand(event.target.value);
	}, []);

	const onSubmit = useCallback(
		async (event: FormEvent) => {
			event.preventDefault();
			const text = command.trim();
			if (!text || sending) {
				return;
			}
			setSending(true);
			try {
				await sendCommand(text);
				echoCommand(text);
				setCommand("");
				followRef.current = true;
			} catch (error) {
				toast.error(errorMessage(error, "Could not send the command"));
			} finally {
				setSending(false);
			}
		},
		[command, echoCommand, sendCommand, sending]
	);

	return (
		<section aria-labelledby="live-console-heading" className="grid gap-3">
			<div className="flex items-center justify-between gap-3">
				<h2 className="font-medium text-sm" id="live-console-heading">
					Console
				</h2>
				<Link
					className="inline-flex items-center gap-2 text-[13px] text-muted-foreground hover:text-foreground"
					href={`${basePath}/console` as Route}
				>
					Open console
					<Keys className="max-sm:hidden" keys={["G", "C"]} />
					<ArrowRight aria-hidden className="size-3.5 sm:hidden" />
				</Link>
			</div>
			<div className="overflow-hidden rounded-[10px] border bg-black">
				<ol
					aria-label="Latest console output"
					className="h-52 overflow-y-auto px-3 py-2.5 font-mono text-[12.5px] text-neutral-300 leading-[1.55] [scrollbar-color:#404040_transparent] [scrollbar-width:thin]"
					onScroll={onScroll}
					ref={boxRef}
					role="log"
				>
					{tail.lines.length === 0 ? (
						<li className="text-neutral-500">No console output yet.</li>
					) : null}
					{tail.lines.map((line) => (
						<li
							className={cn(
								"whitespace-pre-wrap break-words",
								line.level ? LEVEL_CLASS[line.level] : null
							)}
							key={line.id}
						>
							{line.text}
						</li>
					))}
				</ol>
				{canWrite ? (
					<form
						className="flex items-center gap-2 border-neutral-800 border-t px-3"
						onSubmit={onSubmit}
					>
						<span
							aria-hidden
							className="font-mono text-[13px] text-neutral-500"
						>
							&gt;
						</span>
						<input
							aria-label="Send a command to the server"
							autoCapitalize="off"
							autoComplete="off"
							autoCorrect="off"
							className="h-9 min-w-0 flex-1 bg-transparent font-mono text-[13px] text-neutral-100 outline-none placeholder:text-neutral-500"
							disabled={sending}
							onChange={onChange}
							placeholder="Send a command"
							spellCheck={false}
							value={command}
						/>
						<button
							aria-label="Send command"
							className="inline-flex size-6 items-center justify-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-neutral-100 disabled:opacity-40"
							disabled={sending || command.trim() === ""}
							type="submit"
						>
							<CornerDownLeft aria-hidden className="size-3.5" />
						</button>
					</form>
				) : null}
			</div>
		</section>
	);
}
