import type { NodeAgentStatus, NodeAgentWorkload } from "@alchemy/shared/nodes";

import {
	NODE_HTTPS_ENV,
	type NodeHttpsConfig,
	parseNodeHttpsConfig,
} from "../../src/config-node-https";
import type { NodeDns } from "../../src/nodes/node-https";
import type { FakeArm } from "./fake-arm";
import { type azureWorld, testWorkload } from "./node-world";
import { waitFor } from "./wait";

/**
 * What the HTTPS name tests share (node-https-*.test.ts): the operator's
 * config, a DNS in memory that remembers when each call came relative to
 * the fake Azure's calls, and a node's agent as the hub sees it.
 */

export const NAME_DOMAIN = "node.example.com";
/** A fake token: it must never reach an API answer or a node's `error`. */
export const DNS_TOKEN = "cf-token-not-real-0123456789abcdef";

/** `NODE_HTTPS_*` as parsed: acme and the control plane's own DNS unless said otherwise. */
export function nameConfig(
	extra: Record<string, unknown> = {}
): NodeHttpsConfig {
	return parseNodeHttpsConfig({
		[NODE_HTTPS_ENV.cloudflareToken]: DNS_TOKEN,
		[NODE_HTTPS_ENV.cloudflareZoneId]: "0123456789abcdef0123456789abcdef",
		[NODE_HTTPS_ENV.domain]: NAME_DOMAIN,
		...extra,
	}) as NodeHttpsConfig;
}

export interface DnsCall {
	/** How many calls the fake Azure had seen when this one came. */
	armCalls: number;
	hostname: string;
	ipv4?: string;
	op: "remove" | "upsert";
}

/** A DNS in memory. `failing` > 0: that many next calls fail (Infinity: all). */
export class FakeDns implements NodeDns {
	readonly calls: DnsCall[] = [];
	readonly records = new Map<string, string>();
	failing = 0;
	private readonly arm: FakeArm;

	constructor(arm: FakeArm) {
		this.arm = arm;
	}

	private attempt(call: Omit<DnsCall, "armCalls">): void {
		this.calls.push({ ...call, armCalls: this.arm.calls.length });
		if (this.failing > 0) {
			this.failing -= 1;
			throw new Error("Cloudflare DNS GET failed (502): bad gateway");
		}
	}

	upsert(hostname: string, ipv4: string): Promise<void> {
		try {
			this.attempt({ hostname, ipv4, op: "upsert" });
		} catch (error) {
			return Promise.reject(error);
		}
		this.records.set(hostname, ipv4);
		return Promise.resolve();
	}

	remove(hostname: string): Promise<void> {
		try {
			this.attempt({ hostname, op: "remove" });
		} catch (error) {
			return Promise.reject(error);
		}
		this.records.delete(hostname);
		return Promise.resolve();
	}

	ops(): string[] {
		return this.calls.map((call) => call.op);
	}
}

type World = ReturnType<typeof azureWorld>;

/** A request body of a named node: Ryu's workload with `https: true`. */
export const namedBody = (extra: Record<string, unknown> = {}) => ({
	https: true,
	ports: [],
	workload: testWorkload(),
	...extra,
});

/** The node's agent, connected to the world's hub: the frames it got, and its reports. */
export async function connectAgent(world: World, id: string) {
	const frames: { type?: string; workload?: NodeAgentWorkload | null }[] = [];
	const handlers = world.nodes.agents.handlers({ nodeId: id });
	handlers.onOpen({
		close: () => undefined,
		send: (data) => {
			frames.push(JSON.parse(data));
		},
	});
	const workload = async () =>
		(
			await waitFor(
				() => frames.findLast((frame) => frame.type === "node.workload"),
				{ message: "workload frame" }
			)
		).workload ?? null;
	const first = await workload();
	const report = async (overrides: Partial<NodeAgentStatus> = {}) => {
		const frame: NodeAgentStatus = {
			failure: null,
			generation: first?.generation ?? 0,
			healthyAt: Date.now(),
			httpsReadyAt: null,
			limitHit: null,
			restarts: 0,
			state: "running",
			type: "node.status",
			usage: { cpuSecondsLast24h: 1, egressBytesThisMonth: 1 },
			...overrides,
		};
		handlers.onMessage(JSON.stringify(frame));
		// The hub applies a report in the background: wait until it is stored.
		await world.nodes.agents.settled();
	};
	return { close: () => handlers.onClose(), report, workload: first };
}
