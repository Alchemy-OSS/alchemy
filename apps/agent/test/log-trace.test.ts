import { afterEach, describe, expect, spyOn, test } from "bun:test";

import {
	createLogger,
	runWithOperation,
	setLogIdentity,
	setLogLevel,
} from "../src/log";

function capture(fn: () => void): string {
	const out: string[] = [];
	const spy = spyOn(process.stdout, "write").mockImplementation(
		(chunk: string | Uint8Array) => {
			out.push(String(chunk));
			return true;
		}
	);
	try {
		fn();
	} finally {
		spy.mockRestore();
	}
	return out.join("");
}

describe("agent log trace ids", () => {
	afterEach(() => {
		setLogIdentity({});
		setLogLevel("info");
	});

	test("every line carries node and server id", () => {
		setLogIdentity({ nodeId: "node-1", serverId: "srv-9" });
		const line = capture(() => createLogger("tunnel").info("connected"));
		expect(line).toContain("[tunnel] node=node-1 server=srv-9 connected");
	});

	test("lines inside an operation carry op and request id", () => {
		setLogIdentity({ nodeId: "node-1", serverId: "srv-9" });
		const line = capture(() =>
			runWithOperation({ op: "rpc-4", requestId: "req-abcdef12" }, () =>
				createLogger("rpc").info("start")
			)
		);
		expect(line).toContain(
			"node=node-1 server=srv-9 op=rpc-4 req=req-abcdef12"
		);
	});

	test("the operation does not leak outside its scope", () => {
		runWithOperation({ op: "rpc-4" }, () => undefined);
		const line = capture(() => createLogger("rpc").info("after"));
		expect(line).not.toContain("op=");
	});
});
