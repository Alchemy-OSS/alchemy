import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Price watch: Polar products and meters the Polar sync created from the
 * price book, by key (`plan:spark`, `addon:static-ip`,
 * `meter:spark:running`, ...). Product ids in `POLAR_PRODUCTS` take
 * precedence; an entry here is used for a slug the env does not map.
 */
export interface PolarCatalogEntryFields {
	key: string;
	kind: "product" | "meter";
	polarId: string;
	updatedAt: Date;
}

const polarCatalogEntrySchema = new Schema<PolarCatalogEntryFields>(
	{
		key: { required: true, type: String },
		kind: { enum: ["product", "meter"], required: true, type: String },
		polarId: { required: true, type: String },
		updatedAt: { default: () => new Date(), type: Date },
	},
	{ collection: "polar_catalog", versionKey: false }
);

polarCatalogEntrySchema.index({ key: 1 }, { unique: true });

export const PolarCatalogEntry: Model<PolarCatalogEntryFields> =
	(mongoose.models.PolarCatalogEntry as
		| Model<PolarCatalogEntryFields>
		| undefined) ??
	mongoose.model<PolarCatalogEntryFields>(
		"PolarCatalogEntry",
		polarCatalogEntrySchema
	);
