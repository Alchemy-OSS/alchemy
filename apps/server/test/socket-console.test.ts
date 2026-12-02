import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import { accessFor, OWNER_ACCESS } from "@alchemy/shared/permissions";

import { ServerBus } from "../src/realtime/bus";
import { authorizeSocketAction } from "../src/routes/socket-command";
import { buildInitFrame, type InitDeps } from "../src/routes/socket-init";

const SERVER = "s1";

interface Deferred<T> {
	promise: Promise<T>;
	reject: (error: unknown) => void;
	resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
	let resolve: (value: T) => void = () => undefined;
	let reject: (error: unknown) => void = () => undefined;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, reject, resolve };
}

const SCOPE_ALL: ApiKeyScope = {
	ownerKey: false,
	permissions: ["console.read", "console.write"],
	serverIds: "*",
};
const SCOPE_NARROW: ApiKeyScope = {
	ownerKey: false,
	permissions: ["console.read"],
	serverIds: [SERVER],
};

describe("socket action authorization", () => {
	test("the caller check and the access load run at the same time", async () => {
		const check = deferred<boolean>();
		const load = deferred<string>();
		const started: string[] = [];
		const result = authorizeSocketAction(
			{ scope: null },
			() => {
				started.push("check");
				return check.promise;
			},
			() => {
				started.push("load");
				return load.promise;
			}
		);
		expect(started).toEqual(["check", "load"]);
		load.resolve("access");
		check.resolve(true);
		expect(await result).toBe("access");
	});

	test("a revoked caller gets nothing, even when its access loads", async () => {
		expect(
			await authorizeSocketAction(
				{ scope: null },
				() => Promise.resolve(false),
				() => Promise.resolve("access")
			)
		).toBeNull();
		expect(
			await authorizeSocketAction(
				{ scope: null },
				() => Promise.resolve(false),
				() => Promise.reject(new Error("Server not found"))
			)
		).toBeNull();
	});

	test("an access failure of a valid caller is raised", async () => {
		await expect(
			authorizeSocketAction(
				{ scope: null },
				() => Promise.resolve(true),
				() => Promise.reject(new Error("Server not found"))
			)
		).rejects.toThrow("Server not found");
	});

	test("a caller check failure is raised", async () => {
		await expect(
			authorizeSocketAction(
				{ scope: null },
				() => Promise.reject(new Error("database down")),
				() => Promise.resolve("access")
			)
		).rejects.toThrow("database down");
	});

	test("a key narrowed by the check loads access again under the new scope", async () => {
		const caller = { scope: SCOPE_ALL };
		const scopes: (ApiKeyScope | null)[] = [];
		const result = await authorizeSocketAction(
			caller,
			() => {
				caller.scope = SCOPE_NARROW;
				return Promise.resolve(true);
			},
			(scope) => {
				scopes.push(scope);
				return Promise.resolve(scope === SCOPE_NARROW ? "narrow" : "wide");
			}
		);
		expect(scopes).toEqual([SCOPE_ALL, SCOPE_NARROW]);
		expect(result).toBe("narrow");
	});
});

const DOC = { _id: SERVER, name: "fresh" } as unknown as GameServerDoc;
const FALLBACK = { _id: SERVER, name: "stale" } as unknown as GameServerDoc;

function initRig(options: {
	connected: boolean;
	history?: Deferred<{ lines: string[] }>;
}) {
	const bus = new ServerBus();
	const record = deferred<GameServerDoc | null>();
	const calls: string[] = [];
	const marks: string[] = [];
	const marked = deferred<void>();
	const deps: InitDeps = {
		bus,
		hub: {
			call: ((_id: string, method: string) => {
				calls.push(method);
				return options.history?.promise ?? Promise.reject(new Error("offline"));
			}) as unknown as InitDeps["hub"]["call"],
			isConnected: () => options.connected,
		},
		store: {
			findById: () => record.promise,
			fullDto: ((doc: { name: string }) => ({
				name: doc.name,
			})) as unknown as InitDeps["store"]["fullDto"],
		},
	};
	const build = (access = OWNER_ACCESS) =>
		buildInitFrame(deps, SERVER, FALLBACK, access, () => {
			marks.push(bus.consoleTail(SERVER).join(","));
			marked.resolve();
		});
	return { build, bus, calls, marked: marked.promise, marks, record };
}

describe("socket init frame", () => {
	test("the scrollback comes with the first frame, read after the record", async () => {
		const rig = initRig({ connected: true });
		rig.bus.appendConsole(SERVER, ["a", "b"]);
		const frame = rig.build();
		// A line published while the record loads is in the init lines.
		rig.bus.appendConsole(SERVER, ["c"]);
		expect(rig.marks).toEqual([]);
		rig.record.resolve(DOC);
		const init = await frame;
		expect(init.consoleLines).toEqual(["a", "b", "c"]);
		expect(init.server).toEqual({ name: "fresh" } as never);
		expect(rig.calls).toEqual([]);
		expect(rig.marks).toEqual(["a,b,c"]);
	});

	test("without a cached scrollback the agent is asked while the record loads", async () => {
		const history = deferred<{ lines: string[] }>();
		const rig = initRig({ connected: true, history });
		const frame = rig.build();
		expect(rig.calls).toEqual(["console.history"]);
		history.resolve({ lines: ["from agent"] });
		// Marked when the agent answered; the record has not arrived yet.
		await rig.marked;
		expect(rig.marks).toEqual([""]);
		rig.record.resolve(null);
		const init = await frame;
		expect(init.consoleLines).toEqual(["from agent"]);
		expect(init.server).toEqual({ name: "stale" } as never);
	});

	test("an agent that cannot answer falls back to the bus", async () => {
		const rig = initRig({ connected: true });
		const frame = rig.build();
		rig.bus.appendConsole(SERVER, ["late line"]);
		rig.record.resolve(DOC);
		const init = await frame;
		expect(rig.calls).toEqual(["console.history"]);
		expect(init.consoleLines).toEqual(["late line"]);
		expect(rig.marks).toEqual(["late line"]);
	});

	test("a member without console.read gets no lines and no agent call", async () => {
		const rig = initRig({ connected: true });
		const frame = rig.build(accessFor("member", ["files.read"]));
		rig.record.resolve(DOC);
		const init = await frame;
		expect(init.consoleLines).toEqual([]);
		expect(rig.calls).toEqual([]);
	});
});
