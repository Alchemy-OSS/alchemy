/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { GameServerDto } from "@alchemy/shared/api";
import type { QueryClient } from "@tanstack/react-query";

import { makeQueryClient } from "./query-client";
import { queryKeys } from "./query-keys";
import { rememberServer, showPowerAction } from "./server-cache";
import { gameServer } from "./testing/game-server";
import { counted, visit } from "./testing/queries";

const stopped = gameServer({ id: "s1", powerState: "stopped" });
const other = gameServer({ id: "s2", name: "Other", powerState: "running" });

function listed(client: QueryClient, id: string): GameServerDto | undefined {
	return client
		.getQueryData<{ servers: GameServerDto[] }>(queryKeys.servers)
		?.servers.find((entry) => entry.id === id);
}

/** A browser on the dashboard that also opened s1's panel earlier. */
function dashboard(): QueryClient {
	const client = makeQueryClient();
	client.setQueryData(queryKeys.servers, { servers: [stopped, other] });
	client.setQueryData(queryKeys.server("s1"), stopped);
	return client;
}

describe("dashboard power buttons show their effect at once", () => {
	test("start: the card and the panel record say starting before the API answers", async () => {
		const client = dashboard();
		await showPowerAction(client, "s1", "start");
		expect(listed(client, "s1")?.powerState).toBe("starting");
		expect(
			client.getQueryData<GameServerDto>(queryKeys.server("s1"))?.powerState
		).toBe("starting");
		expect(listed(client, "s2")).toEqual(other);
	});

	test("stop and restart: stopping; wake: waking", async () => {
		const stop = dashboard();
		await showPowerAction(stop, "s1", "stop");
		expect(listed(stop, "s1")?.powerState).toBe("stopping");
		const restart = dashboard();
		await showPowerAction(restart, "s1", "restart");
		expect(listed(restart, "s1")?.powerState).toBe("stopping");
		const wake = dashboard();
		await showPowerAction(wake, "s1", "wake");
		expect(listed(wake, "s1")?.status).toBe("waking");
	});

	test("a refused action puts the previous state back", async () => {
		const client = dashboard();
		const undo = await showPowerAction(client, "s1", "start");
		undo();
		expect(listed(client, "s1")).toEqual(stopped);
		expect(client.getQueryData(queryKeys.server("s1"))).toEqual(stopped);
	});

	test("a list refresh already on its way cannot bring back the old state", async () => {
		const client = dashboard();
		let answer: (value: unknown) => void = () => undefined;
		const refresh = client.fetchQuery({
			queryFn: () =>
				new Promise((resolve) => {
					answer = resolve;
				}),
			queryKey: queryKeys.servers,
			staleTime: 0,
		});
		await showPowerAction(client, "s1", "start");
		// The old answer arrives after the click.
		answer({ servers: [stopped, other] });
		await refresh;
		expect(listed(client, "s1")?.powerState).toBe("starting");
	});

	test("a server the browser holds no record of gets none from a guess", async () => {
		const client = makeQueryClient();
		client.setQueryData(queryKeys.servers, { servers: [stopped] });
		const undo = await showPowerAction(client, "s1", "stop");
		expect(client.getQueryData(queryKeys.server("s1"))).toBeUndefined();
		undo();
		expect(client.getQueryData(queryKeys.server("s1"))).toBeUndefined();
		expect(listed(client, "s1")).toEqual(stopped);
	});
});

describe("a server the API just answered with opens without a second request", () => {
	test("after a create, the panel reads the new server from the cache", async () => {
		const client = makeQueryClient();
		client.setQueryData(queryKeys.servers, { servers: [other] });
		// The wizard refreshes the list first, then keeps the answer.
		await client.invalidateQueries({ queryKey: queryKeys.servers });
		const created = gameServer({ id: "s9", status: "queued" });
		rememberServer(client, created);
		const panel = counted();
		await visit(client, queryKeys.server("s9"), panel.fn);
		expect(panel.calls()).toBe(0);
		expect(client.getQueryData(queryKeys.server("s9"))).toEqual(created);
		// The list is not given a server it did not list: it reloads instead.
		expect(listed(client, "s9")).toBeUndefined();
		expect(client.getQueryState(queryKeys.servers)?.isInvalidated).toBe(true);
	});

	test("after a wake, the card shows the server the API answered with", () => {
		const client = dashboard();
		const waking = { ...stopped, status: "waking" as const };
		rememberServer(client, waking);
		expect(listed(client, "s1")).toEqual(waking);
		expect(client.getQueryData(queryKeys.server("s1"))).toEqual(waking);
		expect(listed(client, "s2")).toEqual(other);
	});
});
