"use client";

import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { useCallback, useId, useState } from "react";

import { usePanel } from "../panel-context";
import { AdvancedRow } from "./advanced-row";
import { useSettingsDraft } from "./settings-drafts";
import { useServerUpdate } from "./use-server-update";

export function GeneralCard() {
	const { server } = usePanel();
	const id = useId();
	const [name, setName] = useState(server.name);
	const mutation = useServerUpdate("Server renamed");
	const trimmed = name.trim();
	const invalid = trimmed.length < 2 || trimmed.length > 48;
	const dirty = trimmed !== server.name;
	useSettingsDraft({
		dirty,
		discard: () => {
			const previous = name;
			setName(server.name);
			return () => setName(previous);
		},
		id: "general",
		invalid,
		label: "General",
		pending: mutation.isPending,
		save: async () => {
			await mutation.mutateAsync({ name: trimmed });
		},
	});
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value),
		[]
	);
	// Enter in the field saves this card; the bar saves everything.
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			if (dirty && !invalid && !mutation.isPending) {
				mutation.mutate({ name: trimmed });
			}
		},
		[dirty, invalid, mutation, trimmed]
	);
	return (
		<Card>
			<form onSubmit={onSubmit}>
				<CardHeader>
					<CardTitle>General</CardTitle>
					<CardDescription>
						The name only you and your members see.
					</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-4 pt-4">
					<div className="grid max-w-md gap-1.5">
						<Label htmlFor={id}>Display name</Label>
						<Input
							aria-invalid={invalid}
							id={id}
							maxLength={48}
							onChange={onChange}
							value={name}
						/>
						{invalid ? (
							<p className="text-destructive text-xs">
								Use 2 to 48 characters.
							</p>
						) : null}
					</div>
					<AdvancedRow />
				</CardContent>
			</form>
		</Card>
	);
}
