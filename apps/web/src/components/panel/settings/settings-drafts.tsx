"use client";

import { Button } from "@alchemy/ui/components/button";
import { Loader2, RotateCw, X } from "lucide-react";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { Keys } from "@/components/keys";
import {
	type DraftState,
	restartFollowUp,
	type SaveOutcome,
	summarizeDrafts,
} from "@/lib/panel/settings-drafts";
import { SETTINGS_SECTIONS } from "@/lib/panel/settings-sections";
import { useServerSocket } from "@/lib/panel/use-server-socket";

import { useUnsavedChangesGuard } from "../navigation-guard";
import { agentAvailable, usePanel } from "../panel-context";
import { usePanelActions } from "../use-panel-actions";

interface DraftHandlers {
	/** Drops the edits. May return a function that brings them back. */
	discard: () => (() => void) | undefined;
	save: () => Promise<SaveOutcome | undefined>;
}

interface DraftRegistry {
	handlers: Map<string, DraftHandlers>;
	register: (id: string, handlers: DraftHandlers) => () => void;
	report: (state: DraftState) => void;
}

const DraftRegistryContext = createContext<DraftRegistry | null>(null);
const DraftStatesContext = createContext<readonly DraftState[]>([]);

function sameState(a: DraftState, b: DraftState): boolean {
	return (
		a.label === b.label &&
		a.dirty === b.dirty &&
		a.invalid === b.invalid &&
		a.pending === b.pending &&
		a.changes === b.changes &&
		a.restarts === b.restarts
	);
}

const SECTION_ORDER = new Map(
	SETTINGS_SECTIONS.map((section, index) => [section.id, index])
);

function bySectionOrder(a: DraftState, b: DraftState): number {
	return (SECTION_ORDER.get(a.id) ?? 0) - (SECTION_ORDER.get(b.id) ?? 0);
}

/**
 * Collects the unsaved edits of every Settings card, so one bar can save or
 * discard them and the panel can ask before leaving the page.
 */
export function SettingsDraftsProvider({ children }: { children: ReactNode }) {
	const [states, setStates] = useState<readonly DraftState[]>([]);
	const handlersRef = useRef(new Map<string, DraftHandlers>());

	const report = useCallback((state: DraftState) => {
		setStates((prev) => {
			const index = prev.findIndex((other) => other.id === state.id);
			if (index === -1) {
				return [...prev, state].sort(bySectionOrder);
			}
			const current = prev[index];
			if (current && sameState(current, state)) {
				return prev;
			}
			const next = [...prev];
			next[index] = state;
			return next;
		});
	}, []);

	const register = useCallback((id: string, handlers: DraftHandlers) => {
		handlersRef.current.set(id, handlers);
		return () => {
			// A card that remounts registers again first: keep the newer one.
			if (handlersRef.current.get(id) === handlers) {
				handlersRef.current.delete(id);
				setStates((prev) => prev.filter((other) => other.id !== id));
			}
		};
	}, []);

	const registry = useMemo<DraftRegistry>(
		() => ({ handlers: handlersRef.current, register, report }),
		[register, report]
	);

	return (
		<DraftRegistryContext.Provider value={registry}>
			<DraftStatesContext.Provider value={states}>
				{children}
			</DraftStatesContext.Provider>
		</DraftRegistryContext.Provider>
	);
}

/** Ids of the sections that hold unsaved edits (for the dots in the index). */
export function useDirtySections(): ReadonlySet<string> {
	const states = useContext(DraftStatesContext);
	return useMemo(
		() => new Set(states.filter((s) => s.dirty).map((s) => s.id)),
		[states]
	);
}

/**
 * Report a card's unsaved edits to the Settings bar. Returns true when the
 * bar looks after saving, so the card leaves out its own Save button. Outside
 * Settings (the Mods tab reuses a card) it returns false and the card keeps
 * its buttons; leaving the page still asks first.
 */
export function useSettingsDraft(draft: {
	changes?: number;
	dirty: boolean;
	discard: () => (() => void) | undefined;
	id: string;
	invalid?: boolean;
	label: string;
	pending?: boolean;
	restarts?: boolean;
	save: () => Promise<SaveOutcome | undefined>;
}): boolean {
	const registry = useContext(DraftRegistryContext);
	const managed = registry !== null;
	const {
		id,
		label,
		dirty,
		invalid = false,
		pending = false,
		changes,
		restarts,
	} = draft;

	const saveRef = useRef(draft.save);
	const discardRef = useRef(draft.discard);
	useEffect(() => {
		saveRef.current = draft.save;
		discardRef.current = draft.discard;
	});

	useEffect(() => {
		if (!registry) {
			return;
		}
		return registry.register(id, {
			discard: () => discardRef.current(),
			save: () => saveRef.current(),
		});
	}, [id, registry]);

	useEffect(() => {
		registry?.report({ changes, dirty, id, invalid, label, pending, restarts });
	}, [changes, dirty, id, invalid, label, pending, registry, restarts]);

	// On its own, the card guards its edits itself.
	useUnsavedChangesGuard(`settings-draft:${id}`, !managed && dirty, label);
	return managed;
}

function isSaveShortcut(event: KeyboardEvent): boolean {
	return (
		event.key.toLowerCase() === "s" &&
		(event.ctrlKey || event.metaKey) &&
		!(event.altKey || event.shiftKey)
	);
}

function JumpButton({
	id,
	onJump,
	children,
}: {
	id: string;
	onJump: (sectionId: string) => void;
	children: ReactNode;
}) {
	const onClick = useCallback(() => onJump(id), [id, onJump]);
	return (
		<button
			className="rounded-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
			onClick={onClick}
			type="button"
		>
			{children}
		</button>
	);
}

function RestartFollowUp({
	message,
	onDone,
}: {
	message: string;
	onDone: () => void;
}) {
	const { server, can } = usePanel();
	const { power, busy } = usePanelActions(server);
	const canRestart =
		can("power") && server.status === "active" && agentAvailable(server);
	const restart = useCallback(() => {
		power.mutate("restart");
		onDone();
	}, [onDone, power]);
	return (
		<div className="flex flex-col gap-2 rounded-md border bg-background px-3 py-2 shadow-lg sm:flex-row sm:items-center">
			<p className="min-w-0 flex-1 text-[13px]" role="status">
				{message}
				{canRestart ? null : (
					<span className="text-muted-foreground">
						{" "}
						Ask someone with the Power permission.
					</span>
				)}
			</p>
			<div className="flex shrink-0 items-center gap-1.5">
				{canRestart ? (
					<Button disabled={busy} onClick={restart} size="sm">
						<RotateCw /> Restart now
					</Button>
				) : null}
				<Button
					aria-label="Dismiss"
					onClick={onDone}
					size="icon-sm"
					variant="ghost"
				>
					<X />
				</Button>
			</div>
		</div>
	);
}

/**
 * The one place to save Settings: sticks to the bottom of the window while
 * any card holds edits. After a save that waits for a restart it offers the
 * restart instead.
 */
export function UnsavedChangesBar({
	onJump,
}: {
	onJump: (sectionId: string) => void;
}) {
	const { server } = usePanel();
	const socket = useServerSocket();
	const registry = useContext(DraftRegistryContext);
	const states = useContext(DraftStatesContext);
	const summary = useMemo(() => summarizeDrafts(states), [states]);
	const [saving, setSaving] = useState(false);
	const [followUp, setFollowUp] = useState<string | null>(null);
	const powerState = socket.powerState ?? server.powerState;
	const powerStateRef = useRef(powerState);
	const hasEdits = summary.dirty.length > 0;

	useEffect(() => {
		powerStateRef.current = powerState;
		// Somebody restarted or stopped the server: nothing waits any more.
		if (powerState !== "running") {
			setFollowUp(null);
		}
	}, [powerState]);

	useUnsavedChangesGuard("settings", hasEdits, summary.guardLabel);

	const blocked = summary.invalid || saving || summary.pending;
	const saveAll = useCallback(async () => {
		if (!registry || blocked || summary.dirty.length === 0) {
			return;
		}
		setSaving(true);
		// One after the other: every save answers with the whole server, and
		// the last answer must be the newest.
		const outcomes = await summary.dirty.reduce<
			Promise<(SaveOutcome | undefined)[]>
		>(async (previous, draft) => {
			const done = await previous;
			try {
				done.push(await registry.handlers.get(draft.id)?.save());
			} catch {
				// The card's own message says what went wrong; its edits stay.
			}
			return done;
		}, Promise.resolve([]));
		setSaving(false);
		setFollowUp(restartFollowUp(outcomes, powerStateRef.current ?? undefined));
	}, [blocked, registry, summary.dirty]);

	const discardAll = useCallback(() => {
		if (!registry) {
			return;
		}
		const restores = summary.dirty.map((draft) =>
			registry.handlers.get(draft.id)?.discard()
		);
		toast("Changes discarded", {
			action: {
				label: "Undo",
				onClick: () => {
					for (const restore of restores) {
						restore?.();
					}
				},
			},
		});
	}, [registry, summary.dirty]);

	const saveRef = useRef(saveAll);
	useEffect(() => {
		saveRef.current = saveAll;
	}, [saveAll]);
	useEffect(() => {
		if (!hasEdits) {
			return;
		}
		const onKey = (event: KeyboardEvent) => {
			if (!isSaveShortcut(event)) {
				return;
			}
			const target = event.target as Element | null;
			if (target?.closest?.('[role="dialog"], [role="alertdialog"]')) {
				return;
			}
			event.preventDefault();
			saveRef.current();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [hasEdits]);

	const clearFollowUp = useCallback(() => setFollowUp(null), []);

	if (!hasEdits) {
		return followUp ? (
			<div className="sticky bottom-4 z-20">
				<RestartFollowUp message={followUp} onDone={clearFollowUp} />
			</div>
		) : null;
	}

	return (
		<section
			aria-label="Unsaved changes"
			className="sticky bottom-4 z-20"
			data-settings-unsaved=""
		>
			<div className="flex flex-col gap-2 rounded-md border bg-background px-3 py-2 shadow-lg sm:flex-row sm:items-center">
				<div className="flex min-w-0 flex-1 items-start gap-2 text-[13px]">
					<span
						aria-hidden
						className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning"
					/>
					<p aria-live="polite" className="min-w-0">
						<span className="font-medium">Unsaved changes</span>
						<span className="text-muted-foreground"> in </span>
						{summary.dirty.length > 3
							? summary.where
							: summary.dirty.map((draft, index) => (
									<span key={draft.id}>
										{index > 0 ? (
											<span className="text-muted-foreground">
												{index === summary.dirty.length - 1 ? " and " : ", "}
											</span>
										) : null}
										<JumpButton id={draft.id} onJump={onJump}>
											{draft.label}
										</JumpButton>
									</span>
								))}
						{summary.invalid ? (
							<span className="text-destructive">
								. Fix the marked fields first.
							</span>
						) : null}
						{!summary.invalid && summary.restarts ? (
							<span className="text-muted-foreground">
								. Saving restarts the server.
							</span>
						) : null}
					</p>
				</div>
				<div className="flex shrink-0 items-center justify-end gap-1.5">
					<Keys className="mr-1 hidden md:inline-flex" keys={["Ctrl", "S"]} />
					<Button
						disabled={saving}
						onClick={discardAll}
						size="sm"
						variant="ghost"
					>
						Discard
					</Button>
					<Button disabled={blocked} onClick={saveAll} size="sm">
						{saving ? <Loader2 className="animate-spin" /> : null}
						{summary.saveLabel}
					</Button>
				</div>
			</div>
		</section>
	);
}
