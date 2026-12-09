import { describe, expect } from "bun:test";
import { Node } from "@alchemy/db/models/node.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";

import { STALE_OPERATION_MS } from "../src/nodes/node-operations";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { MINUTE, stored } from "./helpers/node-guard";
import {
	connectAgent,
	DNS_TOKEN,
	FakeDns,
	NAME_DOMAIN,
	nameConfig,
	namedBody,
} from "./helpers/node-https";
import { azureWorld } from "./helpers/node-world";

/**
 * What happens to a named node when its DNS does not answer. The order is
 * fixed: the record is written after the VM has its address and before
 * the node is reported running, and removed before the address is given
 * back. So a node is never reported running behind a name that may not
 * lead to it (a create ends `failed`, a start ends `stopped` with the VM
 * deallocated again, both `https_unavailable`), and an address is never
 * given back while a name of ours may still point at it (the release
 * waits, with the VM stopped, and the sweep retries).
 */

const itMongo = registerMongoSuite({ models: [Node, PlatformLock] });

function world() {
	const azure = testAzureConfig();
	const arm = new FakeArm(azure);
	const dns = new FakeDns(arm);
	const w = azureWorld({ arm, azure, dns, https: nameConfig() });
	const read = async (id: string) =>
		await w.view(await w.call("GET", `/nodes/${id}`));
	const create = async (idem: string) => {
		const response = await w.request("a1", idem, namedBody());
		expect(response.status).toBe(201);
		const node = await w.view(response);
		await w.nodes.settle();
		return node;
	};
	const power = (id: string) =>
		[...arm.powerStates]
			.filter(([path]) => path.endsWith(`alch-ryu-${id}-vm`))
			.map(([, state]) => state);
	return { ...w, create, dns, power, read };
}

describe("HTTPS names: the DNS fails at create", () => {
	itMongo("one failed write is tried again: the node runs", async () => {
		const w = world();
		w.dns.failing = 2;
		const node = await w.create("idem-dnsf-0001");
		expect(w.dns.ops()).toEqual(["upsert", "upsert", "upsert"]);
		expect((await stored(node.id)).status).toBe("running");
		expect(w.dns.records.get(`${node.id}.${NAME_DOMAIN}`)).toBe("20.40.60.80");
	});

	itMongo(
		"three failed writes: the node is failed with https_unavailable, never running, and no healthy agent brings it back",
		async () => {
			const w = world();
			w.dns.failing = Number.POSITIVE_INFINITY;
			const node = await w.create("idem-dnsf-0002");
			expect(w.dns.ops()).toEqual(["upsert", "upsert", "upsert"]);
			const failed = await w.read(node.id);
			expect(failed.status).toBe("failed");
			expect(failed.errorCode).toBe("https_unavailable");
			expect(failed.error).toContain(
				`The node's HTTPS name ${node.id}.${NAME_DOMAIN} could not be pointed at it`
			);
			expect(failed.error).not.toContain(DNS_TOKEN);
			expect(failed.readyAt).toBeNull();
			// It never ran, so it cannot be stopped or started: release is the way on.
			expect((await w.call("POST", `/nodes/${node.id}/stop`)).status).toBe(409);
			expect((await w.call("POST", `/nodes/${node.id}/start`)).status).toBe(
				409
			);
			// Its VM is up and its agent may report all is well: the node stays failed.
			const agent = await connectAgent(w, node.id);
			await agent.report({ httpsReadyAt: Date.now() });
			expect((await w.read(node.id)).status).toBe("failed");
			agent.close();
			// Nothing retries the create by itself.
			const calls = w.arm.calls.length;
			await w.nodes.sweep(new Date(Date.now() + STALE_OPERATION_MS + MINUTE));
			await w.nodes.resume(new Date(Date.now() + STALE_OPERATION_MS + MINUTE));
			await w.nodes.settle();
			expect(w.arm.calls.length).toBe(calls);
			// Release: the record that may exist is removed first, then everything else.
			w.dns.failing = 0;
			await w.call("DELETE", `/nodes/${node.id}`);
			await w.nodes.settle();
			expect((await stored(node.id)).status).toBe("released");
			expect(w.dns.ops().at(-1)).toBe("remove");
			expect(w.arm.resources.size).toBe(0);
		}
	);
});

describe("HTTPS names: the DNS fails at start", () => {
	itMongo(
		"the VM is deallocated again and the node is stopped with https_unavailable; the next start works",
		async () => {
			const w = world();
			const node = await w.create("idem-dnsf-0003");
			await w.call("POST", `/nodes/${node.id}/stop`);
			await w.nodes.settle();
			expect(w.power(node.id)).toEqual(["deallocated"]);
			w.dns.failing = Number.POSITIVE_INFINITY;
			w.arm.calls.length = 0;
			expect((await w.call("POST", `/nodes/${node.id}/start`)).status).toBe(
				202
			);
			await w.nodes.settle();
			const back = await w.read(node.id);
			expect(back.status).toBe("stopped");
			expect(back.errorCode).toBe("https_unavailable");
			expect(back.error).not.toContain(DNS_TOKEN);
			// It started, could not be named, and was deallocated: nothing is billed as compute.
			const vm = `alch-ryu-${node.id}-vm`;
			expect(
				w.arm.writes().filter((line) => line.startsWith("POST vm"))
			).toEqual([`POST vm ${vm}/start`, `POST vm ${vm}/deallocate`]);
			expect(w.power(node.id)).toEqual(["deallocated"]);
			// A stopped node's agent token is dead.
			expect((await stored(node.id)).agentTokenHash).toBeNull();
			// No timer starts it again.
			const calls = w.arm.calls.length;
			await w.nodes.sweep(new Date(Date.now() + STALE_OPERATION_MS + MINUTE));
			await w.nodes.resume(new Date(Date.now() + STALE_OPERATION_MS + MINUTE));
			await w.nodes.settle();
			expect(w.arm.calls.length).toBe(calls);
			// The caller's next start, with the DNS back, runs it and clears the error.
			w.dns.failing = 0;
			expect((await w.call("POST", `/nodes/${node.id}/start`)).status).toBe(
				202
			);
			await w.nodes.settle();
			const running = await w.read(node.id);
			expect(running.status).toBe("running");
			expect(running.errorCode).toBeNull();
			expect(w.power(node.id)).toEqual(["running"]);
		}
	);
});

describe("HTTPS names: the DNS fails at release", () => {
	itMongo(
		"the address is kept while the record cannot be removed, the VM is stopped meanwhile, and the sweep finishes the release",
		async () => {
			const w = world();
			const node = await w.create("idem-dnsf-0004");
			const hostname = `${node.id}.${NAME_DOMAIN}`;
			w.dns.failing = Number.POSITIVE_INFINITY;
			w.arm.calls.length = 0;
			expect((await w.call("DELETE", `/nodes/${node.id}`)).status).toBe(202);
			await w.nodes.settle();
			const waiting = await stored(node.id);
			expect(waiting.status).toBe("releasing");
			expect(waiting.error).toContain("Cloudflare DNS");
			// Nothing was deleted: the name still points at an address that is still ours.
			expect(
				w.arm.writes().filter((line) => line.startsWith("DELETE"))
			).toEqual([]);
			expect(w.dns.records.get(hostname)).toBe("20.40.60.80");
			expect(
				[...w.arm.resources.keys()].some((path) =>
					path.endsWith(`alch-ryu-${node.id}-ip`)
				)
			).toBe(true);
			// But the VM does not run while it waits.
			expect(w.power(node.id)).toEqual(["deallocated"]);
			// The caller's repeat is a no-op; the sweep retries once the step is stale.
			expect((await w.call("DELETE", `/nodes/${node.id}`)).status).toBe(202);
			await w.nodes.sweep(new Date(Date.now() + MINUTE));
			await w.nodes.settle();
			expect((await stored(node.id)).status).toBe("releasing");
			w.dns.failing = 0;
			await w.nodes.sweep(new Date(Date.now() + STALE_OPERATION_MS + MINUTE));
			await w.nodes.settle();
			const released = await stored(node.id);
			expect(released.status).toBe("released");
			expect(released.dnsRecord).toBe(false);
			expect(w.dns.records.size).toBe(0);
			expect(w.arm.resources.size).toBe(0);
			// The record went before the first delete.
			const removed = w.dns.calls.findLast((call) => call.op === "remove");
			const firstDelete = w.arm
				.log()
				.findIndex((line) => line.startsWith("DELETE"));
			expect(removed?.armCalls).toBeLessThanOrEqual(firstDelete);
		}
	);

	itMongo(
		"released while its create was still running: the record made meanwhile is removed with the node",
		async () => {
			const w = world();
			const response = await w.request("a1", "idem-dnsf-0005", namedBody());
			const node = await w.view(response);
			// Released at once, before the background create ended.
			expect((await w.call("DELETE", `/nodes/${node.id}`)).status).toBe(202);
			await w.nodes.settle();
			expect((await stored(node.id)).status).toBe("released");
			expect(w.dns.records.size).toBe(0);
			expect(w.arm.resources.size).toBe(0);
		}
	);
});
