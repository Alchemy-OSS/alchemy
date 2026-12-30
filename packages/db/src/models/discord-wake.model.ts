import mongoose, { type Model, type Types } from "mongoose";

const { Schema } = mongoose;

/** A game server that the members of a Discord server may wake (#49). */
export interface DiscordWakeFields {
	createdAt: Date;
	/** The Discord server ("guild"). */
	guildId: string;
	serverId: Types.ObjectId;
	/** Its wake link then: once that link is replaced or off, so is this. */
	token: string;
}

const discordWakeSchema = new Schema<DiscordWakeFields>(
	{
		createdAt: { required: true, type: Date },
		guildId: { required: true, type: String },
		serverId: { index: true, required: true, type: Schema.Types.ObjectId },
		token: { required: true, type: String },
	},
	{ collection: "discord_wake" }
);
discordWakeSchema.index({ guildId: 1, serverId: 1 }, { unique: true });

export const DiscordWake: Model<DiscordWakeFields> =
	(mongoose.models.DiscordWake as Model<DiscordWakeFields> | undefined) ??
	mongoose.model<DiscordWakeFields>("DiscordWake", discordWakeSchema);
