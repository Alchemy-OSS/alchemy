import type { QuickCommand } from "./game-helpers";

/**
 * Saved commands of the console: the buttons above the command box. Each
 * server starts with its game's defaults; once the user adds, removes or
 * moves one, their own list is kept per server in localStorage.
 */

/** Where the user types a value before the command is sent. */
export const PIN_ARG = "{arg}";

/** Saved commands kept per server. */
export const CONSOLE_PIN_LIMIT = 24;
const PIN_COMMAND_MAX = 512;
const PIN_LABEL_MAX = 28;

export function consolePinsKey(serverId: string): string {
	return `alchemy:console-pins:${serverId}`;
}

/** A command with `{arg}` is filled into the command box instead of sent. */
export function isPinTemplate(command: string): boolean {
	return command.includes(PIN_ARG);
}

/** What goes into the command box for a template: everything before `{arg}`. */
export function pinPrefill(command: string): string {
	const at = command.indexOf(PIN_ARG);
	return at === -1 ? command : command.slice(0, at);
}

/** The label a saved command gets when the user gives none. */
export function defaultPinLabel(command: string): string {
	const text = command.replace(PIN_ARG, "").replace(/\s+/g, " ").trim();
	return text.length > PIN_LABEL_MAX
		? `${text.slice(0, PIN_LABEL_MAX - 1).trimEnd()}…`
		: text;
}

/** What the tooltip of a saved command shows: `say <message>`. */
export function pinPreview(pin: QuickCommand): string {
	return pin.command.replace(PIN_ARG, `<${pin.argPlaceholder ?? "value"}>`);
}

function isPin(value: unknown): value is QuickCommand {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const pin = value as Record<string, unknown>;
	return (
		typeof pin.command === "string" &&
		pin.command.trim() !== "" &&
		typeof pin.label === "string" &&
		(pin.argPlaceholder === undefined || typeof pin.argPlaceholder === "string")
	);
}

/**
 * Read the stored list. Null means the user never changed anything, so the
 * game's defaults apply (and follow later changes to those defaults).
 */
export function parseConsolePins(raw: string | null): QuickCommand[] | null {
	if (!raw) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			return null;
		}
		const seen = new Set<string>();
		const pins: QuickCommand[] = [];
		for (const value of parsed) {
			if (isPin(value) && !seen.has(value.command)) {
				seen.add(value.command);
				pins.push({
					argPlaceholder: value.argPlaceholder,
					command: value.command.slice(0, PIN_COMMAND_MAX),
					label: value.label.slice(0, PIN_LABEL_MAX) || value.command,
				});
			}
		}
		return pins.slice(0, CONSOLE_PIN_LIMIT);
	} catch {
		return null;
	}
}

export type AddPinResult =
	| { ok: true; pins: QuickCommand[] }
	| { ok: false; reason: string };

/** Add a command at the end; refuses blanks, repeats and a full list. */
export function addConsolePin(
	pins: readonly QuickCommand[],
	command: string,
	label = ""
): AddPinResult {
	const text = command.trim().slice(0, PIN_COMMAND_MAX);
	if (!text) {
		return { ok: false, reason: "Type a command to save" };
	}
	if (pins.some((pin) => pin.command === text)) {
		return { ok: false, reason: "This command is already saved" };
	}
	if (pins.length >= CONSOLE_PIN_LIMIT) {
		return {
			ok: false,
			reason: `You can save up to ${CONSOLE_PIN_LIMIT} commands`,
		};
	}
	const name = label.trim().slice(0, PIN_LABEL_MAX) || defaultPinLabel(text);
	return { ok: true, pins: [...pins, { command: text, label: name }] };
}

export function removeConsolePin(
	pins: readonly QuickCommand[],
	command: string
): QuickCommand[] {
	return pins.filter((pin) => pin.command !== command);
}

/** Move a saved command one place left (-1) or right (1). */
export function moveConsolePin(
	pins: readonly QuickCommand[],
	command: string,
	delta: -1 | 1
): QuickCommand[] {
	const from = pins.findIndex((pin) => pin.command === command);
	const to = from + delta;
	if (from === -1 || to < 0 || to >= pins.length) {
		return [...pins];
	}
	const next = [...pins];
	const [moved] = next.splice(from, 1);
	if (moved) {
		next.splice(to, 0, moved);
	}
	return next;
}

/** Whether the command box holds a command that is already saved. */
export function isPinned(
	pins: readonly QuickCommand[],
	command: string
): boolean {
	const text = command.trim();
	return text !== "" && pins.some((pin) => pin.command === text);
}
