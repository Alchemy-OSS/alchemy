import { describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { NO_SERVER_PLAN_STORAGE } from "@alchemy/db/models/game-server-plan-storage";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { PlanStorageDto } from "@alchemy/shared/plan-storage";

import { MongoPlanStorageStore } from "../src/services/plan-storage-store";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { errorCode, json } from "./helpers/plan-addon-polar-fakes";
import { PERIOD_END } from "./helpers/plan-addons-fakes";

/** Extra storage against MongoDB: its record and its (hidden) routes. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob],
});

describe("extra storage (MongoDB)", () => {
	itMongo("writes only while the record is as it was read", async () => {
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const id = server._id.toString();
		const store = new MongoPlanStorageStore();
		expect(await store.get(id)).toEqual(NO_SERVER_PLAN_STORAGE);
		const unread = { gb: 0, lapsedAt: null, subscriptionId: null };
		const paid = { gb: 20, periodEnd: PERIOD_END, subscriptionId: "sub_1" };
		// A record that was never written counts as none.
		expect(await store.patch(id, paid, unread)).toBe(true);
		// The same event a second time, still on the old record.
		expect(await store.patch(id, { gb: 40 }, unread)).toBe(false);
		expect(await store.get(id)).toEqual({ ...NO_SERVER_PLAN_STORAGE, ...paid });
		expect(await store.patch(id, { diskGb: 20 })).toBe(true);
		expect((await store.get(id)).gb).toBe(20);
	});

	itMongo("has no routes while it is off sale", async () => {
		const { request } = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const path = `/api/servers/${server._id.toString()}/plan-storage`;
		expect((await request(owner, "GET", path)).status).toBe(404);
	});

	itMongo("sells nothing without a price, even when mounted", async () => {
		const { request } = createTestApp({ released: () => true });
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const id = server._id.toString();
		const path = `/api/servers/${id}/plan-storage`;
		const state = await json<PlanStorageDto>(
			await request(owner, "GET", path),
			200
		);
		expect(state).toMatchObject({ available: false, gb: 0, offered: false });
		const input = { acceptedDueNowCents: 0, storageGb: 10 };
		const refused = await request(owner, "PUT", path, input);
		expect(refused.status).toBe(409);
		expect(await errorCode(refused)).toBe("plan_storage_not_offered");
		expect(await new MongoPlanStorageStore().get(id)).toEqual(
			NO_SERVER_PLAN_STORAGE
		);
		expect(await ProvisionJob.countDocuments({ serverId: server._id })).toBe(0);
	});
});
