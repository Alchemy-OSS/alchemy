import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { Permission } from "@alchemy/shared/permissions";
import { githubAssetUrl } from "@alchemy/shared/source-mod-catalog";
import { parseSourceModState } from "@alchemy/shared/source-mods";

import { installFramework } from "../src/services/source-mods";
import { RpcError } from "../src/tunnel/rpc";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { AgentRpcFailure, FakeAgent } from "./helpers/fake-agent";
import type { FakeVm } from "./helpers/fake-source-vm";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { depsOf, SM, TF2, tf2Vm } from "./helpers/source-mod-fixtures";

/**
 * The catalog routes through HTTP against MongoDB: who may install and
 * remove, and that the pinned checksum is enforced end to end. Every route
 * is also in `authz-matrix.test.ts`.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ServerMember],
});

const FS_METHODS = [
	"fs.chmod",
	"fs.delete",
	"fs.extract",
	"fs.list",
	"fs.pull",
	"fs.readChunk",
	"fs.readText",
	"fs.rename",
	"fs.stat",
	"fs.writeText",
];

/** An agent whose file RPCs act on `vm`. */
function agentFor(t: ReturnType<typeof createTestApp>, id: string, vm: FakeVm) {
	const handlers = Object.fromEntries(
		FS_METHODS.map((method) => [
			method,
			async (params: unknown) => {
				try {
					return await vm.hub.call(id, method as never, params as never);
				} catch (error) {
					throw error instanceof RpcError
						? new AgentRpcFailure(error.code, error.message)
						: error;
				}
			},
		])
	);
	return new FakeAgent(t.deps.hub, id, { handlers });
}

async function world(permissions: Permission[]) {
	const t = createTestApp();
	const owner = await createUser("owner");
	const member = await createUser("member");
	const server = await createGameServer(owner.id, { gameId: "tf2" });
	const id = server._id.toString();
	await ServerMember.create({
		invitedBy: owner.id,
		permissions,
		serverId: server._id,
		userId: member.id,
	});
	const vm = tf2Vm();
	await installFramework(depsOf(vm), TF2);
	const agent = agentFor(t, id, vm);
	await agent.connect();
	const post = (user: TestUser, action: string, catalogId: string) =>
		t.request(
			user,
			"POST",
			`/api/servers/${id}/source-mods/catalog/${action}`,
			{
				catalogId,
			}
		);
	return { agent, member, post, vm };
}

const SOAP_URL = githubAssetUrl("sapphonie/SOAP-TF2DM", "v4.5.0", "soap.zip");

describe("catalog routes", () => {
	itMongo(
		"a member with file access but without the mods permission cannot install or remove",
		async () => {
			const { agent, member, post } = await world([
				"files.read",
				"files.write",
			]);
			for (const action of ["install", "remove"]) {
				const res = await post(member, action, "soap-tf2dm");
				expect(res.status).toBe(403);
				expect(
					((await res.json()) as { error: { code: string } }).error.code
				).toBe("forbidden");
			}
			expect(
				agent.calls.filter((call) => call.method.startsWith("fs."))
			).toEqual([]);
		}
	);

	itMongo(
		"with the mods permission the install runs, and a download that is not the pinned file is refused",
		async () => {
			const { member, post, vm } = await world(["mods"]);
			vm.archives.set(SOAP_URL, {
				"addons/sourcemod/plugins/soap_tf2dm.smx": "not the release",
			});

			const res = await post(member, "install", "soap-tf2dm");

			expect(res.status).toBe(502);
			expect(
				((await res.json()) as { error: { code: string } }).error.code
			).toBe("download_mismatch");
			expect(vm.pulled().at(-1)).toBe(SOAP_URL);
			expect(vm.has(`${SM}/plugins/soap_tf2dm.smx`)).toBe(false);
			expect(await ActivityLog.countDocuments({ type: "mods.install" })).toBe(
				0
			);
		}
	);

	itMongo("with the mods permission a member removes an entry", async () => {
		const { member, post, vm } = await world(["mods"]);
		const plugin = `${SM}/plugins/soap_tf2dm.smx`;
		vm.write(plugin, "soap");
		const state = parseSourceModState(
			vm.read("tf/addons/.alchemy-mods.json") ?? null
		);
		state.plugins["soap-tf2dm"] = {
			files: [plugin],
			installedAt: 1,
			version: "4.5.0",
		};
		vm.write("tf/addons/.alchemy-mods.json", JSON.stringify(state));

		const res = await post(member, "remove", "soap-tf2dm");

		expect(res.status).toBe(200);
		expect(vm.has(plugin)).toBe(false);
		const entry = await ActivityLog.findOne({ type: "mods.remove" }).lean();
		expect(entry?.message).toBe("Removed SOAP Deathmatch");
	});
});
