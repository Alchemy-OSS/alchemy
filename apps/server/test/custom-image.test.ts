/**
 * Custom server images of the bring-your-own game (issue #24): the switch,
 * what the agent is sent, and the routes that create, change and remove one.
 */
import { describe, expect, test } from "bun:test";
import {
	GameServer,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import {
	CLIENT_CAPABILITIES,
	CLIENT_CAPABILITIES_HEADER,
} from "@alchemy/shared/api";
import {
	type CustomImageDto,
	type CustomImageFields,
	isPinnedCustomImage,
} from "@alchemy/shared/custom-image";
import { STEAM_RUNNER_ENV } from "@alchemy/shared/game-template-runner";
import { CUSTOM_STEAM_GAME_ID } from "@alchemy/shared/games-custom";

import { parseCustomImagesEnabled } from "../src/config-custom-images";
import {
	AgentFeatureMissingError,
	buildRuntimeConfig,
} from "../src/lib/runtime-config";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

const PINNED = `ghcr.io/owner/game@sha256:${"a".repeat(64)}`;
const STORED: CustomImageFields = {
	command: "--port {{PORT_game}} --memory {{MEMORY_MB}}",
	dataPath: "/srv/game",
	env: { MODE: "coop" },
	image: PINNED,
	reference: "ghcr.io/owner/game:v1",
	resolvedAt: new Date("2026-12-30T00:00:00Z"),
	sizeBytes: 1000,
	user: "1001:1002",
};
const STEAM = {
	[STEAM_RUNNER_ENV.appId]: "232250",
	[STEAM_RUNNER_ENV.launch]: "./srcds_run -game tf",
};

const configOf = (
	customImage: CustomImageFields | null,
	features?: readonly string[],
	gameId: GameServerFields["gameId"] = CUSTOM_STEAM_GAME_ID
) =>
	buildRuntimeConfig(
		{
			customImage,
			desiredState: "running",
			gameId,
			localPort: null,
			planId: "ember",
			variables: new Map(),
		},
		{ features }
	);

describe("custom image config", () => {
	test("the switch is off unless it is 1", () => {
		expect(parseCustomImagesEnabled({})).toBe(false);
		expect(parseCustomImagesEnabled({ CUSTOM_IMAGES_ENABLED: "" })).toBe(false);
		expect(parseCustomImagesEnabled({ CUSTOM_IMAGES_ENABLED: "0" })).toBe(
			false
		);
		expect(parseCustomImagesEnabled({ CUSTOM_IMAGES_ENABLED: "1" })).toBe(true);
		expect(() =>
			parseCustomImagesEnabled({ CUSTOM_IMAGES_ENABLED: "yes please" })
		).toThrow("CUSTOM_IMAGES_ENABLED");
	});

	test("the agent gets the image, its user, folder, command and env only", () => {
		const runner = configOf(null);
		const config = configOf(STORED, ["custom-image"]);
		expect(config.image).toBe(PINNED);
		expect(config.fileOwner).toBe("1001:1002");
		expect(config.dataMountPath).toBe("/srv/game");
		expect(config.env).toEqual({ MODE: "coop" });
		expect(config.command).toEqual([
			"--port",
			"27015",
			"--memory",
			String(runner.memoryLimitMb),
		]);
		expect(config.container?.capAdd).toEqual([]);
		expect(config.container).toEqual(runner.container);
		expect(config.memoryLimitMb).toBe(runner.memoryLimitMb);
		expect(config.ports).toEqual(runner.ports);
		expect(config.extraMounts).toBeUndefined();
	});

	test("without a command the image starts as it is made", () => {
		const config = configOf({ ...STORED, command: "" }, ["custom-image"]);
		expect("command" in config).toBe(false);
	});

	test("another game never runs a stored image", () => {
		const own = configOf(null, ["custom-image"], "minecraft-java");
		const config = configOf(STORED, ["custom-image"], "minecraft-java");
		expect(config).toEqual(own);
	});

	test("an agent without the feature is never sent one", () => {
		expect(() => configOf(STORED, [])).toThrow(AgentFeatureMissingError);
		expect(() => configOf(null, [])).not.toThrow();
	});
});

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob],
});

/** A client that knows every game: older ones never see a server of this game. */
const CURRENT_CLIENT = {
	[CLIENT_CAPABILITIES_HEADER]: CLIENT_CAPABILITIES.join(","),
};

/** The app with the feature released, and a registry that has one image. */
function openApp(options: { customImages?: boolean; volumes?: string[] } = {}) {
	const asked: string[] = [];
	const t = createTestApp({
		config: { customImages: options.customImages ?? true },
		released: () => true,
	});
	t.deps.imageRegistry = {
		resolve: (address) => {
			asked.push(address);
			return Promise.resolve({
				image: PINNED,
				reference: STORED.reference,
				sizeBytes: 1000,
				volumes: options.volumes ?? [],
			});
		},
	};
	const request: typeof t.request = (user, method, path, body, headers) =>
		t.request(user, method, path, body, { ...CURRENT_CLIENT, ...headers });
	return { asked, t: { ...t, request } };
}

const imageServer = (userId: string, fields: Record<string, unknown> = {}) =>
	createGameServer(userId, {
		gameId: CUSTOM_STEAM_GAME_ID,
		planId: "ember",
		variables: STEAM,
		...fields,
	});

async function errorCode(response: Response): Promise<string> {
	return ((await response.json()) as { error: { code: string } }).error.code;
}

describe("custom image routes", () => {
	itMongo("sets, shows and removes the image of a server", async () => {
		const { asked, t } = openApp();
		const owner = await createUser("image-owner");
		const server = await imageServer(owner.id);
		const serverId = server._id.toString();
		const path = `/api/servers/${serverId}/custom-image`;
		const agent = new FakeAgent(t.deps.hub, serverId, {
			features: ["custom-image"],
			handlers: { "config.apply": () => ({ ok: true }) },
		});
		await agent.connect("stopped");

		const before = await t.request(owner, "GET", path);
		expect(await before.json()).toEqual({ enabled: true, settings: null });

		const response = await t.request(owner, "PUT", path, {
			env: { MODE: "coop" },
			image: "ghcr.io/owner/game:v1",
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as CustomImageDto;
		expect(body.settings).toMatchObject({
			dataPath: "/data",
			env: { MODE: "coop" },
			image: PINNED,
			reference: "ghcr.io/owner/game:v1",
			user: "1000:1000",
		});
		expect(asked).toEqual(["ghcr.io/owner/game:v1"]);
		const stored = await GameServer.findById(serverId).lean().exec();
		expect(isPinnedCustomImage(stored?.customImage?.image ?? "")).toBe(true);
		const applied = agent.calls.find((call) => call.method === "config.apply");
		expect(applied?.params).toMatchObject({ config: { image: PINNED } });

		const removed = await t.request(owner, "DELETE", path);
		expect(await removed.json()).toEqual({ enabled: true, settings: null });
		const after = await GameServer.findById(serverId).lean().exec();
		expect(after?.customImage).toBeNull();
	});

	itMongo("refuses what must not run an image, before it asks", async () => {
		const { asked, t } = openApp();
		const owner = await createUser("image-refused");
		const put = async (fields: Record<string, unknown>, body?: unknown) => {
			const server = await imageServer(owner.id, fields);
			return await t.request(
				owner,
				"PUT",
				`/api/servers/${server._id.toString()}/custom-image`,
				body ?? { image: "owner/game:1" }
			);
		};
		const other = await put({ gameId: "tf2", variables: {} });
		expect(other.status).toBe(409);
		expect(await errorCode(other)).toBe("custom_image_unsupported");
		for (const body of [
			{ image: "localhost:5000/game" },
			{ image: "169.254.169.254/x/y" },
			{ image: "owner/game:1", user: "0:0" },
			{ dataPath: "/etc", image: "owner/game:1" },
		]) {
			expect((await put({}, body)).status).toBe(400);
		}
		expect(asked).toEqual([]);
	});

	itMongo("the switch and an old agent refuse a new image", async () => {
		const owner = await createUser("image-switch");
		const server = await imageServer(owner.id, { customImage: STORED });
		const path = `/api/servers/${server._id.toString()}/custom-image`;
		const image = { image: "owner/game:1" };

		const off = openApp({ customImages: false }).t;
		const refused = await off.request(owner, "PUT", path, image);
		expect(refused.status).toBe(409);
		expect(await errorCode(refused)).toBe("custom_images_disabled");
		const shown = await off.request(owner, "GET", path);
		expect(await shown.json()).toMatchObject({
			enabled: false,
			settings: { image: PINNED },
		});

		// Without an image yet: an old agent of a server with one never connects.
		const plain = await imageServer(owner.id);
		const plainId = plain._id.toString();
		const { t } = openApp();
		await new FakeAgent(t.deps.hub, plainId).connect("stopped");
		const old = await t.request(
			owner,
			"PUT",
			`/api/servers/${plainId}/custom-image`,
			image
		);
		expect(await errorCode(old)).toBe("agent_outdated");
	});

	itMongo("an image that keeps files elsewhere names the folder", async () => {
		const { t } = openApp({ volumes: ["/tmp", "/config"] });
		const owner = await createUser("image-volume");
		const server = await imageServer(owner.id);
		const path = `/api/servers/${server._id.toString()}/custom-image`;
		const wrong = await t.request(owner, "PUT", path, { image: "owner/game" });
		expect(wrong.status).toBe(400);
		expect(await wrong.text()).toContain("/config");
		const right = await t.request(owner, "PUT", path, {
			dataPath: "/config",
			image: "owner/game",
		});
		expect(right.status).toBe(200);
	});

	itMongo("removing needs the Steam startup values", async () => {
		const { t } = openApp();
		const owner = await createUser("image-remove");
		const server = await imageServer(owner.id, {
			customImage: STORED,
			variables: {},
		});
		const response = await t.request(
			owner,
			"DELETE",
			`/api/servers/${server._id.toString()}/custom-image`
		);
		expect(response.status).toBe(409);
		expect(await errorCode(response)).toBe("startup_values_missing");
	});

	itMongo("creates a server that runs an image, once per key", async () => {
		const { asked, t } = openApp();
		const owner = await createUser("image-create");
		const create = () =>
			t.request(
				owner,
				"POST",
				"/api/servers/custom-image",
				{
					acceptEula: true,
					customImage: { image: "ghcr.io/owner/game:v1" },
					location: "hel1",
					name: "Own image",
					planId: "ember",
				},
				{ "Idempotency-Key": "custom-image-key-0001" }
			);
		const response = await create();
		expect(response.status).toBe(201);
		const stored = await GameServer.findOne({ userId: owner.id }).lean().exec();
		expect(stored?.gameId).toBe(CUSTOM_STEAM_GAME_ID);
		expect(stored?.customImage?.image).toBe(PINNED);
		expect(await ProvisionJob.countDocuments({}).exec()).toBe(1);

		expect((await create()).status).toBe(200);
		expect(await GameServer.countDocuments({ userId: owner.id }).exec()).toBe(
			1
		);
		expect(asked).toHaveLength(1);
	});

	itMongo("creates nothing with the switch off or a bad image", async () => {
		const owner = await createUser("image-create-refused");
		const body = {
			acceptEula: true,
			customImage: { image: "owner/game" },
			location: "hel1",
			name: "Own image",
			planId: "ember",
		};
		const off = openApp({ customImages: false }).t;
		const path = "/api/servers/custom-image";
		const refused = await off.request(owner, "POST", path, body);
		expect(await errorCode(refused)).toBe("custom_images_disabled");
		const { t } = openApp();
		const bad = await t.request(owner, "POST", path, {
			...body,
			customImage: { image: "10.0.0.1/owner/game" },
		});
		expect(bad.status).toBe(400);
		expect(await GameServer.countDocuments({}).exec()).toBe(0);
	});
});
