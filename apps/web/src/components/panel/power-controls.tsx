"use client";

import type { GameServerDto, PowerAction } from "@alchemy/shared/api";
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
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import {
	Loader2,
	Moon,
	MoreHorizontal,
	Play,
	RotateCw,
	Skull,
	Square,
	Sunrise,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { READY_IN } from "@/lib/copy";
import { canForceKill, visiblePowerActions } from "@/lib/panel/live-state";
import { useServerSocket } from "@/lib/panel/use-server-socket";
import {
	SERVER_PAUSED_TEXT,
	startsHidden,
	startsPausedFor,
	withoutStarts,
} from "@/lib/starts-paused-view";
import { keepsAddress } from "@/lib/static-ip";
import { trialHoursUsedUp } from "@/lib/trial";
import { useFeatures } from "@/lib/use-billing";

import { GetHelp, GetHelpMenuItems } from "./get-help";
import { agentAvailable, usePanel } from "./panel-context";
import { usePanelActions } from "./use-panel-actions";

type Confirm = "kill" | "hibernate" | null;

const POWER_BUTTONS: {
	action: Exclude<PowerAction, "kill">;
	icon: typeof Play;
	label: string;
	variant: "default" | "outline";
}[] = [
	{ action: "start", icon: Play, label: "Start", variant: "default" },
	{ action: "restart", icon: RotateCw, label: "Restart", variant: "outline" },
	{ action: "stop", icon: Square, label: "Stop", variant: "outline" },
];

function PowerButton({
	action,
	compact,
	disabled,
	pending,
	onRun,
}: {
	action: (typeof POWER_BUTTONS)[number];
	compact: boolean;
	disabled: boolean;
	pending: boolean;
	onRun: (action: PowerAction) => void;
}) {
	const Icon = action.icon;
	const onClick = useCallback(() => onRun(action.action), [action, onRun]);
	return (
		<Button
			aria-label={compact ? action.label : undefined}
			disabled={disabled}
			onClick={onClick}
			size={compact ? "icon-sm" : "sm"}
			title={compact ? action.label : undefined}
			variant={compact ? "ghost" : action.variant}
		>
			{pending ? <Loader2 className="animate-spin" /> : <Icon />}
			{compact ? null : action.label}
		</Button>
	);
}

/** In place of Start, Restart and Wake while starts are paused. */
function PausedNote() {
	return (
		<p className="max-w-sm text-muted-foreground text-xs">
			{SERVER_PAUSED_TEXT}
		</p>
	);
}

/**
 * The icon-only set for the stuck tab strip: the everyday actions (Start,
 * Restart, Stop, Wake) and nothing that needs a confirmation.
 */
export function CompactPowerControls() {
	const { server, can } = usePanel();
	const socket = useServerSocket();
	const { power, wake, busy, pendingPower, wakePending } =
		usePanelActions(server);
	const runPower = power.mutate;
	const runWake = wake.mutate;
	const onRun = useCallback(
		(action: PowerAction) => runPower(action),
		[runPower]
	);
	const onWake = useCallback(() => runWake(), [runWake]);
	const paused = startsPausedFor(useFeatures(), server);

	if (!can("power")) {
		return null;
	}
	if (server.status === "hibernated") {
		if (paused) {
			// The full controls in the header carry the pause sentence.
			return null;
		}
		return (
			<Button
				aria-label="Wake"
				disabled={wakePending || trialHoursUsedUp(server)}
				onClick={onWake}
				size="icon-sm"
				title="Wake"
				variant="ghost"
			>
				{wakePending ? <Loader2 className="animate-spin" /> : <Sunrise />}
			</Button>
		);
	}
	if (server.status !== "active" || !agentAvailable(server)) {
		return null;
	}
	const visible = withoutStarts(
		visiblePowerActions(socket.powerState ?? server.powerState),
		paused
	);
	return (
		<div className="flex items-center gap-0.5">
			{POWER_BUTTONS.filter((b) => visible.includes(b.action)).map((b) => (
				<PowerButton
					action={b}
					compact
					disabled={busy}
					key={b.action}
					onRun={onRun}
					pending={pendingPower === b.action}
				/>
			))}
		</div>
	);
}

/** A sleeping or suspended server: Wake, or the pause sentence in its place. */
function AsleepControls({
	server,
	paused,
	pending,
	onWake,
	wakeRef,
}: {
	server: GameServerDto;
	paused: boolean;
	pending: boolean;
	onWake: () => void;
	wakeRef: (node: HTMLButtonElement | null) => void;
}) {
	if (server.status === "hibernated" && paused) {
		return (
			<div className="flex flex-wrap items-center gap-1.5">
				<PausedNote />
				<GetHelp />
			</div>
		);
	}
	const exhausted = trialHoursUsedUp(server);
	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<Button
				disabled={pending || server.status === "suspended" || exhausted}
				onClick={onWake}
				ref={wakeRef}
				size="sm"
				title={exhausted ? "Free hours used up: upgrade to wake" : undefined}
			>
				{pending ? <Loader2 className="animate-spin" /> : <Sunrise />}
				Wake
			</Button>
			<GetHelp />
		</div>
	);
}

/** Start or Restart + Stop, an overflow menu (Sleep, Force kill), and Wake. */
export function PowerControls() {
	const { server, can } = usePanel();
	const socket = useServerSocket();
	const {
		power,
		wake,
		hibernate,
		busy,
		hibernatePending,
		pendingPower,
		wakePending,
	} = usePanelActions(server);
	const [confirm, setConfirm] = useState<Confirm>(null);
	// The dialog keeps the last copy while it animates closed (confirm is null by then).
	const [shown, setShown] = useState<Exclude<Confirm, null>>("hibernate");
	// The menu item that opened the dialog unmounts and the menu trigger is
	// disabled while busy, so focus returns to the group (its first enabled button).
	const groupRef = useRef<HTMLDivElement>(null);
	// After a hibernate started here, Wake takes focus once it appears, unless
	// the user has already moved focus somewhere else.
	const focusWakeRef = useRef<boolean>(false);
	const wakeRef = useCallback((node: HTMLButtonElement | null) => {
		if (!(node && focusWakeRef.current)) {
			return;
		}
		focusWakeRef.current = false;
		const active = document.activeElement;
		if (!active || active === document.body) {
			node.focus();
		}
	}, []);

	const powerState = socket.powerState ?? server.powerState;
	const paused = startsPausedFor(useFeatures(), server);

	const onRun = useCallback(
		(action: PowerAction) => {
			if (action === "kill") {
				setShown("kill");
				setConfirm("kill");
				return;
			}
			power.mutate(action);
		},
		[power]
	);
	const onWake = useCallback(() => wake.mutate(), [wake]);
	const askHibernate = useCallback(() => {
		setShown("hibernate");
		setConfirm("hibernate");
	}, []);
	const askKill = useCallback(() => {
		setShown("kill");
		setConfirm("kill");
	}, []);
	const onConfirm = useCallback(() => {
		if (confirm === "kill") {
			power.mutate("kill");
		} else if (confirm === "hibernate") {
			focusWakeRef.current = true;
			hibernate.mutate(undefined, {
				onError: () => {
					focusWakeRef.current = false;
				},
			});
		}
		setConfirm(null);
	}, [confirm, power, hibernate]);
	const onOpenChange = useCallback((open: boolean) => {
		if (!open) {
			setConfirm(null);
		}
	}, []);

	if (!can("power")) {
		return <GetHelp />;
	}

	if (server.status === "hibernated" || server.status === "suspended") {
		return (
			<AsleepControls
				onWake={onWake}
				paused={paused}
				pending={wakePending}
				server={server}
				wakeRef={wakeRef}
			/>
		);
	}

	if (server.status !== "active" || !agentAvailable(server)) {
		return <GetHelp />;
	}

	const offered = visiblePowerActions(powerState);
	const shownActions = withoutStarts(offered, paused);
	const visible = POWER_BUTTONS.filter((b) => shownActions.includes(b.action));
	const killable = canForceKill(powerState);

	return (
		<>
			<div
				className="flex flex-wrap items-center gap-1.5 outline-none"
				ref={groupRef}
				tabIndex={-1}
			>
				{startsHidden(offered, paused) ? <PausedNote /> : null}
				{visible.map((b) => (
					<PowerButton
						action={b}
						compact={false}
						disabled={busy}
						key={b.action}
						onRun={onRun}
						pending={pendingPower === b.action}
					/>
				))}
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								aria-label="More power actions"
								disabled={busy}
								size="icon-sm"
								variant="outline"
							/>
						}
					>
						{hibernatePending || pendingPower === "kill" ? (
							<Loader2 className="animate-spin" />
						) : (
							<MoreHorizontal />
						)}
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-64">
						<DropdownMenuItem className="items-start" onClick={askHibernate}>
							<Moon className="mt-0.5" />
							<span className="grid gap-0.5">
								<span>Sleep</span>
								<span className="text-[11px] text-muted-foreground">
									Saves the world and turns the server off. Your files are kept.
									Wake it any time.
								</span>
							</span>
						</DropdownMenuItem>
						{killable ? (
							<>
								<DropdownMenuSeparator />
								<DropdownMenuItem
									className="items-start"
									onClick={askKill}
									variant="destructive"
								>
									<Skull className="mt-0.5" />
									<span className="grid gap-0.5">
										<span>Force kill</span>
										<span className="text-[11px] text-muted-foreground">
											Stops the game at once without saving. Only for when Stop
											does not work.
										</span>
									</span>
								</DropdownMenuItem>
							</>
						) : null}
						<DropdownMenuSeparator />
						<GetHelpMenuItems />
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			<AlertDialog onOpenChange={onOpenChange} open={confirm !== null}>
				<AlertDialogContent finalFocus={groupRef}>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{shown === "kill"
								? "Force kill the game?"
								: "Put this server to sleep?"}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{shown === "kill"
								? "The game is stopped at once without saving. Recent progress may be lost and files can be damaged. Use Stop whenever you can."
								: `The world is saved, then the server turns off. Your files are kept${keepsAddress(server) ? " and the address stays the same" : "; the address may change when it wakes"}. Waking it takes ${READY_IN}.`}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							onClick={onConfirm}
							variant={shown === "kill" ? "destructive" : "default"}
						>
							{shown === "kill" ? "Force kill" : "Sleep"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
