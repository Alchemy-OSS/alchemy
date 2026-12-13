"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import {
	normalizeServerGroup,
	resolveServerGroup,
	SERVER_GROUP_MAX_CHARS,
	serverGroupKey,
	serverGroupNames,
} from "@alchemy/shared/server-groups";
import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@alchemy/ui/components/dropdown-menu";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { cn } from "@alchemy/ui/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import {
	CheckCircle2,
	FolderInput,
	Loader2,
	MinusCircle,
	Tag,
	XCircle,
} from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { availableActions } from "@/components/server-power-actions";
import { api } from "@/lib/api";
import {
	type BulkOutcome,
	type FleetAction,
	runBulk,
} from "@/lib/dashboard-bulk";
import {
	type BulkResultRow,
	type BulkResults,
	bulkResultRows,
	canSetGroup,
	groupCounts,
	groupFilterLabel,
	moveTitle,
	NO_GROUP,
	NO_GROUP_LABEL,
	withSleep,
} from "@/lib/dashboard-groups";
import { errorMessage } from "@/lib/errors";
import { queryKeys } from "@/lib/query-keys";

/** What the bulk bar may do to a server: the quick power actions plus sleep. */
export function fleetActions(server: GameServerDto): FleetAction[] {
	return withSleep(availableActions(server), server);
}

// ---- One result per server ------------------------------------------------

/** The last bulk result, kept so its toast can open the full list. */
export function useBulkResults() {
	const [results, setResults] = useState<BulkResults | null>(null);
	const [open, setOpen] = useState(false);
	const keep = useCallback((next: BulkResults) => setResults(next), []);
	const show = useCallback(() => setOpen(true), []);
	return useMemo(
		() => ({ keep, open, results, setOpen, show }),
		[keep, open, results, show]
	);
}

export type BulkResultsState = ReturnType<typeof useBulkResults>;

const RESULT_ICON = {
	done: CheckCircle2,
	failed: XCircle,
	skipped: MinusCircle,
} as const;

const RESULT_TEXT = {
	done: "Done",
	failed: "Failed",
	skipped: "Skipped",
} as const;

function ResultRow({ row }: { row: BulkResultRow }) {
	const Icon = RESULT_ICON[row.result];
	return (
		<li className="flex items-start gap-2 py-1.5">
			<Icon
				aria-hidden
				className={cn(
					"mt-0.5 size-3.5 shrink-0",
					row.result === "done" && "text-success",
					row.result === "failed" && "text-destructive",
					row.result === "skipped" && "text-muted-foreground"
				)}
			/>
			<span className="min-w-0 flex-1">
				<span className="block truncate font-medium">{row.name}</span>
				<span className="block text-[12px] text-muted-foreground">
					{RESULT_TEXT[row.result]}
					{row.detail ? `. ${row.detail}` : null}
				</span>
			</span>
		</li>
	);
}

/** Every server of the last bulk action with what happened to it. */
export function BulkResultsDialog({ state }: { state: BulkResultsState }) {
	const { results } = state;
	return (
		<Dialog onOpenChange={state.setOpen} open={state.open && results !== null}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>{results?.title}</DialogTitle>
					<DialogDescription>What happened on each server.</DialogDescription>
				</DialogHeader>
				<ul className="max-h-72 divide-y divide-background overflow-y-auto rounded-xl bg-card text-[13px] *:px-3">
					{results?.rows.map((row) => (
						<ResultRow key={row.id} row={row} />
					))}
				</ul>
				<DialogFooter showCloseButton />
			</DialogContent>
		</Dialog>
	);
}

/** The toast button that opens the list, for actions on more than one server. */
export function resultsToastAction(
	results: BulkResults,
	state: BulkResultsState
): { label: string; onClick: () => void } | undefined {
	state.keep(results);
	return results.rows.length > 1
		? { label: "See each server", onClick: state.show }
		: undefined;
}

// ---- Group filter -----------------------------------------------------------

const ALL_GROUPS = "*";

/**
 * "All groups", each group with its size, and "Not in a group". Hidden
 * while no server is in a group.
 */
export function GroupFilterMenu({
	servers,
	value,
	onChange,
}: {
	servers: readonly GameServerDto[];
	value: string;
	onChange: (group: string) => void;
}) {
	const names = useMemo(() => serverGroupNames(servers), [servers]);
	const counts = useMemo(() => groupCounts(servers), [servers]);
	const onValue = useCallback(
		(next: unknown) => onChange(next === ALL_GROUPS ? "" : String(next)),
		[onChange]
	);
	if (names.length === 0 && !value) {
		return null;
	}
	const label = groupFilterLabel(value);
	const ungrouped = counts.get("") ?? 0;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						aria-label={`Server group: ${label}`}
						size="sm"
						variant={value ? "secondary" : "ghost"}
					/>
				}
			>
				<Tag />
				<span className="hidden max-w-32 truncate sm:inline">{label}</span>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-52">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Show</DropdownMenuLabel>
					<DropdownMenuRadioGroup
						onValueChange={onValue}
						value={value || ALL_GROUPS}
					>
						<DropdownMenuRadioItem value={ALL_GROUPS}>
							<span className="flex-1">All groups</span>
							<span className="text-muted-foreground tabular-nums">
								{servers.length}
							</span>
						</DropdownMenuRadioItem>
						{names.map((name) => (
							<DropdownMenuRadioItem key={name} value={name}>
								<span className="flex-1 truncate">{name}</span>
								<span className="text-muted-foreground tabular-nums">
									{counts.get(serverGroupKey(name)) ?? 0}
								</span>
							</DropdownMenuRadioItem>
						))}
						{ungrouped > 0 || value === NO_GROUP ? (
							<DropdownMenuRadioItem value={NO_GROUP}>
								<span className="flex-1">{NO_GROUP_LABEL}</span>
								<span className="text-muted-foreground tabular-nums">
									{ungrouped}
								</span>
							</DropdownMenuRadioItem>
						) : null}
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

// ---- Move the selected servers to a group ----------------------------------

function plural(count: number, word: string): string {
	return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The group every server shares, or "" when they differ. */
function sharedGroup(servers: readonly GameServerDto[]): string {
	const [first, ...rest] = servers;
	if (!first) {
		return "";
	}
	const key = serverGroupKey(first.group);
	return rest.every((server) => serverGroupKey(server.group) === key)
		? (normalizeServerGroup(first.group) ?? "")
		: "";
}

function GroupChip({
	name,
	onPick,
}: {
	name: string;
	onPick: (name: string) => void;
}) {
	const onClick = useCallback(() => onPick(name), [name, onPick]);
	return (
		<Button onClick={onClick} size="sm" type="button" variant="outline">
			{name}
		</Button>
	);
}

function MoveDialogBody({
	selected,
	names,
	onClose,
	results,
}: {
	selected: readonly GameServerDto[];
	names: readonly string[];
	onClose: () => void;
	results: BulkResultsState;
}) {
	const queryClient = useQueryClient();
	const inputId = useId();
	const [name, setName] = useState(() => sharedGroup(selected));
	const [busy, setBusy] = useState(false);
	const targets = useMemo(() => selected.filter(canSetGroup), [selected]);
	const skipped = useMemo(
		() => selected.filter((server) => !canSetGroup(server)),
		[selected]
	);
	const anyGrouped = targets.some(
		(server) => normalizeServerGroup(server.group) !== null
	);

	const move = useCallback(
		async (wanted: string | null) => {
			const group = resolveServerGroup(wanted, names);
			setBusy(true);
			try {
				const outcome: BulkOutcome<GameServerDto> = await runBulk(
					targets,
					(server) => api.updateServer(server.id, { group }),
					{ describeError: (error) => errorMessage(error) }
				);
				const title = moveTitle(group, outcome.ok.length);
				const rows = bulkResultRows(
					outcome,
					skipped,
					"You cannot change this server's settings"
				);
				const action = resultsToastAction({ rows, title }, results);
				if (outcome.failed.length === 0) {
					toast.success(title, { action });
				} else {
					toast.error(
						`${plural(outcome.failed.length, "server")} could not be moved`,
						{ action }
					);
				}
				onClose();
			} finally {
				setBusy(false);
				queryClient.invalidateQueries({ queryKey: queryKeys.servers });
			}
		},
		[names, onClose, queryClient, results, skipped, targets]
	);

	const onSubmit = useCallback(
		(event: React.FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (normalizeServerGroup(name)) {
				move(name);
			}
		},
		[move, name]
	);
	const onRemove = useCallback(() => move(null), [move]);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);

	return (
		<form className="grid gap-4" onSubmit={onSubmit}>
			<DialogHeader>
				<DialogTitle>Move to a group</DialogTitle>
				<DialogDescription>
					{targets.length === 1 && targets[0]
						? `Put ${targets[0].name} in a group to find it and act on it with others.`
						: `Put ${plural(targets.length, "server")} in a group to find them and act on them together.`}
					{skipped.length > 0
						? ` ${plural(skipped.length, "selected server")} will be left alone because you cannot change ${skipped.length === 1 ? "its" : "their"} settings.`
						: null}
				</DialogDescription>
			</DialogHeader>
			<div className="grid gap-2">
				<Label htmlFor={inputId}>Group name</Label>
				<Input
					autoComplete="off"
					disabled={busy}
					id={inputId}
					maxLength={SERVER_GROUP_MAX_CHARS}
					onChange={onChange}
					placeholder="For example Lobby or Survival"
					value={name}
				/>
				{names.length > 0 ? (
					<div className="flex flex-wrap gap-1.5">
						{names.map((entry) => (
							<GroupChip key={entry} name={entry} onPick={setName} />
						))}
					</div>
				) : null}
			</div>
			<DialogFooter>
				{anyGrouped ? (
					<Button
						className="sm:mr-auto"
						disabled={busy}
						onClick={onRemove}
						type="button"
						variant="ghost"
					>
						Take out of group
					</Button>
				) : null}
				<Button
					disabled={busy}
					onClick={onClose}
					type="button"
					variant="outline"
				>
					Cancel
				</Button>
				<Button
					disabled={busy || !normalizeServerGroup(name) || targets.length === 0}
					type="submit"
				>
					{busy ? <Loader2 className="animate-spin" /> : null}
					Move
				</Button>
			</DialogFooter>
		</form>
	);
}

/**
 * "Group" in the bulk bar: puts the selected servers in a group, one
 * settings change per server with the usual permission check.
 */
export function BulkGroupAction({
	selected,
	servers,
	disabled,
	results,
}: {
	selected: readonly GameServerDto[];
	/** Every server on the dashboard, for the names of the groups in use. */
	servers: readonly GameServerDto[];
	disabled: boolean;
	results: BulkResultsState;
}) {
	const [open, setOpen] = useState(false);
	const names = useMemo(() => serverGroupNames(servers), [servers]);
	const count = selected.filter(canSetGroup).length;
	const onOpen = useCallback(() => setOpen(true), []);
	const onClose = useCallback(() => setOpen(false), []);
	if (count === 0) {
		return null;
	}
	return (
		<>
			<Button
				className="shrink-0"
				disabled={disabled}
				onClick={onOpen}
				size="sm"
				title={
					count === selected.length
						? "Move to a group"
						: `Applies to ${count} of the ${selected.length} selected`
				}
				variant="ghost"
			>
				<FolderInput />
				Group
				{count === selected.length ? null : (
					<span className="text-muted-foreground tabular-nums">{count}</span>
				)}
			</Button>
			<Dialog onOpenChange={setOpen} open={open}>
				<DialogContent className="sm:max-w-md">
					{open ? (
						<MoveDialogBody
							names={names}
							onClose={onClose}
							results={results}
							selected={selected}
						/>
					) : null}
				</DialogContent>
			</Dialog>
		</>
	);
}
