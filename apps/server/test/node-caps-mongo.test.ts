import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";

import { testAzureConfig } from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { runningNode, type World } from "./helpers/node-guard";
import { azureWorld, testNodeApi } from "./helpers/node-world";

/**
 * The caps on live nodes through the node API: the provider's own
 * (`AZURE_MAX_NODES`, every service and account together) next to the
 * service and account caps, and that requests at once cannot pass any of
 * them (the count and the insert share one lease, nodes/node-caps.ts).
 */

const itMongo = registerMongoSuite({ models: [Node, PlatformLock] });

describe("AZURE_MAX_NODES and the caps under concurrency", () => {
	const roomyApi = () =>
		testNodeApi({
			maxLive: { byService: new Map(), fallback: 100 },
			maxPerAccount: 100,
		});

	itMongo(
		"AZURE_MAX_NODES counts every service and account together, stopped nodes too; a release frees a place",
		async () => {
			const world = azureWorld({
				api: roomyApi(),
				azure: testAzureConfig({ maxNodes: 2 }),
			});
			const first = await runningNode(world, "idem-max-0001", "a1");
			const other = await world.call("POST", "/nodes", {
				body: { accountId: "b1", kind: "ryu_node", ports: [] },
				idem: "idem-max-0002",
				key: "other-test-key-0123456789abcdef",
			});
			expect(other.status).toBe(201);
			await world.nodes.settle();
			await world.call("POST", `/nodes/${first.id}/stop`);
			await world.nodes.settle();
			const before = world.arm.calls.length;
			const refused = await world.request("a3", "idem-max-0003");
			expect(refused.status).toBe(409);
			const body = (await refused.json()) as {
				error: { code: string; message: string };
			};
			expect(body.error.code).toBe("service_cap_reached");
			expect(body.error.message).toContain("limit 2");
			await world.nodes.settle();
			expect(world.arm.writes().length).toBe(
				world.arm.calls.slice(0, before).filter((call) => call.method !== "GET")
					.length
			);
			expect(await Node.countDocuments()).toBe(2);
			// A repeat of an existing key still answers its node.
			expect((await world.request("a1", "idem-max-0001")).status).toBe(200);
			await world.call("DELETE", `/nodes/${first.id}`);
			await world.nodes.settle();
			expect((await world.request("a3", "idem-max-0003")).status).toBe(201);
			await world.nodes.settle();
		}
	);

	itMongo(
		"ten requests at once cannot pass AZURE_MAX_NODES, the service cap or the account cap",
		async () => {
			const burst = async (
				world: World,
				account: (index: number) => string
			) => {
				const answers = await Promise.all(
					Array.from({ length: 10 }, (_, index) =>
						world.request(account(index), `idem-burst-${index}-0000`)
					)
				);
				await world.nodes.settle();
				return answers.map((answer) => answer.status).sort();
			};
			const expected = [201, 201, 201, ...new Array(7).fill(409)];

			const byProvider = azureWorld({
				api: roomyApi(),
				azure: testAzureConfig({ maxNodes: 3 }),
			});
			expect(await burst(byProvider, (index) => `acct-${index}`)).toEqual(
				expected
			);
			expect(await Node.countDocuments()).toBe(3);
			await Node.deleteMany({});

			const byService = azureWorld({
				api: testNodeApi({
					maxLive: { byService: new Map([["ryu", 3]]), fallback: 100 },
					maxPerAccount: 100,
				}),
				azure: testAzureConfig({ maxNodes: 100 }),
			});
			expect(await burst(byService, (index) => `acct-${index}`)).toEqual(
				expected
			);
			expect(await Node.countDocuments()).toBe(3);
			await Node.deleteMany({});

			const byAccount = azureWorld({
				api: testNodeApi({
					maxLive: { byService: new Map(), fallback: 100 },
					maxPerAccount: 3,
				}),
				azure: testAzureConfig({ maxNodes: 100 }),
			});
			expect(await burst(byAccount, () => "one-account")).toEqual(expected);
			expect(await Node.countDocuments()).toBe(3);
		}
	);
});
