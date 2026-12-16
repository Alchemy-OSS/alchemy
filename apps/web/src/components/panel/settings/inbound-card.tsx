"use client";

import {
	type InboundState,
	inboundState,
	networkUpdateFailed,
} from "@alchemy/shared/admin-servers";
import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { Button } from "@alchemy/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { TriangleAlert } from "lucide-react";
import { useCallback, useId } from "react";

import { usePanel } from "../panel-context";
import { useServerUpdate } from "./use-server-update";

const STATE_TEXT: Record<InboundState, string> = {
	closed: "Every port is closed, SFTP and extra ports too.",
	closing: "Closing the ports. Players can still join until this is done.",
	open: "Turning this off closes every port, SFTP and extra ports too. Players already connected may stay until they leave.",
	opening: "Opening the ports. Players can join when this is done.",
};

/** Open or close every player port of a complimentary server. */
export function InboundCard() {
	const { can, server } = usePanel();
	const id = useId();
	const state = inboundState(server);
	const wanted = server.complimentary?.inbound ?? "open";
	const waiting = state === "closing" || state === "opening";
	// The server refuses it too: opening to the internet is the owner's call.
	const ownerOnly = wanted === "closed" && !can("delete");
	const update = useServerUpdate(
		"Saved. The firewall updates in about a minute."
	);
	const { mutate } = update;
	const onChange = useCallback(
		(open: boolean) => mutate({ inbound: open ? "open" : "closed" }),
		[mutate]
	);
	const onRetry = useCallback(
		() => mutate({ inbound: wanted }),
		[mutate, wanted]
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
			<CardContent className="grid gap-4 py-4">
				<div className="flex items-start gap-3">
					<Switch
						checked={wanted === "open"}
						disabled={update.isPending || ownerOnly}
						id={id}
						onCheckedChange={onChange}
					/>
					<Label className="grid gap-0.5" htmlFor={id}>
						<span>Players can join</span>
						<span
							aria-live="polite"
							className="font-normal text-muted-foreground text-xs"
						>
							{STATE_TEXT[state]}
							{ownerOnly ? " Only the owner can open it." : null}
						</span>
					</Label>
				</div>
				{waiting && networkUpdateFailed(server) ? (
					<Alert variant="destructive">
						<TriangleAlert />
						<AlertTitle>
							{state === "closing"
								? "The ports are not closed yet"
								: "The ports are not open yet"}
						</AlertTitle>
						<AlertDescription className="grid gap-3">
							<p className="break-words">{server.statusMessage}</p>
							<Button
								className="justify-self-start"
								disabled={update.isPending}
								onClick={onRetry}
								size="sm"
								variant="outline"
							>
								Try again
							</Button>
						</AlertDescription>
					</Alert>
				) : null}
			</CardContent>
		</Card>
	);
}
