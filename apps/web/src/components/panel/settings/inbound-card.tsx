"use client";

import { closedToPlayers } from "@alchemy/shared/admin-servers";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { useCallback, useId } from "react";

import { usePanel } from "../panel-context";
import { useServerUpdate } from "./use-server-update";

/** Open or close every player port of a complimentary server. */
export function InboundCard() {
	const { server } = usePanel();
	const id = useId();
	const closed = closedToPlayers(server);
	const update = useServerUpdate(
		"Saved. The firewall updates in about a minute."
	);
	const { mutate } = update;
	const onChange = useCallback(
		(open: boolean) => mutate({ inbound: open ? "open" : "closed" }),
		[mutate]
	);
	if (!server.complimentary) {
		return null;
	}
	return (
		<Card>
			<CardHeader>
				<CardTitle>Player access</CardTitle>
				<CardDescription>
					Close the server to run it privately. The console, files and mods keep
					working.
				</CardDescription>
			</CardHeader>
			<CardContent className="py-4">
				<div className="flex items-start gap-3">
					<Switch
						checked={!closed}
						disabled={update.isPending}
						id={id}
						onCheckedChange={onChange}
					/>
					<Label className="grid gap-0.5" htmlFor={id}>
						<span>Players can join</span>
						<span className="font-normal text-muted-foreground text-xs">
							{closed
								? "Every port is closed, SFTP and extra ports too."
								: "Turning this off closes every port, SFTP and extra ports too. Players already connected may stay until they leave."}
						</span>
					</Label>
				</div>
			</CardContent>
		</Card>
	);
}
