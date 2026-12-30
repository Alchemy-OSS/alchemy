import { describe, expect, test } from "bun:test";

import {
	FILE_CHANGED_CODE,
	FILE_EXISTS_CODE,
} from "@alchemy/shared/file-write";

import { fileRevision, writeTextFile } from "../src/services/file-write";
import type { TunnelHub } from "../src/tunnel/hub";
import { RpcError } from "../src/tunnel/rpc";

const PATH = "server.properties";

/** A server with one file (`content`, null when it does not exist). */
function fakeServer(content: string | null) {
	const file = { content };
	const written: unknown[] = [];
	const hub = {
		call: (_id: string, method: string, params: { content?: string }) => {
			if (method === "fs.writeText") {
				written.push(params);
				file.content = params.content ?? "";
				return Promise.resolve({});
			}
			if (file.content === null) {
				return Promise.reject(new RpcError("not_found", "No such file"));
			}
			return Promise.resolve({
				content: file.content,
				size: file.content.length,
			});
		},
	} as unknown as Pick<TunnelHub, "call">;
	return { file, hub, written };
}

const codeOf = (promise: Promise<unknown>) =>
	promise.then(
		() => "ok",
		(error: { code?: string }) => error.code
	);

describe("writeTextFile", () => {
	test("a new file never replaces one that exists", async () => {
		const { file, hub, written } = fakeServer("motd=hi");
		const input = { content: "", createOnly: true, path: PATH };
		expect(await codeOf(writeTextFile(hub, "s1", input))).toBe(
			FILE_EXISTS_CODE
		);
		expect(file.content).toBe("motd=hi");

		const empty = fakeServer(null);
		await writeTextFile(empty.hub, "s1", input);
		expect(empty.written).toEqual([input]);
		expect(written).toEqual([]);
	});

	test("saves on top of the version that was opened, again and again", async () => {
		const { file, hub } = fakeServer("a");
		const first = await writeTextFile(hub, "s1", {
			content: "b",
			expectedRevision: fileRevision("a"),
			path: PATH,
		});
		await writeTextFile(hub, "s1", {
			content: "c",
			expectedRevision: first,
			path: PATH,
		});
		expect(file.content).toBe("c");
	});

	test("refuses when the file was changed or deleted since", async () => {
		for (const now of ["changed by the game", null]) {
			const { file, hub, written } = fakeServer(now);
			// biome-ignore lint/performance/noAwaitInLoops: one case after another.
			const code = await codeOf(
				writeTextFile(hub, "s1", {
					content: "mine",
					expectedRevision: fileRevision("a"),
					path: PATH,
				})
			);
			expect(code).toBe(FILE_CHANGED_CODE);
			expect(file.content).toBe(now);
			expect(written).toEqual([]);
		}
	});

	test("without a check it replaces the file, as older clients expect", async () => {
		const { hub, written } = fakeServer("changed by the game");
		await writeTextFile(hub, "s1", { content: "mine", path: PATH });
		expect(written).toEqual([{ content: "mine", path: PATH }]);
	});

	test("an unreachable server is not taken for a changed file", async () => {
		const hub = {
			call: () => Promise.reject(new RpcError("timeout" as never, "Timed out")),
		} as unknown as Pick<TunnelHub, "call">;
		const input = { content: "x", expectedRevision: "r", path: PATH };
		expect(await codeOf(writeTextFile(hub, "s1", input))).toBe("timeout");
	});
});
