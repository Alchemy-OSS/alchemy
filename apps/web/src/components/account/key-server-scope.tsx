"use client";

import type { GameServerDto } from "@alchemy/shared/api";
import {
	API_KEY_CREATED_SERVERS,
	API_KEY_MAX_SERVER_IDS,
} from "@alchemy/shared/api-keys";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { useCallback, useId } from "react";

import { KEY_ADOPTS_SERVERS, type KeyServers } from "@/lib/api-keys-view";

type ScopeServer = Pick<GameServerDto, "id" | "name">;

function ServerOption({
	server,
	selected,
	onChange,
}: {
	server: ScopeServer;
	selected: string[];
	onChange: (next: string[]) => void;
}) {
	const id = useId();
	const checked = selected.includes(server.id);
	const onCheckedChange = useCallback(
		(next: boolean) =>
			onChange(
				next
					? [...selected, server.id]
					: selected.filter((item) => item !== server.id)
			),
		[onChange, selected, server.id]
	);
	return (
		<div className="flex items-center gap-2">
			<Checkbox checked={checked} id={id} onCheckedChange={onCheckedChange} />
			<Label className="font-normal" htmlFor={id}>
				{server.name}
			</Label>
		</div>
	);
}

/** Operators: a key that creates complimentary servers and reaches only those. */
function CreatedServersOption({
	checked,
	max,
	onCheckedChange,
	onMaxChange,
}: {
	checked: boolean;
	max: string;
	onCheckedChange: (checked: boolean) => void;
	onMaxChange: (max: string) => void;
}) {
	const id = useId();
	const maxId = useId();
	const onMax = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			onMaxChange(event.target.value),
		[onMaxChange]
	);
	return (
		<div className="grid gap-2">
			<div className="flex items-start gap-2">
				<Checkbox checked={checked} id={id} onCheckedChange={onCheckedChange} />
				<Label className="grid gap-0.5" htmlFor={id}>
					<span className="font-normal">Only servers this key creates</span>
					<span className="font-normal text-muted-foreground text-xs">
						The key can create complimentary servers. It can't see your other
						servers.
					</span>
				</Label>
			</div>
			{checked ? (
				<div className="flex items-center gap-2 pl-6">
					<Label className="font-normal" htmlFor={maxId}>
						Most servers at once
					</Label>
					<Input
						className="w-20"
						id={maxId}
						inputMode="numeric"
						max={API_KEY_MAX_SERVER_IDS}
						min={1}
						onChange={onMax}
						type="number"
						value={max}
					/>
				</div>
			) : null}
		</div>
	);
}

/** Operators: a key that adopts servers and detaches those, nothing else. */
function AdoptedServersOption({
	checked,
	onCheckedChange,
}: {
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
}) {
	const id = useId();
	return (
		<div className="flex items-start gap-2">
			<Checkbox checked={checked} id={id} onCheckedChange={onCheckedChange} />
			<Label className="grid gap-0.5" htmlFor={id}>
				<span className="font-normal">Only adopt and detach servers</span>
				<span className="font-normal text-muted-foreground text-xs">
					The key can adopt machines you already run, and detach only the ones
					it adopted. It can't see or change any server.
				</span>
			</Label>
		</div>
	);
}

/** Which servers a new API key reaches. */
export function KeyServerScope({
	canCreateServers,
	createMax,
	servers,
	value,
	onChange,
	onCreateMaxChange,
}: {
	/** The user is an operator: offer a key that creates or adopts servers. */
	canCreateServers: boolean;
	createMax: string;
	servers: ScopeServer[];
	value: KeyServers;
	onChange: (next: KeyServers) => void;
	onCreateMaxChange: (max: string) => void;
}) {
	const allId = useId();
	const onAll = useCallback(
		(checked: boolean) => onChange(checked ? "*" : []),
		[onChange]
	);
	const onCreated = useCallback(
		(checked: boolean) => onChange(checked ? API_KEY_CREATED_SERVERS : "*"),
		[onChange]
	);
	const onAdopted = useCallback(
		(checked: boolean) => onChange(checked ? KEY_ADOPTS_SERVERS : "*"),
		[onChange]
	);
	return (
		<fieldset className="grid gap-2">
			<legend className="mb-1 font-medium text-sm">Servers</legend>
			<div className="flex items-center gap-2">
				<Checkbox checked={value === "*"} id={allId} onCheckedChange={onAll} />
				<Label className="font-normal" htmlFor={allId}>
					All servers, including ones added later
				</Label>
			</div>
			{canCreateServers ? (
				<CreatedServersOption
					checked={value === API_KEY_CREATED_SERVERS}
					max={createMax}
					onCheckedChange={onCreated}
					onMaxChange={onCreateMaxChange}
				/>
			) : null}
			{canCreateServers ? (
				<AdoptedServersOption
					checked={value === KEY_ADOPTS_SERVERS}
					onCheckedChange={onAdopted}
				/>
			) : null}
			{Array.isArray(value) ? (
				<div className="grid max-h-40 gap-1.5 overflow-y-auto rounded-md bg-muted p-2">
					{servers.length === 0 ? (
						<p className="text-muted-foreground text-xs">No servers yet.</p>
					) : null}
					{servers.map((server) => (
						<ServerOption
							key={server.id}
							onChange={onChange}
							selected={value}
							server={server}
						/>
					))}
				</div>
			) : null}
		</fieldset>
	);
}
