import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { DiscordWake } from "@alchemy/db/models/discord-wake.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { WakeLink } from "@alchemy/db/models/wake-link.model";

import {
	DISCORD_MAX_AGE_SECONDS,
	discordPublicKey,
	isFromDiscord,
	managesDiscordServer,
} from "../src/lib/discord-interactions";
import { tokenOfLink } from "../src/services/discord-wake";
import { removeCollaboration } from "../src/services/server-delete";
import { createWakeLink, removeWakeLink } from "../src/services/wake-links";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, DiscordWake, GameServer, ProvisionJob, WakeLink],
});

const URL_PATH = "/api/public/discord/interactions";
const RAW_KEY_BYTES = 32;
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PUBLIC_HEX = publicKey
	.export({ format: "der", type: "spki" })
	.subarray(-RAW_KEY_BYTES)
	.toString("hex");
const MANAGER = "32";
const MEMBER = "2048";
const TOKEN = "AAAAAAAAAAAAAAAAAAAAAA";

const nowSeconds = () => Math.floor(Date.now() / 1000);
const signed = (body: string, at = nowSeconds()) => ({
	"x-signature-ed25519": sign(
		null,
		Buffer.from(`${at}${body}`),
		privateKey
	).toString("hex"),
	"x-signature-timestamp": String(at),
});

const app = () => createTestApp({ config: { discordPublicKey: PUBLIC_HEX } });
type TestApp = ReturnType<typeof createTestApp>;

function send(
	t: TestApp,
	payload: unknown,
	headers?: Record<string, string>
): Response | Promise<Response> {
	const body = JSON.stringify(payload);
	return t.app.request(URL_PATH, {
		body,
		headers: {
			"content-type": "application/json",
			...signed(body),
			...headers,
		},
		method: "POST",
	});
}

/** The text of the answer to a command, and whether only the caller sees it. */
async function command(
	t: TestApp,
	name: string,
	options: Record<string, string> = {},
	permissions = MANAGER,
	guild = "g1"
): Promise<{ hidden: boolean; text: string }> {
	const response = await send(t, {
		data: {
			name,
			options: Object.entries(options).map(([key, value]) => ({
				name: key,
				type: 3,
				value,
			})),
		},
		guild_id: guild,
		member: { permissions, user: { id: "u1", username: "alice" } },
		type: 2,
	});
	expect(response.status).toBe(200);
	const answer = (await response.json()) as {
		data: { allowed_mentions: unknown; content: string; flags?: number };
		type: number;
	};
	expect(answer.type).toBe(4);
	expect(answer.data.allowed_mentions).toEqual({ parse: [] });
	return { hidden: answer.data.flags === 64, text: answer.data.content };
}

async function setup(name = "Friday TF2") {
	const t = app();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, {
		autoWake: { enabled: false },
		gameId: "tf2",
		ipv4: "5.6.7.8",
		name,
		status: "hibernated",
	});
	const { url } = await createWakeLink(t.deps, server);
	return { link: url ?? "", owner, server, t };
}

const wakeJobs = () => ProvisionJob.countDocuments({ action: "wake" }).exec();

describe("Discord requests (#49)", () => {
	const key = discordPublicKey(PUBLIC_HEX);

	test("only a fresh request signed with the key counts", () => {
		if (!key) {
			throw new Error("no key");
		}
		const check = (body: string, headers: ReturnType<typeof signed>) =>
			isFromDiscord(key, {
				body,
				signature: headers["x-signature-ed25519"],
				timestamp: headers["x-signature-timestamp"],
			});
		expect(check("{}", signed("{}"))).toBe(true);
		expect(check("{ }", signed("{}"))).toBe(false);
		const old = nowSeconds() - DISCORD_MAX_AGE_SECONDS - 5;
		expect(check("{}", signed("{}", old))).toBe(false);
		expect(
			isFromDiscord(key, { body: "{}", signature: "zz", timestamp: "1" })
		).toBe(false);
	});

	test("reads keys, permissions and links", () => {
		expect(discordPublicKey(null)).toBeNull();
		expect(discordPublicKey("not a key")).toBeNull();
		expect(managesDiscordServer("8")).toBe(true);
		expect(managesDiscordServer(MANAGER)).toBe(true);
		expect(managesDiscordServer(MEMBER)).toBe(false);
		expect(tokenOfLink(` https://app.test/w/${TOKEN} `)).toBe(TOKEN);
		expect(tokenOfLink(`https://app.test/w/${TOKEN}/?a=b`)).toBe(TOKEN);
		expect(tokenOfLink(TOKEN)).toBe(TOKEN);
		expect(tokenOfLink("https://app.test/servers/1")).toBeNull();
	});

	test("the address does not exist without a key", async () => {
		const response = await send(createTestApp(), { type: 1 });
		expect(response.status).toBe(404);
	});

	test("answers Discord's ping and refuses a wrong signature", async () => {
		const t = app();
		const ping = await send(t, { type: 1 });
		expect(ping.status).toBe(200);
		expect(await ping.json()).toEqual({ type: 1 });
		const forged = await send(
			t,
			{ type: 1 },
			{ "x-signature-ed25519": "0".repeat(128) }
		);
		expect(forged.status).toBe(401);
	});
});

describe("Discord wake commands (#49)", () => {
	itMongo("connect with the wake link, then anybody wakes it", async () => {
		const { link, t } = await setup();
		expect((await command(t, "wake")).text).toContain("No game server");
		expect(await command(t, "wake-connect", { link })).toMatchObject({
			hidden: true,
			text: expect.stringContaining("**Friday TF2** is connected"),
		});
		const woken = await command(t, "wake", {}, MEMBER);
		expect(woken.hidden).toBe(false);
		expect(woken.text).toContain("Waking up **Friday TF2**");
		expect(woken.text).toContain("5.6.7.8");
		expect((await command(t, "wake", {}, MEMBER)).text).toContain(
			"already waking"
		);
		expect(await wakeJobs()).toBe(1);
		const log = await ActivityLog.findOne({ type: "server.public_wake" })
			.lean()
			.exec();
		expect(log?.message).toBe("Woken from Discord by alice");
		// Another Discord server has nothing to do with it.
		expect((await command(t, "wake", {}, MEMBER, "g2")).text).toContain(
			"No game server"
		);
	});

	itMongo("only who manages the Discord server connects one", async () => {
		const { link, t } = await setup();
		for (const name of ["wake-connect", "wake-disconnect"]) {
			expect((await command(t, name, { link }, MEMBER)).text).toContain(
				"Manage Server"
			);
		}
		expect((await command(t, "wake-connect", { link: "x" })).text).toContain(
			"not a working wake link"
		);
		expect(await DiscordWake.countDocuments().exec()).toBe(0);
	});

	itMongo("asks which one when several are connected", async () => {
		const { link, owner, t } = await setup();
		const second = await createGameServer(owner.id, {
			gameId: "tf2",
			name: "Sunday MvM",
			status: "hibernated",
		});
		const { url } = await createWakeLink(t.deps, second);
		await command(t, "wake-connect", { link });
		await command(t, "wake-connect", { link: url ?? "" });
		const which = await command(t, "wake");
		expect(which).toMatchObject({ hidden: true });
		expect(which.text).toContain("Friday TF2");
		expect(which.text).toContain("Sunday MvM");
		expect(await wakeJobs()).toBe(0);
		expect((await command(t, "wake", { server: "sunday" })).text).toContain(
			"Waking up **Sunday MvM**"
		);
		expect(
			(await command(t, "wake-disconnect", { server: "Sunday MvM" })).text
		).toContain("disconnected");
		expect((await command(t, "wake")).text).toContain("Friday TF2");
	});

	itMongo("ends with the wake link and with the server", async () => {
		const { link, server, t } = await setup();
		await command(t, "wake-connect", { link });
		await removeWakeLink(server);
		expect((await command(t, "wake")).text).toContain("No game server");
		expect(await DiscordWake.countDocuments().exec()).toBe(0);

		const { url } = await createWakeLink(t.deps, server);
		await command(t, "wake-connect", { link: url ?? "" });
		await removeCollaboration(t.deps, server._id.toString());
		expect(await DiscordWake.countDocuments().exec()).toBe(0);
		expect(await wakeJobs()).toBe(0);
	});
});
