import type {
	ScheduleRunReason,
	ScheduleRunStatus,
	ScheduleStep,
	ScheduleTrigger,
} from "@alchemy/shared/schedules";
import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

export interface ScheduleLastRun {
	finishedAt: Date | null;
	log: string;
	/** Why the control plane skipped the run (v3 H6); null for normal runs. */
	reason?: ScheduleRunReason | null;
	startedAt: Date;
	status: ScheduleRunStatus;
	trigger: "schedule" | "manual";
}

/** A run stopped by a control plane restart; the next tick goes on with it. */
export interface ScheduleParkedRun {
	/** `enabled` when the run was parked (off already for "once" runs). */
	armed: boolean;
	/** What started a triggered run; null for clock and manual runs. */
	cause: string | null;
	/** "after" links that led to this run. */
	depth: number;
	/** End of the interrupted wait, or the moment of the stop. */
	resumeAt: Date;
	/** User whose permissions the run uses. */
	runAs: string;
	skippedBackups: number;
	/** Step to go on with. */
	stepIndex: number;
	/** Steps of this run; a later edit does not change them. */
	steps: ScheduleStep[];
	/** Stopped inside the wait step at `stepIndex`. */
	waiting: boolean;
}

/** An "after" run that a control plane restart kept from starting. */
export interface ScheduleDeferredRun {
	/** What started it, for the run log. */
	cause: string;
	/** "after" links that led to it. */
	depth: number;
	/** When it starts: the end of its delay. */
	startAt: Date;
}

/** A scheduled task of a game server (F2). */
export interface ScheduleFields {
	createdAt: Date;
	/** 5-field cron expression evaluated in `timezone`. */
	cron: string;
	/** Internal: "after" runs waiting for the next instance; never in a DTO. */
	deferredRuns?: ScheduleDeferredRun[];
	enabled: boolean;
	lastRun: ScheduleLastRun | null;
	/** Scheduler instance holding the run lock. */
	lockedBy: string | null;
	/** Lease end; a lock past it belongs to a dead instance. */
	lockedUntil: Date | null;
	name: string;
	/** Next fire time; null while disabled. Advanced when a run is claimed. */
	nextRunAt: Date | null;
	onlyWhenEmpty: boolean;
	/** Internal: set while a run waits for the next instance; never in a DTO. */
	parked?: ScheduleParkedRun | null;
	serverId: Types.ObjectId;
	/** Validated with `ScheduleStepSchema` before every write. */
	steps: ScheduleStep[];
	timezone: string;
	/**
	 * What starts a run (batch 2); null or `{ kind: "cron" }` runs on
	 * `cron`. Validated with `ScheduleTriggerSchema` before every write.
	 */
	trigger?: ScheduleTrigger | null;
	/** Events dropped because they came too soon after the last run (batch 2). */
	triggerDropped?: number;
	updatedAt: Date;
	/** Creator. */
	userId: string;
}

const lastRunSchema = new Schema<ScheduleLastRun>(
	{
		finishedAt: { default: null, type: Date },
		log: { default: "", type: String },
		reason: {
			default: null,
			enum: ["creator_lost_permission", null],
			type: String,
		},
		startedAt: { required: true, type: Date },
		status: {
			enum: ["running", "succeeded", "failed", "skipped"],
			required: true,
			type: String,
		},
		trigger: { enum: ["schedule", "manual"], required: true, type: String },
	},
	{ _id: false }
);

const deferredRunSchema = new Schema<ScheduleDeferredRun>(
	{
		cause: { required: true, type: String },
		depth: { required: true, type: Number },
		startAt: { required: true, type: Date },
	},
	{ _id: false }
);

const scheduleSchema = new Schema<ScheduleFields>(
	{
		cron: { required: true, type: String },
		deferredRuns: { default: () => [], type: [deferredRunSchema] },
		enabled: { default: true, type: Boolean },
		lastRun: { default: null, type: lastRunSchema },
		lockedBy: { default: null, type: String },
		lockedUntil: { default: null, type: Date },
		name: { maxlength: 64, required: true, trim: true, type: String },
		nextRunAt: { default: null, type: Date },
		onlyWhenEmpty: { default: false, type: Boolean },
		parked: { default: null, type: Schema.Types.Mixed },
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
		},
		steps: { default: () => [], type: Schema.Types.Mixed },
		timezone: { default: "UTC", type: String },
		trigger: { default: null, type: Schema.Types.Mixed },
		triggerDropped: { default: 0, type: Number },
		userId: { required: true, type: String },
	},
	{ collection: "schedule", minimize: false, timestamps: true }
);

scheduleSchema.index({ enabled: 1, nextRunAt: 1 });
scheduleSchema.index({ serverId: 1 });

export type ScheduleDoc = HydratedDocument<ScheduleFields>;

export const Schedule: Model<ScheduleFields> =
	(mongoose.models.Schedule as Model<ScheduleFields> | undefined) ??
	mongoose.model<ScheduleFields>("Schedule", scheduleSchema);
