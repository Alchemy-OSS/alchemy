import { connectAddress } from "@alchemy/db/dto";
import {
	PUBLIC_WAKE_REQUESTS_PER_HOUR,
	type PublicWakeResponse,
} from "@alchemy/shared/public-status";
import { Hono } from "hono";

import {
	commandOption,
	type DiscordInteraction,
	DiscordInteractionSchema,
	discordPublicKey,
	discordReply,
	INTERACTION_COMMAND,
	INTERACTION_PING,
	isFromDiscord,
	managesDiscordServer,
} from "../lib/discord-interactions";
import { ApiHttpError, badRequest, unauthorized } from "../lib/errors";
import { TokenBucketLimiter } from "../lib/rate-limit";
import {
	type ConnectedServer,
	connectedServers,
	connectServer,
	DISCORD_WAKE_MAX,
	disconnectServer,
	pickServer,
} from "../services/discord-wake";
import { wakeWithLink } from "../services/wake-links";
import type { AppDeps, AppEnv } from "../types";

const HOUR_SECONDS = 3600;
type Member = NonNullable<DiscordInteraction["member"]>;

const NONE_CONNECTED =
	"No game server is connected here yet. Somebody who manages this Discord server can connect one with /wake-connect and its wake link.";
const listNames = (connected: readonly ConnectedServer[]): string =>
	connected.map((c) => `- ${c.server.name}`).join("\n");

/**
 * Discord commands (#49): `/wake`, `/wake-connect` and `/wake-disconnect`.
 * Not in the API reference, because only Discord can call it: without a
 * valid signature every request is a 401. Mounted when `DISCORD_PUBLIC_KEY`
 * is set.
 */
export function createDiscordRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const key = discordPublicKey(deps.config.discordPublicKey);
	if (!key) {
		return app;
	}
	const wakes = new TokenBucketLimiter({
		capacity: PUBLIC_WAKE_REQUESTS_PER_HOUR,
		refillPerSecond: PUBLIC_WAKE_REQUESTS_PER_HOUR / HOUR_SECONDS,
	});

	const wakeText = (
		{ server }: ConnectedServer,
		status: PublicWakeResponse["status"],
		message: string
	): string => {
		const address = connectAddress(server, { dnsZone: deps.config.dnsZone });
		const join = address ? ` Join at \`${address}\`.` : "";
		switch (status) {
			case "queued":
				return `Waking up **${server.name}**: this takes about a minute.${join}`;
			case "already_waking":
				return `**${server.name}** is already waking up.${join}`;
			case "running":
				return `**${server.name}** is not asleep.${join}`;
			default:
				return `**${server.name}**: ${message}.`;
		}
	};

	const wake = async (guildId: string, name: string | null, member: Member) => {
		const connected = await connectedServers(guildId);
		if (connected.length === 0) {
			return discordReply(NONE_CONNECTED);
		}
		const picked = pickServer(connected, name);
		if (!picked) {
			return discordReply(
				`Which one? Use /wake with the name of the server:\n${listNames(connected)}`
			);
		}
		const wait = wakes.take(member.user.id);
		if (wait > 0) {
			return discordReply(
				`You used /wake too often. Try again in ${Math.ceil(wait / 60)} min.`
			);
		}
		try {
			const { message, status } = await wakeWithLink(deps, picked.server, {
				message: `Woken from Discord by ${member.user.username}`,
				metadata: { discordUserId: member.user.id },
			});
			return discordReply(
				wakeText(picked, status, message),
				status === "rejected" || status === "rate_limited"
					? "caller"
					: "channel"
			);
		} catch (error) {
			// Starts are paused: Discord shows only what a 200 answer says.
			if (error instanceof ApiHttpError) {
				return discordReply(`**${picked.server.name}**: ${error.message}`);
			}
			throw error;
		}
	};

	const connect = async (guildId: string, link: string | null) => {
		const result = await connectServer(guildId, link ?? "");
		if (result === "bad_link") {
			return discordReply(
				"That is not a working wake link. Copy it from the panel: Settings, Auto-sleep, Wake link."
			);
		}
		if (result === "full") {
			return discordReply(
				`This Discord server has ${DISCORD_WAKE_MAX} game servers already. Remove one with /wake-disconnect first.`
			);
		}
		return discordReply(
			`**${result.name}** is connected. Everybody who can use commands here can wake it with /wake.`
		);
	};

	const disconnect = async (guildId: string, name: string | null) => {
		const connected = await connectedServers(guildId);
		if (connected.length === 0) {
			return discordReply(NONE_CONNECTED);
		}
		const picked = pickServer(connected, name);
		if (!picked) {
			return discordReply(
				`Which one? Use /wake-disconnect with the name of the server:\n${listNames(connected)}`
			);
		}
		await disconnectServer(guildId, picked.server);
		return discordReply(`**${picked.server.name}** is disconnected.`);
	};

	const answer = (interaction: DiscordInteraction) => {
		const { data, guild_id: guildId, member } = interaction;
		if (!(guildId && member)) {
			return discordReply("Use this command in a Discord server.");
		}
		const server = commandOption(interaction, "server");
		if (data?.name === "wake") {
			return wake(guildId, server, member);
		}
		if (data?.name !== "wake-connect" && data?.name !== "wake-disconnect") {
			return discordReply("This command does not exist any more.");
		}
		// Discord hides both from others by default, but its admins can change that.
		if (!managesDiscordServer(member.permissions)) {
			return discordReply(
				"You need the Manage Server permission in this Discord server."
			);
		}
		return data.name === "wake-connect"
			? connect(guildId, commandOption(interaction, "link"))
			: disconnect(guildId, server);
	};

	app.post("/api/public/discord/interactions", async (c) => {
		const body = await c.req.text();
		if (
			!isFromDiscord(key, {
				body,
				signature: c.req.header("x-signature-ed25519"),
				timestamp: c.req.header("x-signature-timestamp"),
			})
		) {
			throw unauthorized("Invalid request signature");
		}
		const parsed = DiscordInteractionSchema.safeParse(JSON.parse(body));
		if (!parsed.success) {
			throw badRequest("Unknown interaction");
		}
		if (parsed.data.type === INTERACTION_PING) {
			return c.json({ type: INTERACTION_PING });
		}
		if (parsed.data.type !== INTERACTION_COMMAND) {
			throw badRequest("Unknown interaction");
		}
		return c.json(await answer(parsed.data));
	});

	return app;
}
