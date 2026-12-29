import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Issue #105: a server sold through a partner's own checkout page
 * (`POST /api/partner/servers`). It belongs to the partner's account; the
 * outside customer only pays for it at Polar and has no Alchemy account.
 */
export interface GameServerPartner {
	/** The partner's page Polar's back link returns to. */
	cancelUrl: string;
	createdAt: Date;
	/** Who pays, filled in on the Polar checkout. */
	customerEmail: string;
	/** The `partner` API key that created the server (only it cancels and resumes). */
	keyId: string;
	/** The partner's page Polar returns to after the payment. */
	successUrl: string;
}

export interface GameServerPartnerFields {
	/** The partner's own id of the server or customer; absent when none was given. */
	externalRef?: string | null;
	/** Set for a server of a partner checkout; absent for every other server. */
	partner?: GameServerPartner | null;
}

/** Schema paths of {@link GameServerPartnerFields}. */
export const gameServerPartnerPaths = {
	externalRef: { type: String },
	partner: { type: Schema.Types.Mixed },
};
