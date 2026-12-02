import { describe, expect, test } from "bun:test";
import { HOST_KEY_MISMATCH_CODE } from "@alchemy/shared/fleet";

import {
	hostKeyMismatchMessage,
	isHostKeyMismatch,
	isSshNotReady,
} from "../src/provisioner/drivers/cli-failure";
import { classifyJobError } from "../src/provisioner/error-class";

describe("v7 L5: host key mismatch in the deploy output", () => {
	test("a mismatch is never SSH-not-ready, and is classified internal", () => {
		const raw =
			"ssh exited with code 255\nHost key verification failed.\nother";
		expect(isHostKeyMismatch(raw)).toBe(true);
		expect(isSshNotReady(raw)).toBe(false);
		expect(isSshNotReady("ssh exited with code 255: Connection refused")).toBe(
			true
		);
		expect(hostKeyMismatchMessage(raw)).toBe(
			`${HOST_KEY_MISMATCH_CODE}: Host key verification failed.`
		);
		const patched = `error: ${HOST_KEY_MISMATCH_CODE}: Host key verification failed. (ssh -p 22 root@1.2.3.4)`;
		expect(
			hostKeyMismatchMessage(`x\n${HOST_KEY_MISMATCH_CODE}: line one`)
		).toBe(`${HOST_KEY_MISMATCH_CODE}: line one`);
		expect(hostKeyMismatchMessage(patched)).toStartWith(
			`${HOST_KEY_MISMATCH_CODE}: `
		);
		expect(
			classifyJobError(`${HOST_KEY_MISMATCH_CODE}: hetzner 500 network`)
		).toBe("internal");
	});
});
