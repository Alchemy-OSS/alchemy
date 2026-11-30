"use client";

import type { GameId } from "@alchemy/shared/games";
import { Button } from "@alchemy/ui/components/button";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@alchemy/ui/components/tooltip";
import {
	Check,
	ChevronLeft,
	ChevronRight,
	Pencil,
	RotateCcw,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
	addConsolePin,
	consolePinsKey,
	isPinned,
	moveConsolePin,
	parseConsolePins,
	pinPreview,
	removeConsolePin,
} from "@/lib/panel/console-pins";
import { type QuickCommand, quickCommands } from "@/lib/panel/game-helpers";

/** How long a saved command shows its check mark after sending. */
const CHIP_SENT_MS = 1500;

/**
 * Saved commands of a server: the game's defaults until the user changes
 * the list, then their own list from localStorage.
 */
export function useConsolePins(serverId: string, gameId: GameId) {
	const defaults = useMemo(() => quickCommands(gameId), [gameId]);
	const [stored, setStored] = useState<QuickCommand[] | null>(null);
	useEffect(() => {
		try {
			setStored(
				parseConsolePins(window.localStorage.getItem(consolePinsKey(serverId)))
			);
		} catch {
			setStored(null);
		}
	}, [serverId]);
	const pins = stored ?? defaults;
	/** Null goes back to the game's defaults. */
	const save = useCallback(
		(next: QuickCommand[] | null) => {
			setStored(next);
			try {
				if (next) {
					window.localStorage.setItem(
						consolePinsKey(serverId),
						JSON.stringify(next)
					);
				} else {
					window.localStorage.removeItem(consolePinsKey(serverId));
				}
			} catch {
				// Storage unavailable: the list lasts for this page view.
			}
		},
		[serverId]
	);
	/** Save the command, or take it off the list when it is already there. */
	const toggle = useCallback(
		(command: string) => {
			if (isPinned(pins, command)) {
				const before = stored;
				save(removeConsolePin(pins, command.trim()));
				toast("Removed from saved commands", {
					action: { label: "Undo", onClick: () => save(before) },
				});
				return;
			}
			const result = addConsolePin(pins, command);
			if (result.ok) {
				save(result.pins);
				toast.success("Command saved");
			} else {
				toast.error(result.reason);
			}
		},
		[pins, save, stored]
	);
	return { customized: stored !== null, pins, save, stored, toggle };
}

export type ConsolePins = ReturnType<typeof useConsolePins>;

function SavedChip({
	pin,
	disabled,
	onPick,
}: {
	pin: QuickCommand;
	disabled: boolean;
	onPick: (pin: QuickCommand) => Promise<boolean> | undefined;
}) {
	const [sent, setSent] = useState(false);
	useEffect(() => {
		if (!sent) {
			return;
		}
		const timer = window.setTimeout(() => setSent(false), CHIP_SENT_MS);
		return () => window.clearTimeout(timer);
	}, [sent]);
	const onClick = useCallback(() => {
		onPick(pin)?.then((ok) => setSent(ok));
	}, [onPick, pin]);
	const button = (
		<Button
			className="shrink-0 tabular-nums"
			disabled={disabled}
			onClick={onClick}
			size="xs"
			variant="outline"
		>
			{sent ? <Check aria-hidden /> : null}
			{pin.label}
			{sent ? <span className="sr-only">(sent)</span> : null}
			{pin.argPlaceholder ? (
				<span className="text-muted-foreground">…</span>
			) : null}
		</Button>
	);
	return (
		<Tooltip>
			<TooltipTrigger render={button} />
			<TooltipContent>{pinPreview(pin)}</TooltipContent>
		</Tooltip>
	);
}

/** A saved command while the list is being edited: move it or remove it. */
function EditChip({
	pin,
	first,
	last,
	onMove,
	onRemove,
}: {
	pin: QuickCommand;
	first: boolean;
	last: boolean;
	onMove: (command: string, delta: -1 | 1) => void;
	onRemove: (command: string) => void;
}) {
	const onLeft = useCallback(
		() => onMove(pin.command, -1),
		[onMove, pin.command]
	);
	const onRight = useCallback(
		() => onMove(pin.command, 1),
		[onMove, pin.command]
	);
	const onDelete = useCallback(
		() => onRemove(pin.command),
		[onRemove, pin.command]
	);
	return (
		<li className="inline-flex h-6 shrink-0 items-center rounded-md bg-background text-xs">
			<Button
				aria-label={`Move ${pin.label} left`}
				className="size-6"
				disabled={first}
				onClick={onLeft}
				size="icon-xs"
				variant="ghost"
			>
				<ChevronLeft />
			</Button>
			<span className="px-0.5 tabular-nums" title={pinPreview(pin)}>
				{pin.label}
			</span>
			<Button
				aria-label={`Move ${pin.label} right`}
				className="size-6"
				disabled={last}
				onClick={onRight}
				size="icon-xs"
				variant="ghost"
			>
				<ChevronRight />
			</Button>
			<Button
				aria-label={`Remove ${pin.label}`}
				className="size-6 text-muted-foreground hover:text-destructive"
				onClick={onDelete}
				size="icon-xs"
				variant="ghost"
			>
				<X />
			</Button>
		</li>
	);
}

/**
 * The saved commands above the command box. One click sends a command (or
 * fills the box when it needs a value). "Edit" moves and removes them.
 */
export function SavedCommands({
	consolePins,
	disabled,
	onPick,
}: {
	consolePins: ConsolePins;
	disabled: boolean;
	onPick: (pin: QuickCommand) => Promise<boolean> | undefined;
}) {
	const { customized, pins, save, stored } = consolePins;
	const [editing, setEditing] = useState(false);
	const onMove = useCallback(
		(command: string, delta: -1 | 1) =>
			save(moveConsolePin(pins, command, delta)),
		[pins, save]
	);
	const onRemove = useCallback(
		(command: string) => {
			const before = stored;
			save(removeConsolePin(pins, command));
			toast("Removed from saved commands", {
				action: { label: "Undo", onClick: () => save(before) },
			});
		},
		[pins, save, stored]
	);
	const onReset = useCallback(() => {
		const before = stored;
		save(null);
		toast("Saved commands are back to the defaults", {
			action: { label: "Undo", onClick: () => save(before) },
		});
	}, [save, stored]);
	const startEditing = useCallback(() => setEditing(true), []);
	const stopEditing = useCallback(() => setEditing(false), []);

	if (editing) {
		return (
			<div className="flex flex-wrap items-center gap-1.5">
				<ul aria-label="Saved commands" className="contents">
					{pins.map((pin, index) => (
						<EditChip
							first={index === 0}
							key={pin.command}
							last={index === pins.length - 1}
							onMove={onMove}
							onRemove={onRemove}
							pin={pin}
						/>
					))}
				</ul>
				{pins.length === 0 ? (
					<span className="text-muted-foreground text-xs">
						No saved commands. Type one below and save it.
					</span>
				) : null}
				<span className="ml-auto flex items-center gap-1.5">
					{customized ? (
						<Button onClick={onReset} size="xs" variant="ghost">
							<RotateCcw /> Reset to defaults
						</Button>
					) : null}
					<Button onClick={stopEditing} size="xs" variant="secondary">
						Done
					</Button>
				</span>
			</div>
		);
	}
	return (
		<div className="flex items-center gap-1.5">
			<div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">
				{pins.map((pin) => (
					<SavedChip
						disabled={disabled}
						key={pin.command}
						onPick={onPick}
						pin={pin}
					/>
				))}
				{pins.length === 0 ? (
					<span className="text-muted-foreground text-xs leading-6">
						No saved commands. Type one below and save it.
					</span>
				) : null}
			</div>
			<Button
				aria-label="Edit saved commands"
				className="shrink-0 self-start"
				onClick={startEditing}
				size="icon-xs"
				title="Edit saved commands"
				variant="ghost"
			>
				<Pencil />
			</Button>
		</div>
	);
}
