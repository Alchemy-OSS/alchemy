import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * AI daily dollar cap (30 Nov 2026): real provider cost of every AI answer
 * of every user, one document per UTC day (`_id` is `YYYY-MM-DD`), in micro
 * dollars, plus the holds of answers still running. Counted with billing on
 * or off.
 */
export interface AiDailySpendHoldFields {
	amount: number;
	at: Date;
	id: string;
}

export interface AiDailySpendFields {
	_id: string;
	alertedAt: Date | null;
	holds: AiDailySpendHoldFields[];
	spentMicroUsd: number;
}

const holdSchema = new Schema<AiDailySpendHoldFields>(
	{
		amount: { required: true, type: Number },
		at: { required: true, type: Date },
		id: { required: true, type: String },
	},
	{ _id: false }
);

const aiDailySpendSchema = new Schema<AiDailySpendFields>(
	{
		_id: { required: true, type: String },
		alertedAt: { default: null, type: Date },
		holds: { default: [], type: [holdSchema] },
		spentMicroUsd: { default: 0, type: Number },
	},
	{ collection: "ai_daily_spend", versionKey: false }
);

export const AiDailySpend: Model<AiDailySpendFields> =
	(mongoose.models.AiDailySpend as Model<AiDailySpendFields> | undefined) ??
	mongoose.model<AiDailySpendFields>("AiDailySpend", aiDailySpendSchema);
