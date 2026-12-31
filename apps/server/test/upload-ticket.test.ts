import { describe, expect, test } from "bun:test";

import { openUploadTicket, sealUploadTicket } from "../src/lib/upload-ticket";

const OLD = { value: "an-older-secret-of-32-characters!!", version: 1 };
const NEW = { value: "the-current-secret-of-32-characters", version: 2 };
const TICKET = {
	agentUploadId: "agent-1",
	path: "maps/big.zip",
	serverId: "s1",
	size: 5,
	userId: "u1",
};
const OWNER = { serverId: "s1", userId: "u1" };

describe("upload ids (#295)", () => {
	const id = sealUploadTicket(TICKET, [NEW]);

	test("the person who started the upload can go on with it", () => {
		expect(openUploadTicket(id, OWNER, [NEW])).toEqual(TICKET);
	});

	test("an id from before a change of the secret still works", () => {
		const older = sealUploadTicket(TICKET, [OLD]);
		expect(openUploadTicket(older, OWNER, [NEW, OLD])).toEqual(TICKET);
		expect(openUploadTicket(older, OWNER, [NEW])).toBeNull();
	});

	test("another person, another server or a changed id is refused", () => {
		const open = (value: string, owner = OWNER) =>
			openUploadTicket(value, owner, [NEW]);
		expect(open(id, { ...OWNER, userId: "u2" })).toBeNull();
		expect(open(id, { ...OWNER, serverId: "s2" })).toBeNull();
		const [, mac] = id.split(".");
		const forged = Buffer.from(
			JSON.stringify({ ...TICKET, serverId: "s2" })
		).toString("base64url");
		expect(open(`${forged}.${mac}`, { ...OWNER, serverId: "s2" })).toBeNull();
		for (const value of ["", ".", "fixture-upload", `${id}x`, forged]) {
			expect(open(value)).toBeNull();
		}
	});
});
