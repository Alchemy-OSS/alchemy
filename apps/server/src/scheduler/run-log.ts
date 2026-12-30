import { Schedule, type ScheduleDoc } from "@alchemy/db/models/schedule.model";

import type { ServerBus } from "../realtime/bus";
import { publishSchedules } from "../services/schedule-access";
import { appendLog } from "./steps";

/** Publish + persist the log every N lines (and on every status change). */
const LOG_FLUSH_LINES = 10;

interface RunLogTarget {
	bus: Pick<ServerBus, "publish">;
	id: ScheduleDoc["_id"];
	instanceId: string;
}

/** The log of one run, stored and published while the run is active. */
export class RunLog {
	text: string;
	private readonly run: RunLogTarget;
	private pendingLines = 0;
	private flushing: Promise<void> = Promise.resolve();

	constructor(run: RunLogTarget, text: string) {
		this.run = run;
		this.text = text;
	}

	add(line: string): void {
		this.text = appendLog(this.text, line);
		this.pendingLines += 1;
		if (this.pendingLines >= LOG_FLUSH_LINES) {
			this.pendingLines = 0;
			const snapshot = this.text;
			this.flushing = this.flushing
				.then(() => this.store(snapshot))
				.catch(() => undefined);
		}
	}

	/** Wait for writes in progress, before the final one. */
	async settled(): Promise<void> {
		await this.flushing;
	}

	private async store(snapshot: string): Promise<void> {
		const doc = await Schedule.findOneAndUpdate(
			{ _id: this.run.id, lockedBy: this.run.instanceId },
			{ $set: { "lastRun.log": snapshot } },
			{ returnDocument: "after" }
		).exec();
		await publishSchedules(this.run.bus, doc ? [doc] : []);
	}
}
