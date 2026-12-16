import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Security review (main d9902997): the account-level "unpaid" flag of
 * usage billing. One row per usage invoice that went unpaid: a usage
 * subscription that went past due (`orderId` null: its open renewal order)
 * or a usage order Polar voided after its payment attempts failed. The
 * suspension of the account's servers is tied to the servers, so deleting
 * them would clear it; this row is tied to the account and is only cleared
 * (`paidAt`) when that invoice is paid, or by an operator (`clearedBy`)
 * when it can no longer be paid. While any row of an account is
 * open, it can neither join its usage subscription nor open a checkout.
 */
export interface UnpaidInvoiceFields {
	/** The operator (user id) who closed it without a payment, if any. */
	clearedBy?: string;
	clearedReason?: string;
	createdAt: Date;
	/** The unpaid Polar order; null = the subscription's open renewal order. */
	orderId: string | null;
	/** When the invoice was paid or cleared; null while it is open. */
	paidAt: Date | null;
	reason: string;
	subscriptionId: string;
	/** The account (Better Auth user id). */
	userId: string;
}

const unpaidInvoiceSchema = new Schema<UnpaidInvoiceFields>(
	{
		clearedBy: { type: String },
		clearedReason: { type: String },
		createdAt: { default: () => new Date(), type: Date },
		orderId: { default: null, type: String },
		paidAt: { default: null, type: Date },
		reason: { required: true, type: String },
		subscriptionId: { required: true, type: String },
		userId: { required: true, type: String },
	},
	{ collection: "unpaid_invoices", versionKey: false }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
/** One row per invoice (a repeated webhook updates it). */
unpaidInvoiceSchema.index(
	{ subscriptionId: 1, orderId: 1 },
	{ name: "subscription_order_unique", unique: true }
);
/** The join and checkout gate: an account's open invoices. */
unpaidInvoiceSchema.index({ userId: 1, paidAt: 1 });

export const UnpaidInvoice: Model<UnpaidInvoiceFields> =
	(mongoose.models.UnpaidInvoice as Model<UnpaidInvoiceFields> | undefined) ??
	mongoose.model<UnpaidInvoiceFields>("UnpaidInvoice", unpaidInvoiceSchema);
