"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@alchemy/ui/components/dialog";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Loader2, Send } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { errorMessage } from "@/lib/errors";
import {
	broadcastCommand,
	MESSAGE_MAX_CHARS,
	messageCommand,
} from "@/lib/panel/players-pro";
import { useServerSocket } from "@/lib/panel/use-server-socket";

import { usePanel } from "../panel-context";

/** Who a message goes to: one player, or everyone when `name` is null. */
export interface MessageTarget {
	name: string | null;
}

/** Write a chat message to one player or to everyone, sent from the console. */
export function PlayerMessageDialog({
	target,
	onClose,
}: {
	target: MessageTarget | null;
	onClose: () => void;
}) {
	const { server } = usePanel();
	const { sendCommand } = useServerSocket();
	const id = useId();
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const name = target?.name ?? null;
	const command =
		name === null
			? broadcastCommand(text)
			: messageCommand(server.gameId, name, text);

	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!(open || sending)) {
				setText("");
				onClose();
			}
		},
		[onClose, sending]
	);
	const onChange = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) => setText(event.target.value),
		[]
	);
	const onSubmit = useCallback(
		async (event: React.FormEvent) => {
			event.preventDefault();
			if (!command) {
				return;
			}
			setSending(true);
			try {
				await sendCommand(command);
				toast.success(
					name === null
						? "Message sent to everyone"
						: `Message sent to ${name}`,
					{ description: command }
				);
				setText("");
				onClose();
			} catch (error) {
				toast.error(`Couldn't send the message: ${errorMessage(error)}`);
			} finally {
				setSending(false);
			}
		},
		[command, name, onClose, sendCommand]
	);

	return (
		<Dialog onOpenChange={onOpenChange} open={target !== null}>
			<DialogContent>
				<form className="grid gap-4" onSubmit={onSubmit}>
					<DialogHeader>
						<DialogTitle>
							{name === null ? "Message everyone" : `Message ${name}`}
						</DialogTitle>
						<DialogDescription>
							{name === null
								? "Shown in the game chat to every player online."
								: "Shown in the game chat to this player only."}
						</DialogDescription>
					</DialogHeader>
					<div className="grid gap-1.5">
						<Label htmlFor={id}>Message</Label>
						<Input
							autoComplete="off"
							id={id}
							maxLength={MESSAGE_MAX_CHARS}
							onChange={onChange}
							placeholder={
								name === null ? "Restarting in 5 minutes" : "Say something"
							}
							value={text}
						/>
					</div>
					<DialogFooter>
						<Button
							disabled={sending}
							onClick={onClose}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
						<Button disabled={!command || sending} type="submit">
							{sending ? <Loader2 className="animate-spin" /> : <Send />}
							Send
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
