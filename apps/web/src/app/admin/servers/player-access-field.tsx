"use client";

import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { useId } from "react";

/** Whether the new complimentary server starts with its player ports open. */
export function PlayerAccessField({
	closed,
	onOpenChange,
}: {
	closed: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const id = useId();
	return (
		<section className="grid gap-3">
			<h2 className="font-medium text-sm">Player access</h2>
			<div className="flex items-start gap-3">
				<Switch checked={!closed} id={id} onCheckedChange={onOpenChange} />
				<Label className="grid gap-0.5" htmlFor={id}>
					<span>Players can join</span>
					<span className="font-normal text-muted-foreground text-xs">
						Turn off to create it with every port closed. You can open it later
						in Settings.
					</span>
				</Label>
			</div>
		</section>
	);
}
