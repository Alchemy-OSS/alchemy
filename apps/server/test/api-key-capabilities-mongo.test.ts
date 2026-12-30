import { describe, expect, test } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { GameServerDto } from "@alchemy/shared/api";
import type { CreateApiKeyResponse } from "@alchemy/shared/api-keys";
import {
	CLIENT_CAPABILITIES_HEADER,
	CURRENT_CLIENT_CAPABILITIES,
	CURRENT_VISIBLE_CAPABILITIES,
	formatClientCapabilities,
} from "@alchemy/shared/client-capabilities";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import { Alchemy } from "../../../packages/sdk/src/index";
import { clientCapabilitiesFrom } from "../src/lib/client-capabilities";
import type { CatalogResponse } from "../src/routes/catalog";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #194: a request with an API key and no capabilities header sees every
 * game, plan and region the web app sees. Installed apps, which never send
 * a key, and the way long work answers stay as they were.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [GameServer],
});

type TestApp = ReturnType<typeof createTestApp>;

async function keyOf(app: TestApp, user: TestUser): Promise<string> {
	const response = await app.request(user, "POST", "/api/account/api-keys", {
		name: "script",
		scope: { ownerKey: true, permissions: [...PERMISSIONS], serverIds: "*" },
	});
	return ((await response.json()) as CreateApiKeyResponse).key;
}

const names = (raw: string | undefined, apiKey: boolean) =>
	[...clientCapabilitiesFrom(raw, apiKey)].sort();

describe("what a request says it can read (#194)", () => {
	const visible = [...CURRENT_VISIBLE_CAPABILITIES].sort();

	test("a key without a list counts as a current client", () => {
		expect(names(undefined, true)).toEqual(visible);
		expect(names("", true)).toEqual(visible);
		expect(names("something-new", true)).toEqual(visible);
	});

	test("`long-tasks` is on only when the request asks for it", () => {
		expect(names(undefined, true)).not.toContain("long-tasks");
		expect(names("long-tasks", true)).toEqual(
			[...CURRENT_CLIENT_CAPABILITIES].sort()
		);
	});

	test("a key that names what it reads gets exactly that", () => {
		expect(names("plans-v5", true)).toEqual(["plans-v5"]);
		expect(names("plans-v5,long-tasks", true)).toEqual([
			"long-tasks",
			"plans-v5",
		]);
	});

	test("an app without a key is taken at its word", () => {
		expect(names(undefined, false)).toEqual([]);
		expect(names("long-tasks", false)).toEqual(["long-tasks"]);
		expect(names("plans-v5", false)).toEqual(["plans-v5"]);
	});
});

describe("API keys and what they see (#194)", () => {
	itMongo("the catalog is the web app's, for an app it is not", async () => {
		const app = createTestApp();
		const key = await keyOf(app, await createUser("scripter"));
		const catalog = async (query: string, headers: Record<string, string>) => {
			const response = await app.request(
				null,
				"GET",
				`/api/catalog${query}`,
				undefined,
				headers
			);
			const { games, locations, plans } =
				(await response.json()) as CatalogResponse;
			return {
				seen: { games, locations, plans },
				vary: (response.headers.get("vary") ?? "").toLowerCase(),
			};
		};
		const web = await catalog(`?caps=${formatClientCapabilities()}`, {});
		const bearer = await catalog("", { authorization: `Bearer ${key}` });
		const header = await catalog("", { "x-api-key": key });
		expect(bearer.seen).toEqual(web.seen);
		expect(header.seen).toEqual(web.seen);
		expect(bearer.seen.plans.map((plan) => plan.id)).toContain("colossus");

		const oldApp = await catalog("", {});
		expect(oldApp.seen.games.length).toBeLessThan(web.seen.games.length);
		expect(oldApp.seen.plans.map((plan) => plan.id)).not.toContain("colossus");
		// A shared cache must not hand one answer to the other.
		expect(oldApp.vary).toContain("authorization");
		expect(oldApp.vary).toContain("x-api-key");
	});

	itMongo("its servers keep their real plan and are not hidden", async () => {
		const app = createTestApp();
		const user = await createUser("owner");
		const key = await keyOf(app, user);
		const big = await createGameServer(user.id, { planId: "colossus" });
		const newer = await createGameServer(user.id, { gameId: "rust" });
		const read = async (id: string, headers: Record<string, string>) =>
			await app.request(null, "GET", `/api/servers/${id}`, undefined, {
				authorization: `Bearer ${key}`,
				...headers,
			});
		const plain = await read(big._id.toString(), {});
		const dto = (await plain.json()) as GameServerDto;
		expect(dto.planId).toBe("colossus");
		expect(dto.access?.permissions).toContain("members");
		expect((await read(newer._id.toString(), {})).status).toBe(200);
		// A key that names an older list still gets that view.
		const older = await read(big._id.toString(), {
			[CLIENT_CAPABILITIES_HEADER]: "games-v8",
		});
		expect(((await older.json()) as GameServerDto).planId).toBe("titan");
		// The same account in an old app: as before.
		const oldApp = await app.request(
			user,
			"GET",
			`/api/servers/${big._id.toString()}`
		);
		expect(((await oldApp.json()) as GameServerDto).planId).toBe("titan");
	});

	itMongo("the SDK sees the same with the list it sends", async () => {
		const app = createTestApp();
		const user = await createUser("sdk");
		const key = await keyOf(app, user);
		const server = await createGameServer(user.id, { planId: "colossus" });
		const sent: (string | null)[] = [];
		const sdk = new Alchemy({
			apiKey: key,
			baseUrl: "http://localhost",
			fetch: ((input: string | URL | Request, init?: RequestInit) => {
				sent.push(new Headers(init?.headers).get(CLIENT_CAPABILITIES_HEADER));
				return Promise.resolve(app.app.request(String(input), init));
			}) as typeof fetch,
			maxRetries: 0,
		});
		expect((await sdk.servers.get(server._id.toString())).planId).toBe(
			"colossus"
		);
		expect(sent).toEqual([
			formatClientCapabilities(CURRENT_VISIBLE_CAPABILITIES),
		]);
	});
});
