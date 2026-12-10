import { createHash, randomBytes } from "node:crypto";

import { AZURE_ENV } from "../config-azure";
import { FakeArm, type FakeArmAccount } from "./fake-arm";
import { FakeNodeAgents, type FakeVmView } from "./fake-node-agents";

/**
 * `bun run dev:fake-azure`: Azure on this machine for the internal node
 * API, with no Azure account. It serves the fake ARM and Entra
 * (./fake-arm.ts) on one loopback port, runs a fake node agent for every
 * running node VM (./fake-node-agents.ts) and prints the server env that
 * points the API at it (`AZURE_DEV_ARM_URL` with its switch
 * `AZURE_DEV_FAKE=1` and fake `AZURE_*` values, plus a `NODE_API_KEYS`
 * entry and the key to call it with). Put those
 * lines in apps/server/.env and start the API (`bun run dev:server` or
 * `bun run dev:stack`): POST /internal/nodes/v1/nodes then creates a fake
 * VM, its agent connects and gets the workload, and the node runs.
 *
 * `GET <url>/_fake/vms` answers every fake VM: its power state, tags,
 * agent connection and the workload its agent was given (env included;
 * only fake values belong here). `GET` and `PUT <url>/_fake/group-tags`
 * read and replace the tags of the fake resource group, which is where the
 * cost guard's state lives: `{"ryu-guard-state":"stopped"}` makes every
 * create and start answer 503 `guard_stopped`, `{}` opens it again. The API
 * takes `AZURE_DEV_ARM_URL` only with `AZURE_DEV_FAKE=1` and a loopback
 * URL, and refuses both when NODE_ENV=production.
 */

/** Path of the fake's own read-out (not an ARM path). */
export const FAKE_VMS_PATH = "/_fake/vms";
/** Path of the fake resource group's tags (the cost guard's state). */
export const FAKE_GROUP_TAGS_PATH = "/_fake/group-tags";
/** Azure allows 50 tags on a resource group. */
const MAX_GROUP_TAGS = 50;
export const FAKE_AZURE_DEFAULT_PORT = 7790;

/** The fake service principal and resource group (not real Azure values). */
export const FAKE_AZURE_ACCOUNT: FakeArmAccount = {
	clientId: "00000000-0000-4000-8000-00000000fa02",
	clientSecret: "fake-azure-client-secret-not-real",
	resourceGroup: "alchemy-dev-nodes",
	subscriptionId: "00000000-0000-4000-8000-00000000fa01",
	tenantId: "00000000-0000-4000-8000-00000000fa03",
};
const FAKE_LOCATION = "southeastasia";

export interface FakeAzure {
	agents: FakeNodeAgents;
	arm: FakeArm;
	/** The `AZURE_*` env that points the API at this fake. */
	env: Record<string, string>;
	stop: () => Promise<void>;
	url: string;
}

/** The server env of a fake at `url` (every required `AZURE_*` name). */
export function fakeAzureEnv(url: string): Record<string, string> {
	const account = FAKE_AZURE_ACCOUNT;
	return {
		[AZURE_ENV.agentBundleSha256]: "0".repeat(64),
		[AZURE_ENV.agentBundleUrl]: "https://downloads.invalid/agent.js",
		[AZURE_ENV.clientId]: account.clientId,
		[AZURE_ENV.clientSecret]: account.clientSecret,
		[AZURE_ENV.devArmUrl]: url,
		[AZURE_ENV.devFake]: "1",
		[AZURE_ENV.location]: FAKE_LOCATION,
		[AZURE_ENV.resourceGroup]: account.resourceGroup,
		[AZURE_ENV.subnetId]: `/subscriptions/${account.subscriptionId}/resourceGroups/${account.resourceGroup}/providers/Microsoft.Network/virtualNetworks/dev-vnet/subnets/nodes`,
		[AZURE_ENV.subscriptionId]: account.subscriptionId,
		[AZURE_ENV.tenantId]: account.tenantId,
		[AZURE_ENV.vmSize]: "Standard_B2ats_v2",
	};
}

/** The tags a `PUT /_fake/group-tags` body names; null when it is not a map of strings. */
function groupTagsOf(body: string): Record<string, string> | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return null;
	}
	const entries = Object.entries(parsed);
	return entries.length <= MAX_GROUP_TAGS &&
		entries.every(([, value]) => typeof value === "string")
		? (Object.fromEntries(entries) as Record<string, string>)
		: null;
}

/** The fake's own answer for the resource group's tags (GET reads, PUT replaces). */
function groupTagsResponse(
	arm: FakeArm,
	method: string,
	body: string | undefined
): Response {
	if (method === "PUT") {
		const tags = groupTagsOf(body ?? "");
		if (!tags) {
			return Response.json(
				{ error: "the body must be a JSON object of string tags" },
				{ status: 400 }
			);
		}
		arm.groupTags = tags;
	} else if (method !== "GET") {
		return new Response(null, { status: 405 });
	}
	return Response.json({ tags: arm.groupTags });
}

/** Serve the fake on 127.0.0.1 (`port` 0: any free port). */
export function startFakeAzure(port = FAKE_AZURE_DEFAULT_PORT): FakeAzure {
	let fake: { agents: FakeNodeAgents; arm: FakeArm; origin: string } | null =
		null;
	const server = Bun.serve({
		fetch: async (request) => {
			if (!fake) {
				return new Response("starting", { status: 503 });
			}
			const url = new URL(request.url);
			if (request.method === "GET" && url.pathname === FAKE_VMS_PATH) {
				const vms: FakeVmView[] = fake.agents.vms();
				return Response.json({ vms });
			}
			const body =
				request.method === "GET" || request.method === "HEAD"
					? undefined
					: await request.text();
			if (url.pathname === FAKE_GROUP_TAGS_PATH) {
				return groupTagsResponse(fake.arm, request.method, body);
			}
			return await fake.arm.fetch(
				`${fake.origin}${url.pathname}${url.search}`,
				{ body, headers: request.headers, method: request.method }
			);
		},
		hostname: "127.0.0.1",
		port,
	});
	const origin = `http://127.0.0.1:${server.port}`;
	const arm = new FakeArm(FAKE_AZURE_ACCOUNT, { baseUrl: origin });
	const agents = new FakeNodeAgents(arm);
	fake = { agents, arm, origin };
	return {
		agents,
		arm,
		env: fakeAzureEnv(origin),
		stop: async () => {
			agents.stop();
			await server.stop(true);
		},
		url: origin,
	};
}

if (import.meta.main) {
	const port = Number(process.env.FAKE_AZURE_PORT ?? FAKE_AZURE_DEFAULT_PORT);
	const fake = startFakeAzure(port);
	const key = `dev-node-key-${randomBytes(16).toString("hex")}`;
	const keyHash = createHash("sha256").update(key).digest("hex");
	const lines = [
		...Object.entries(fake.env).map(([name, value]) => `${name}=${value}`),
		`NODE_API_KEYS=ryu=${keyHash}`,
	];
	process.stdout.write(
		[
			`Fake Azure on ${fake.url} (VMs and their workloads: ${fake.url}${FAKE_VMS_PATH})`,
			"Add to apps/server/.env, then start the API:",
			...lines.map((line) => `  ${line}`),
			`Call the node API with: Authorization: Bearer ${key}`,
			"Optional, for nodes with an HTTPS name (no DNS and no certificate authority are used):",
			"  NODE_HTTPS_DOMAIN=node.localtest.me",
			"  NODE_HTTPS_TLS=internal",
			'  (a node gets its name only when its request says "https": true)',
			`Cost guard: curl -X PUT ${fake.url}${FAKE_GROUP_TAGS_PATH} -d '{"ryu-guard-state":"stopped"}' refuses creates and starts; -d '{}' opens it again`,
			"",
		].join("\n")
	);
}
