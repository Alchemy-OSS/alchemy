import type { LocationId, NetworkZone } from "@alchemy/shared/plans";
import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

export const ZONE_WAKER_DEPLOY_STATUSES = [
	"deploying",
	"deployed",
	"failed",
] as const;
export type ZoneWakerDeployStatus = (typeof ZONE_WAKER_DEPLOY_STATUSES)[number];

/**
 * go-live: the control plane's deploy of a network zone's waker (the
 * ZoneWaker stack, apps/server `services/zone-wakers.ts`). One document
 * per zone (`_id`), claimed atomically so API instances never deploy the
 * same zone twice at once; a failure waits until `nextAttemptAt`.
 */
export interface ZoneWakerDeployFields {
	_id: NetworkZone;
	/** Deploys started for this zone (a retry adds one). */
	attempts: number;
	finishedAt: Date | null;
	/** Hetzner id of the waker VM the last successful deploy reported. */
	hetznerServerId: string | null;
	/** Error of the last failed deploy (secrets redacted). */
	lastError: string | null;
	/** Where the waker runs (`ZONE_WAKER_LOCATION` of the zone). */
	location: LocationId;
	/** A failed zone is not retried before this. */
	nextAttemptAt: Date | null;
	startedAt: Date;
	status: ZoneWakerDeployStatus;
}

const zoneWakerDeploySchema = new Schema<ZoneWakerDeployFields>(
	{
		_id: { type: String },
		attempts: { default: 0, type: Number },
		finishedAt: { default: null, type: Date },
		hetznerServerId: { default: null, type: String },
		lastError: { default: null, type: String },
		location: { required: true, type: String },
		nextAttemptAt: { default: null, type: Date },
		startedAt: { required: true, type: Date },
		status: { enum: ZONE_WAKER_DEPLOY_STATUSES, required: true, type: String },
	},
	{ collection: "zone_waker_deploys" }
);

export const ZoneWakerDeploy: Model<ZoneWakerDeployFields> =
	(mongoose.models.ZoneWakerDeploy as
		| Model<ZoneWakerDeployFields>
		| undefined) ??
	mongoose.model<ZoneWakerDeployFields>(
		"ZoneWakerDeploy",
		zoneWakerDeploySchema
	);
