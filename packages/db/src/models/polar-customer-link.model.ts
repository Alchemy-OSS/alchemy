import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * An Alchemy account that pays through a Polar customer it does not own
 * (#53). Alchemy shares its Polar organization with other A Major products,
 * and Polar keeps one customer per email there, holding one account id. When
 * an account's verified email already belongs to another product's customer,
 * Alchemy uses that customer by its Polar id instead of its own account id.
 * One row per account, one account per customer.
 */
export interface PolarCustomerLinkFields {
	accountId: string;
	createdAt: Date;
	/** Polar customer id (not the external id, which another product owns). */
	customerId: string;
}

const polarCustomerLinkSchema = new Schema<PolarCustomerLinkFields>(
	{
		accountId: { required: true, type: String },
		createdAt: { default: () => new Date(), required: true, type: Date },
		customerId: { required: true, type: String },
	},
	{ collection: "polar_customer_links", versionKey: false }
);

polarCustomerLinkSchema.index(
	{ accountId: 1 },
	{ name: "account_unique", unique: true }
);
polarCustomerLinkSchema.index(
	{ customerId: 1 },
	{ name: "customer_unique", unique: true }
);

export const PolarCustomerLink: Model<PolarCustomerLinkFields> =
	(mongoose.models.PolarCustomerLink as
		| Model<PolarCustomerLinkFields>
		| undefined) ??
	mongoose.model<PolarCustomerLinkFields>(
		"PolarCustomerLink",
		polarCustomerLinkSchema
	);
