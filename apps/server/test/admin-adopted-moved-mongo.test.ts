import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import {
	ADDRESS_IN_USE_CODE,
	NOT_ADOPTED_CODE,
} from "../src/services/adopted-servers";
import { adoptedAndOrdinary, idOf, storedServer } from "./helpers/adopted";
import { createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { OPS_EMAIL } from "./helpers/starts-paused-world";

/**
 * #55: the machine of an adopted server got a new address or went to another
 * region. An operator corrects the record; nothing else changes it.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

/** Documentation addresses, never real machines. */
const OLD = "203.0.113.50";
const NEW = "203.0.113.51";
const TAKEN = "203.0.113.52";

const movedPath = (serverId: string) => `/api/admin/servers/${serverId}/moved`;

async function world() {
	const t = createTestApp({ config: { adminEmails: new Set([OPS_EMAIL]) } });
	const ops = await createUser("ops", { email: OPS_EMAIL });
	const owner = await createUser("owner");
	const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
		location: "eastasia",
	});
	await GameServer.updateOne(
		{ _id: adopted._id },
		{ $set: { hostname: OLD, ipv4: OLD } }
	);
	await GameServer.updateOne({ _id: ordinary._id }, { $set: { ipv4: TAKEN } });
	const move = (user: typeof ops, id: string, body: unknown) =>
		t.request(user, "POST", movedPath(id), body);
	return { adopted, move, ops, ordinary, owner };
}

describe("an adopted server whose machine moved", () => {
	itMongo("shows the new address and place, and queues nothing", async () => {
		const { adopted, move, ops } = await world();
		const answer = await move(ops, idOf(adopted), {
			ipv4: NEW,
			location: "malaysiawest",
			region: "malaysiawest",
		});
		expect(answer.status).toBe(200);
		expect(await answer.json()).toEqual({
			ipv4: NEW,
			location: "malaysiawest",
			serverId: idOf(adopted),
		});
		expect(await storedServer(adopted)).toMatchObject({
			adopted: { region: "malaysiawest", unit: "tf2.service" },
			hostname: NEW,
			ipv4: NEW,
			location: "malaysiawest",
			status: adopted.status,
		});
		expect(await ProvisionJob.countDocuments({})).toBe(0);
		expect(
			await ActivityLog.countDocuments({
				type: "server.adopted_moved",
				userId: ops.id,
			})
		).toBe(1);
	});

	itMongo("keeps what the request does not name", async () => {
		const { adopted, move, ops } = await world();
		const id = idOf(adopted);
		expect((await move(ops, id, { ipv4: NEW })).status).toBe(200);
		expect((await storedServer(adopted)).location).toBe("eastasia");
		expect((await move(ops, id, {})).status).toBe(400);
		expect((await move(ops, id, { ipv4: "no address" })).status).toBe(400);
		expect((await storedServer(adopted)).ipv4).toBe(NEW);
	});

	itMongo("refuses a taken address and a server not adopted", async () => {
		const { adopted, move, ops, ordinary } = await world();
		const taken = await move(ops, idOf(adopted), { ipv4: TAKEN });
		expect(taken.status).toBe(409);
		expect(await taken.json()).toMatchObject({
			error: { code: ADDRESS_IN_USE_CODE },
		});
		const other = await move(ops, idOf(ordinary), { ipv4: NEW });
		expect(other.status).toBe(409);
		expect(await other.json()).toMatchObject({
			error: { code: NOT_ADOPTED_CODE },
		});
		expect((await storedServer(ordinary)).ipv4).toBe(TAKEN);
		expect((await move(ops, "0".repeat(24), { ipv4: NEW })).status).toBe(404);
	});

	itMongo("is not there for the server's owner", async () => {
		const { adopted, move, owner } = await world();
		const answer = await move(owner, idOf(adopted), { ipv4: NEW });
		expect(answer.status).toBe(404);
		expect((await storedServer(adopted)).ipv4).toBe(OLD);
	});
});
