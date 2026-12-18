"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	DropdownMenuCheckboxItem,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuSeparator,
} from "@alchemy/ui/components/dropdown-menu";
import { cn } from "@alchemy/ui/lib/utils";
import { AArrowDown, AArrowUp, Loader2, Pause, Play } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { errorMessage } from "@/lib/errors";
import {
	CONSOLE_FONT_SIZES,
	type ConsoleViewPrefs,
} from "@/lib/panel/console-view";
import { consoleConnection } from "@/lib/panel/console-view-connection";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import { startsPausedFor } from "@/lib/starts-paused-view";
import { useFeatures } from "@/lib/use-billing";

import { usePanel } from "../panel-context";

const [MIN_FONT_SIZE] = CONSOLE_FONT_SIZES;
const MAX_FONT_SIZE = CONSOLE_FONT_SIZES.at(-1) ?? MIN_FONT_SIZE;

/** The dot in front of the connection label. */
const TONE_DOT = {
	busy: "bg-warning",
	live: "bg-success",
	off: "bg-muted-foreground/50",
} as const;

/**
 * What the console is doing: live, starting, stopped, reconnecting. Offers
 * the one action that helps: retry the connection or start the server.
 */
export function ConnectionStatus() {
	const { server, can } = usePanel();
	const socket = useServerSocket();
	const { sendPower } = socket;
	const connection = consoleConnection({
		polling: socket.polling,
		powerState: socket.powerState ?? server.powerState,
		reconnectAttempt: socket.reconnectAttempt,
		status: socket.status,
	});
	const paused = startsPausedFor(useFeatures(), server);
	const [starting, setStarting] = useState(false);
	const onStart = useCallback(async () => {
		setStarting(true);
		try {
			await sendPower("start");
		} catch (error) {
			toast.error(`Could not start the server: ${errorMessage(error)}`);
		} finally {
			setStarting(false);
		}
	}, [sendPower]);
	return (
		<div className="flex min-w-0 items-center gap-1.5 text-xs">
			<span
				aria-hidden
				className={cn(
					"size-1.5 shrink-0 rounded-full",
					TONE_DOT[connection.tone]
				)}
			/>
			<span
				aria-live="polite"
				className="truncate text-muted-foreground"
				role="status"
			>
				<span aria-hidden>{connection.label}</span>
				<span className="sr-only">{connection.announcement}</span>
			</span>
			{connection.canRetry ? (
				<Button onClick={socket.reconnect} size="xs" variant="outline">
					Retry
				</Button>
			) : null}
			{/* While starts are paused the panel header says so in place of Start. */}
			{connection.canStart && can("power") && !paused ? (
				<Button
					disabled={starting}
					onClick={onStart}
					size="xs"
					variant="outline"
				>
					{starting ? <Loader2 className="animate-spin" /> : <Play />}
					Start
				</Button>
			) : null}
		</div>
	);
}

/** Holds new lines back while the user reads; pressed while paused. */
export function PauseButton({
	onToggle,
	paused,
}: {
	onToggle: () => void;
	paused: boolean;
}) {
	return (
		<Button
			aria-label={paused ? "Resume the log" : "Pause the log"}
			aria-pressed={paused}
			onClick={onToggle}
			size="sm"
			title={
				paused
					? "Resume: show the lines that arrived meanwhile"
					: "Pause: hold new lines back while you read"
			}
			variant={paused ? "secondary" : "ghost"}
		>
			{paused ? <Play /> : <Pause />}
			<span className="hidden lg:inline">{paused ? "Resume" : "Pause"}</span>
		</Button>
	);
}

/** How the log looks: timestamps, line wrap, text size, screen reader mode. */
export function ViewMenuItems({
	onLargerText,
	onScreenReader,
	onSmallerText,
	prefs,
	screenReader,
	updatePrefs,
}: {
	onLargerText: () => void;
	onScreenReader: (checked: boolean) => void;
	onSmallerText: () => void;
	prefs: ConsoleViewPrefs;
	screenReader: boolean;
	updatePrefs: (patch: Partial<ConsoleViewPrefs>) => void;
}) {
	const onTimestamps = useCallback(
		(checked: boolean) => updatePrefs({ timestamps: checked }),
		[updatePrefs]
	);
	const onWrap = useCallback(
		(checked: boolean) => updatePrefs({ wrap: checked }),
		[updatePrefs]
	);
	return (
		<>
			<DropdownMenuGroup>
				<DropdownMenuCheckboxItem
					checked={prefs.timestamps}
					onCheckedChange={onTimestamps}
				>
					Show timestamps
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem checked={prefs.wrap} onCheckedChange={onWrap}>
					Wrap long lines
				</DropdownMenuCheckboxItem>
				<DropdownMenuCheckboxItem
					checked={screenReader}
					onCheckedChange={onScreenReader}
				>
					Screen reader mode
				</DropdownMenuCheckboxItem>
			</DropdownMenuGroup>
			<DropdownMenuSeparator />
			<DropdownMenuGroup>
				<DropdownMenuItem
					closeOnClick={false}
					disabled={prefs.fontSize >= MAX_FONT_SIZE}
					onClick={onLargerText}
				>
					<AArrowUp /> Larger text
					<span className="ml-auto text-muted-foreground text-xs tabular-nums">
						{prefs.fontSize} px
					</span>
				</DropdownMenuItem>
				<DropdownMenuItem
					closeOnClick={false}
					disabled={prefs.fontSize <= MIN_FONT_SIZE}
					onClick={onSmallerText}
				>
					<AArrowDown /> Smaller text
				</DropdownMenuItem>
			</DropdownMenuGroup>
		</>
	);
}
