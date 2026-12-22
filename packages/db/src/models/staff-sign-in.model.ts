import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * How admins sign in (#119): when the rule started, what each session has
 * proved, and the codes. The authenticator secret and the passkeys stay in
 * Better Auth's own collections.
 */

/** One Better Auth session that proved an authenticator, passkey or code. */
export interface StaffProofFields {
	/** The Better Auth session id. */
	_id: string;
	/** An always-ask action confirmed once, until `actionUntil`. */
	action: string | null;
	actionUntil: Date | null;
	/** The last "confirm it's you"; null when only the sign-in proved it. */
	confirmedAt: Date | null;
	expiresAt: Date;
	userId: string;
}

const staffProofSchema = new Schema<StaffProofFields>(
	{
		_id: { required: true, type: String },
		action: { default: null, type: String },
		actionUntil: { default: null, type: Date },
		confirmedAt: { default: null, type: Date },
		expiresAt: { required: true, type: Date },
		userId: { required: true, type: String },
	},
	{ collection: "staff_proofs", versionKey: false }
);
staffProofSchema.index(
	{ expiresAt: 1 },
	{ expireAfterSeconds: 0, name: "expiresAt_ttl" }
);
staffProofSchema.index({ userId: 1 }, { name: "userId_1" });

export const StaffProof: Model<StaffProofFields> =
	(mongoose.models.StaffProof as Model<StaffProofFields> | undefined) ??
	mongoose.model<StaffProofFields>("StaffProof", staffProofSchema);

/** An admin's recovery codes (hashes only) and wrong tries. */
export interface StaffCodesFields {
	/** The user id. */
	_id: string;
	/** Tries in the window that ends at `windowEndsAt`. */
	attempts: number;
	codeHashes: string[];
	windowEndsAt: Date | null;
}

const staffCodesSchema = new Schema<StaffCodesFields>(
	{
		_id: { required: true, type: String },
		attempts: { default: 0, type: Number },
		codeHashes: { default: [], type: [String] },
		windowEndsAt: { default: null, type: Date },
	},
	{ collection: "staff_codes", versionKey: false }
);

export const StaffCodes: Model<StaffCodesFields> =
	(mongoose.models.StaffCodes as Model<StaffCodesFields> | undefined) ??
	mongoose.model<StaffCodesFields>("StaffCodes", staffCodesSchema);

/** An authenticator code an admin used: it must not work a second time. */
export interface StaffUsedCodeFields {
	/** `<user id>:<code>`. */
	_id: string;
	expiresAt: Date;
}

const staffUsedCodeSchema = new Schema<StaffUsedCodeFields>(
	{
		_id: { required: true, type: String },
		expiresAt: { required: true, type: Date },
	},
	{ collection: "staff_used_codes", versionKey: false }
);
staffUsedCodeSchema.index(
	{ expiresAt: 1 },
	{ expireAfterSeconds: 0, name: "expiresAt_ttl" }
);

export const StaffUsedCode: Model<StaffUsedCodeFields> =
	(mongoose.models.StaffUsedCode as Model<StaffUsedCodeFields> | undefined) ??
	mongoose.model<StaffUsedCodeFields>("StaffUsedCode", staffUsedCodeSchema);

/** The one row that says when the rule started and who got the notice. */
export interface StaffPolicyFields {
	_id: string;
	/** Admins from before the rule; everyone later sets up a method first. */
	noticeEmails: string[];
	noticeSentAt: Date | null;
	startedAt: Date;
}

const staffPolicySchema = new Schema<StaffPolicyFields>(
	{
		_id: { required: true, type: String },
		noticeEmails: { default: [], type: [String] },
		noticeSentAt: { default: null, type: Date },
		startedAt: { required: true, type: Date },
	},
	{ collection: "staff_policy", versionKey: false }
);

export const StaffPolicy: Model<StaffPolicyFields> =
	(mongoose.models.StaffPolicy as Model<StaffPolicyFields> | undefined) ??
	mongoose.model<StaffPolicyFields>("StaffPolicy", staffPolicySchema);
