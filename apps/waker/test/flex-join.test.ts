import { describe, expect, test } from "bun:test";
import type { WakerAssignment } from "@alchemy/shared/waker";

import { concatBytes } from "../src/bytes";
import {
	hostRoutedHandler,
	type JavaJoinDeps,
	javaHandshakeHost,
	routedByIp,
} from "../src/java-join";
import {
	buildHandshake,
	buildLoginStart,
	javaPacket,
} from "../src/protocols/minecraft-java";
import { AssignmentRegistry } from "../src/registry";

/**
 * #49: a sleeping Flex server's DNS names point at the waker's own
 * address, shared by every such server, so a Minecraft Java join is
 * routed by the host its handshake names.
 */

const flex = (
	ip: string,
	hostnames: string[],
	overrides: Partial<WakerAssignment> = {}
): WakerAssignment => ({
	gameId: "minecraft-java",
	hostnames,
	ip,
	maxPlayers: 20,
	name: "Flex",
	ports: [{ port: 25_565, protocol: "tcp" }],
	serverId: `srv-${ip}`,
	state: "hibernated",
	...overrides,
});

function joinDeps() {
	const wakes: { ip: string; username?: string }[] = [];
	const deps: JavaJoinDeps = {
		reasonOf: () => undefined,
		wake: (ip, username) => {
			wakes.push({ ip, username });
		},
	};
	return { deps, wakes };
}

describe("handshake host", () => {
	test("is normalized: case, trailing dot, Forge marker", () => {
		const host = (name: string) =>
			javaHandshakeHost(buildHandshake(name, 25_565, 2));
		expect(host("Mc.Example.TEST")).toBe("mc.example.test");
		expect(host("mc.example.test.")).toBe("mc.example.test");
		expect(host("mc.example.test\0FML3\0")).toBe("mc.example.test");
	});

	test("waits for a whole packet; anything else is no handshake", () => {
		const whole = buildHandshake("mc.example.test", 25_565, 2);
		expect(javaHandshakeHost(whole.subarray(0, 5))).toBeUndefined();
		expect(javaHandshakeHost(new Uint8Array([0xfe, 0x01]))).toBeNull();
		expect(javaHandshakeHost(javaPacket(0x05, new Uint8Array([1])))).toBeNull();
	});
});

describe("registry by name", () => {
	test("finds the assignment of a name, case-insensitively, until it is gone", () => {
		const registry = new AssignmentRegistry();
		registry.replace([
			flex("198.51.100.1", ["a.example.test", "A-Slug.example.test"]),
		]);
		expect(registry.routesByName).toBe(true);
		expect(registry.byHostname("a-slug.example.test")?.ip).toBe("198.51.100.1");
		registry.markWaking("198.51.100.1");
		expect(registry.byHostname("a.example.test")?.state).toBe("waking");
		registry.replace([]);
		expect(registry.byHostname("a.example.test")).toBeUndefined();
		expect(registry.routesByName).toBe(false);
	});

	test("a name-routed assignment gets no address or socket on the waker", () => {
		expect(routedByIp(flex("198.51.100.1", ["a.example.test"]))).toBe(false);
		expect(routedByIp(flex("198.51.100.1", []))).toBe(true);
		expect(
			routedByIp({ ...flex("198.51.100.1", []), hostnames: undefined })
		).toBe(true);
	});
});

describe("a join on the waker's own address", () => {
	const registry = new AssignmentRegistry();
	registry.replace([
		flex("198.51.100.1", ["a.example.test"]),
		flex("198.51.100.2", ["b.example.test"]),
		flex("198.51.100.3", ["c.example.test"], { gameId: "minecraft-bedrock" }),
	]);

	test("wakes the server its handshake names, split over several reads", () => {
		const { deps, wakes } = joinDeps();
		const handler = hostRoutedHandler(registry, 25_565, deps);
		const bytes = concatBytes([
			buildHandshake("B.example.test", 25_565, 2),
			buildLoginStart("Steve"),
		]);
		expect(handler.onData(bytes.subarray(0, 3))).toEqual({
			close: false,
			replies: [],
		});
		const step = handler.onData(bytes.subarray(3));
		expect(step.close).toBe(true);
		expect(step.replies).toHaveLength(1);
		expect(wakes).toEqual([{ ip: "198.51.100.2", username: "Steve" }]);
	});

	test("answers the server list for that server without waking it", () => {
		const { deps, wakes } = joinDeps();
		const handler = hostRoutedHandler(registry, 25_565, deps);
		const step = handler.onData(
			concatBytes([
				buildHandshake("a.example.test", 25_565, 1),
				javaPacket(0x00, new Uint8Array(0)),
			])
		);
		expect(step.replies).toHaveLength(1);
		expect(wakes).toEqual([]);
	});

	test("an unknown name, another game or another port is closed unanswered", () => {
		for (const [host, port] of [
			["nobody.example.test", 25_565],
			["c.example.test", 25_565],
			["a.example.test", 25_575],
		] as const) {
			const { deps, wakes } = joinDeps();
			const handler = hostRoutedHandler(registry, port, deps);
			const step = handler.onData(
				concatBytes([buildHandshake(host, port, 2), buildLoginStart("Alex")])
			);
			expect(step).toEqual({ close: true, replies: [] });
			expect(wakes).toEqual([]);
		}
	});
});
