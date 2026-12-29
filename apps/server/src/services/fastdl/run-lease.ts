import { randomUUID } from "node:crypto";
import {
	FastDl,
	type FastDlFields,
	type FastDlFile,
} from "@alchemy/db/models/fast-dl.model";
import type { Types, UpdateQuery } from "mongoose";

const LEASE_MS = 5 * 60_000;
const RENEW_EVERY_MS = 60_000;

/** The run must end: another one took over, or FastDL was turned off. */
export class RunEndedError extends Error {
	constructor() {
		super("The FastDL run ended early");
		this.name = "RunEndedError";
	}
}

/**
 * One run's hold on a FastDL record. Two API processes (or a restart in the
 * middle) never copy for the same server at once, and every write of a run
 * only lands while the run still holds the record.
 */
export class RunLease {
	readonly record: FastDlFields;
	private readonly id: string;
	private readonly timer: ReturnType<typeof setInterval>;

	private constructor(record: FastDlFields, id: string) {
		this.id = id;
		this.record = record;
		this.timer = setInterval(() => {
			this.write({}).catch(() => undefined);
		}, RENEW_EVERY_MS);
		this.timer.unref?.();
	}

	/** Take the record of a server; null when there is none or another run has it. */
	static async take(serverId: Types.ObjectId): Promise<RunLease | null> {
		const id = randomUUID();
		const now = new Date();
		const record = await FastDl.findOneAndUpdate(
			{
				$or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
				serverId,
			},
			{
				$set: {
					dirty: false,
					leaseId: id,
					leaseUntil: new Date(now.getTime() + LEASE_MS),
				},
			},
			{ returnDocument: "after" }
		)
			.lean<FastDlFields>()
			.exec();
		return record ? new RunLease(record, id) : null;
	}

	/** Update the record and renew the hold. */
	async write(update: UpdateQuery<FastDlFields>): Promise<void> {
		const { $set, ...rest } = update;
		const result = await FastDl.updateOne(
			{ leaseId: this.id, serverId: this.record.serverId },
			{
				...rest,
				$set: { ...$set, leaseUntil: new Date(Date.now() + LEASE_MS) },
			}
		).exec();
		if (result.matchedCount === 0) {
			throw new RunEndedError();
		}
	}

	/** Go on only while this run holds the record and FastDL is still on. */
	async assertOn(): Promise<void> {
		const result = await FastDl.updateOne(
			{ enabled: true, leaseId: this.id, serverId: this.record.serverId },
			{ $set: { leaseUntil: new Date(Date.now() + LEASE_MS) } }
		).exec();
		if (result.matchedCount === 0) {
			throw new RunEndedError();
		}
	}

	/** Put a published file on record, replacing the one with its name. */
	async saveFile(file: FastDlFile): Promise<void> {
		const { serverId } = this.record;
		const replaced = await FastDl.updateOne(
			{ "files.name": file.name, leaseId: this.id, serverId },
			{ $set: { "files.$": file } }
		).exec();
		if (replaced.matchedCount === 0) {
			await this.write({ $push: { files: file } });
		}
	}

	/** Give the record back; whether there is something new to do. */
	async release(): Promise<boolean> {
		clearInterval(this.timer);
		const record = await FastDl.findOneAndUpdate(
			{ leaseId: this.id, serverId: this.record.serverId },
			{ $set: { leaseId: null, leaseUntil: null } },
			{ projection: { dirty: 1 }, returnDocument: "after" }
		)
			.lean<Pick<FastDlFields, "dirty">>()
			.exec();
		return record?.dirty === true;
	}

	/** Delete the record: nothing of the server is public any more. */
	async remove(): Promise<void> {
		await FastDl.deleteOne({
			leaseId: this.id,
			serverGone: true,
			serverId: this.record.serverId,
		}).exec();
	}
}
