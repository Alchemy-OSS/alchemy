"use client";

import {
	MAX_SOURCE_ADMINS,
	parseSteamId,
	type SourceAdmin,
	type SourceAdminRole,
	toSteam2,
} from "@alchemy/shared/source-admins";
import type { SourceModTarget } from "@alchemy/shared/source-mods";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@alchemy/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2 } from "lucide-react";
import {
	type ChangeEvent,
	type FormEvent,
	useCallback,
	useId,
	useState,
} from "react";
import { toast } from "sonner";

import { SkeletonOf } from "@/components/skullet";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { panelKeys } from "@/lib/panel/queries";
import {
	ADMIN_ROLE_OPTIONS,
	adminRoleLabel,
	adminsProblem,
	newAdmin,
	sameAdmins,
	steamIdInputError,
	withRole,
} from "@/lib/panel/source-mods";

import { usePanel } from "../panel-context";
import { SAMPLE_SOURCE_ADMINS } from "./skeleton-samples";

function RoleSelect({
	label,
	onChange,
	value,
}: {
	label: string;
	onChange: (role: SourceAdminRole) => void;
	value: SourceAdminRole;
}) {
	const onValueChange = useCallback(
		(next: string | null) => {
			const option = ADMIN_ROLE_OPTIONS.find((item) => item.value === next);
			if (option) {
				onChange(option.value);
			}
		},
		[onChange]
	);
	return (
		<Select onValueChange={onValueChange} value={value}>
			<SelectTrigger aria-label={label} className="w-full sm:w-40">
				<SelectValue>{adminRoleLabel(value)}</SelectValue>
			</SelectTrigger>
			<SelectContent>
				{ADMIN_ROLE_OPTIONS.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{option.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

function AdminRow({
	admin,
	flagsHint,
	onChange,
	onRemove,
}: {
	admin: SourceAdmin;
	flagsHint: string;
	onChange: (admin: SourceAdmin) => void;
	onRemove: (steamId64: string) => void;
}) {
	const title = admin.name || admin.steamId64;
	const onRole = useCallback(
		(role: SourceAdminRole) => onChange(withRole(admin, role)),
		[admin, onChange]
	);
	const onFlags = useCallback(
		(event: ChangeEvent<HTMLInputElement>) =>
			onChange({ ...admin, flags: event.target.value }),
		[admin, onChange]
	);
	const remove = useCallback(
		() => onRemove(admin.steamId64),
		[admin.steamId64, onRemove]
	);
	return (
		<li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
			<div className="min-w-0 flex-1">
				<p className="truncate font-medium text-sm">{title}</p>
				<p className="truncate font-mono text-muted-foreground text-xs">
					{admin.steamId64} · {toSteam2(admin.steamId64)}
				</p>
			</div>
			{admin.role === "custom" ? (
				<Input
					aria-label={`Flags of ${title}`}
					className="sm:w-48"
					onChange={onFlags}
					placeholder={flagsHint}
					value={admin.flags}
				/>
			) : null}
			<RoleSelect
				label={`Role of ${title}`}
				onChange={onRole}
				value={admin.role}
			/>
			<Button
				aria-label={`Remove ${title}`}
				onClick={remove}
				size="icon-sm"
				variant="ghost"
			>
				<Trash2 />
			</Button>
		</li>
	);
}

function AddAdminForm({
	admins,
	onAdd,
}: {
	admins: SourceAdmin[];
	onAdd: (admin: SourceAdmin) => void;
}) {
	const steamFieldId = useId();
	const nameFieldId = useId();
	const [steamId, setSteamId] = useState("");
	const [name, setName] = useState("");
	const [role, setRole] = useState<SourceAdminRole>("admin");
	const onSteamId = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => setSteamId(event.target.value),
		[]
	);
	const onName = useCallback(
		(event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	const error = steamIdInputError(steamId, admins);
	const full = admins.length >= MAX_SOURCE_ADMINS;
	const parsed = error ? null : parseSteamId(steamId);
	const submit = useCallback(
		(event: FormEvent<HTMLFormElement>) => {
			event.preventDefault();
			if (!parsed || full) {
				return;
			}
			onAdd(newAdmin(parsed, name, role));
			setSteamId("");
			setName("");
		},
		[full, name, onAdd, parsed, role]
	);
	return (
		<form className="grid gap-2" onSubmit={submit}>
			<div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
				<div className="grid gap-1">
					<Label htmlFor={steamFieldId}>Steam ID or profile link</Label>
					<Input
						aria-invalid={error !== null}
						id={steamFieldId}
						onChange={onSteamId}
						placeholder="7656119..."
						value={steamId}
					/>
				</div>
				<div className="grid gap-1">
					<Label htmlFor={nameFieldId}>Name (only for you)</Label>
					<Input
						id={nameFieldId}
						maxLength={64}
						onChange={onName}
						value={name}
					/>
				</div>
				<RoleSelect
					label="Role of the new admin"
					onChange={setRole}
					value={role}
				/>
				<Button disabled={!parsed || full} size="sm" type="submit">
					<Plus /> Add
				</Button>
			</div>
			{error ? <p className="text-destructive text-xs">{error}</p> : null}
			{full ? (
				<p className="text-muted-foreground text-xs">
					The list is full ({MAX_SOURCE_ADMINS} admins).
				</p>
			) : null}
		</form>
	);
}

/** What the note under the list says about entries the panel leaves alone. */
function unmanagedNote(count: number): string {
	if (count === 0) {
		return "";
	}
	return ` ${count} other ${count === 1 ? "entry" : "entries"} in that file (groups or admins with a password) stay as they are.`;
}

/** The editable list: a draft of the saved admins, written back on Save. */
function AdminsEditor({
	path,
	saved,
	target,
	unmanaged,
}: {
	path: string;
	saved: SourceAdmin[];
	target: SourceModTarget;
	unmanaged: number;
}) {
	const { server } = usePanel();
	const queryClient = useQueryClient();
	// Null while the list shown is the saved one.
	const [draft, setDraft] = useState<SourceAdmin[] | null>(null);
	const admins = draft ?? saved;
	const save = useMutation({
		mutationFn: (next: SourceAdmin[]) =>
			api.sourceMods.saveAdmins(server.id, next),
		onError: (error) =>
			toast.error(`Could not save the admins: ${errorMessage(error)}`),
		onSuccess: (result) => {
			queryClient.setQueryData(panelKeys.sourceAdmins(server.id), {
				admins: result.admins,
				path: result.path,
				unmanaged: result.unmanaged,
			});
			setDraft(null);
			toast.success(
				result.reloaded
					? "Admins saved and loaded on the server"
					: "Admins saved. They apply the next time the server starts."
			);
		},
	});
	const onAdd = useCallback(
		(admin: SourceAdmin) => setDraft([...admins, admin]),
		[admins]
	);
	const onChange = useCallback(
		(next: SourceAdmin) =>
			setDraft(
				admins.map((admin) =>
					admin.steamId64 === next.steamId64 ? next : admin
				)
			),
		[admins]
	);
	const onRemove = useCallback(
		(steamId64: string) =>
			setDraft(admins.filter((admin) => admin.steamId64 !== steamId64)),
		[admins]
	);
	const reset = useCallback(() => setDraft(null), []);
	const submit = useCallback(() => save.mutate(admins), [admins, save]);
	const dirty = draft !== null && !sameAdmins(draft, saved);
	const problem = adminsProblem(admins, target.framework);
	const flagsHint =
		target.framework === "sourcemod" ? "bcd" : "@css/kick,@css/ban";

	return (
		<>
			{admins.length === 0 ? (
				<p className="text-muted-foreground text-sm">
					No admins yet. Add yourself as Owner to get every command.
				</p>
			) : (
				<ul className="divide-y divide-background">
					{admins.map((admin) => (
						<AdminRow
							admin={admin}
							flagsHint={flagsHint}
							key={admin.steamId64}
							onChange={onChange}
							onRemove={onRemove}
						/>
					))}
				</ul>
			)}
			<AddAdminForm admins={admins} onAdd={onAdd} />
			{problem ? <p className="text-destructive text-xs">{problem}</p> : null}
			<div className="flex flex-wrap items-center gap-2">
				<Button
					disabled={!dirty || problem !== null || save.isPending}
					onClick={submit}
					size="sm"
				>
					{save.isPending ? <Loader2 className="animate-spin" /> : null}
					Save admins
				</Button>
				{dirty ? (
					<Button onClick={reset} size="sm" variant="ghost">
						Discard changes
					</Button>
				) : null}
			</div>
			<p className="text-muted-foreground text-xs">
				Saved to <code className="font-mono">{path}</code>.
				{unmanagedNote(unmanaged)}
			</p>
		</>
	);
}

/** Who has admin rights in the game (SourceMod or CounterStrikeSharp). */
export function SourceAdminsCard({ target }: { target: SourceModTarget }) {
	const { server } = usePanel();
	const query = useQuery({
		queryFn: () => api.sourceMods.admins(server.id),
		queryKey: panelKeys.sourceAdmins(server.id),
	});
	return (
		<Card>
			<CardHeader>
				<CardTitle>Game admins</CardTitle>
				<CardDescription>
					Players who may use admin commands in the game, such as kick, ban and
					change map. This is separate from who can open this panel.
				</CardDescription>
			</CardHeader>
			<CardContent className="grid grid-cols-1 gap-4 py-4">
				{query.isError ? (
					<p className="text-destructive text-sm">
						{errorMessage(query.error)}
					</p>
				) : (
					<SkeletonOf
						data={query.data}
						id="panel-source-admins"
						label="Loading admins"
						sample={SAMPLE_SOURCE_ADMINS}
					>
						{(data) => (
							<div className="grid gap-4">
								<AdminsEditor
									path={data.path}
									saved={data.admins}
									target={target}
									unmanaged={data.unmanaged}
								/>
							</div>
						)}
					</SkeletonOf>
				)}
			</CardContent>
		</Card>
	);
}
