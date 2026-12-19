import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Issue #99: a pause of Value capacity of one Azure size in one region,
 * after Azure refused Spot capacity of it (no capacity, no quota, a
 * policy) or took a Spot VM of it back (an eviction). One document per
 * `region:size` (`_id`), replaced by the latest event; Mongo removes it
 * once `until` has passed (a TTL index).
 */
export interface ValueCapacityEventFields {
	_id: string;
	at: Date;
	kind: "capacity" | "eviction" | "policy" | "quota";
	region: string;
	size: string;
	until: Date;
}

const valueCapacityEventSchema = new Schema<ValueCapacityEventFields>(
	{
		_id: { required: true, type: String },
		at: { required: true, type: Date },
		kind: {
			enum: ["capacity", "eviction", "policy", "quota"],
			required: true,
			type: String,
		},
		region: { required: true, type: String },
		size: { required: true, type: String },
		until: { required: true, type: Date },
	},
	{ collection: "value_capacity_events", versionKey: false }
);
valueCapacityEventSchema.index({ until: 1 }, { expireAfterSeconds: 0 });

export const ValueCapacityEvent: Model<ValueCapacityEventFields> =
	(mongoose.models.ValueCapacityEvent as
		| Model<ValueCapacityEventFields>
		| undefined) ??
	mongoose.model<ValueCapacityEventFields>(
		"ValueCapacityEvent",
		valueCapacityEventSchema
	);
