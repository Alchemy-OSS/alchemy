"use client";

import { gameCountsPlayers } from "@alchemy/shared/games";
import { serverLimits } from "@alchemy/shared/plans";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@alchemy/ui/components/card";
import { Input } from "@alchemy/ui/components/input";
import { Label } from "@alchemy/ui/components/label";
import { Switch } from "@alchemy/ui/components/switch";
import { useCallback, useId, useMemo, useState } from "react";

import { READY_IN } from "@/lib/copy";
import { formatRate } from "@/lib/format";
import { autoWakeBlockedReason } from "@/lib/static-ip";
import { useWakerAvailable } from "@/lib/use-billing";

import { usePanel } from "../panel-context";
import { useSettingsDraft } from "./settings-drafts";
import { useServerUpdate } from "./use-server-update";

const MIN_IDLE = 5;
const MAX_IDLE = 1440;

export function AutoHibernateCard() {
	const { server, plan, can, game } = usePanel();
	const switchId = useId();
	const wakeId = useId();
	const minutesId = useId();
	const wakerAvailable = useWakerAvailable(server.location);
	const savedWake = server.autoWake?.enabled ?? false;
	const [enabled, setEnabled] = useState(server.autoHibernate.enabled);
	const [autoWake, setAutoWake] = useState(savedWake);
	const [minutes, setMinutes] = useState(
		String(server.autoHibernate.idleMinutes)
	);
	const mutation = useServerUpdate("Auto-sleep settings saved");
	const forcedIdle = serverLimits(
		plan,
		Boolean(server.trial)
	).forcedIdleMinutes;
	const parsed = Number(minutes);
	const valid =
		Number.isInteger(parsed) && parsed >= MIN_IDLE && parsed <= MAX_IDLE;
	const hibernateDirty =
		enabled !== server.autoHibernate.enabled ||
		parsed !== server.autoHibernate.idleMinutes;
	// v5 B2: auto-wake needs the Static IP add-on; trials never wake on connect.
	const wakeBlocked = autoWakeBlockedReason(server);
	// Games without wake-on-connect (generic family) get no wake toggle.
	const showWake = wakerAvailable && !server.trial && game.wakeOnConnect;
	const countsPlayers = gameCountsPlayers(game);
	const wakeDirty = showWake && wakeBlocked === null && autoWake !== savedWake;
	const dirty = hibernateDirty || wakeDirty;
	const input = useMemo(
		() => ({
			...(hibernateDirty
				? { autoHibernate: { enabled, idleMinutes: parsed } }
				: {}),
			...(wakeDirty ? { autoWake: { enabled: autoWake } } : {}),
		}),
		[autoWake, enabled, hibernateDirty, parsed, wakeDirty]
	);
	useSettingsDraft({
		dirty,
		discard: () => {
			const previous = { autoWake, enabled, minutes };
			setEnabled(server.autoHibernate.enabled);
			setAutoWake(savedWake);
			setMinutes(String(server.autoHibernate.idleMinutes));
			return () => {
				setEnabled(previous.enabled);
				setAutoWake(previous.autoWake);
				setMinutes(previous.minutes);
			};
		},
		id: "sleep",
		invalid: !valid,
		label: "Auto-sleep",
		pending: mutation.isPending,
		save: async () => {
			await mutation.mutateAsync(input);
		},
	});
	const onMinutes = useCallback(
		(event: React.ChangeEvent<HTMLInputElement>) =>
			setMinutes(event.target.value),
		[]
	);
	const onSwitch = useCallback((checked: boolean) => setEnabled(checked), []);
	const onWakeSwitch = useCallback(
		(checked: boolean) => setAutoWake(checked),
		[]
	);
	const onSubmit = useCallback(
		(event: React.FormEvent) => {
			event.preventDefault();
			if (valid && dirty && !mutation.isPending) {
				mutation.mutate(input);
			}
		},
		[dirty, input, mutation, valid]
	);
	return (
		<Card>
			<form onSubmit={onSubmit}>
				<CardHeader>
					<CardTitle>Auto-sleep</CardTitle>
					<CardDescription>
						When nobody is online, the server saves the world and turns off.
						Your files are kept. On usage billing a sleeping server costs{" "}
						{formatRate(plan.priceHibernatedHourlyCents)}/h instead of{" "}
						{formatRate(plan.priceHourlyCents)}/h. Wake it from here, your
						server list or the app.
					</CardDescription>
				</CardHeader>
				<CardContent className="grid gap-4 pt-4">
					<div className="flex items-center gap-3">
						<Switch
							checked={enabled || forcedIdle !== null}
							disabled={forcedIdle !== null}
							id={switchId}
							onCheckedChange={onSwitch}
						/>
						<Label htmlFor={switchId}>Sleep when empty</Label>
					</div>
					{countsPlayers ? null : (
						<p className="text-muted-foreground text-xs">
							{game.shortName} does not report how many players are online, so
							the server does not go to sleep on its own when idle. Put it to
							sleep from here, your server list, the app or a schedule.
						</p>
					)}
					{forcedIdle === null ? null : (
						<p className="text-muted-foreground text-xs">
							On this plan the server sleeps after {forcedIdle} minutes with
							nobody online. Upgrade to choose your own.
						</p>
					)}
					<div className="grid max-w-md gap-1.5">
						<Label htmlFor={minutesId}>
							Minutes with nobody online before it sleeps
						</Label>
						<Input
							aria-invalid={!valid}
							disabled={!enabled || forcedIdle !== null}
							id={minutesId}
							inputMode="numeric"
							max={MAX_IDLE}
							min={MIN_IDLE}
							onChange={onMinutes}
							type="number"
							value={minutes}
						/>
						{valid ? null : (
							<p className="text-destructive text-xs">
								Between {MIN_IDLE} and {MAX_IDLE} minutes.
							</p>
						)}
					</div>
					{showWake ? (
						<div className="flex items-start gap-3 pt-4">
							<Switch
								aria-describedby={`${wakeId}-hint`}
								checked={autoWake && wakeBlocked === null}
								disabled={wakeBlocked !== null}
								id={wakeId}
								onCheckedChange={onWakeSwitch}
							/>
							<div className="grid gap-0.5">
								<Label htmlFor={wakeId}>Wake when a player joins</Label>
								<span
									className="text-muted-foreground text-xs"
									id={`${wakeId}-hint`}
								>
									{wakeBlocked ?? (
										<>
											While asleep, players see "Sleeping, join to wake".
											Joining wakes the server. It is ready in {READY_IN}.
										</>
									)}
								</span>
								{wakeBlocked && can("billing") ? (
									<a
										className="text-xs underline underline-offset-2 hover:text-foreground"
										href="#static-ip"
									>
										Add a static IP
									</a>
								) : null}
							</div>
						</div>
					) : null}
				</CardContent>
			</form>
		</Card>
	);
}
