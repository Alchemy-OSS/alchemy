import { afterEach, describe, expect, test } from "bun:test";
import { STAFF_ERROR_CODES } from "@alchemy/shared/staff-sign-in";

import { ApiRequestError, request } from "./api-request";
import {
	askToConfirm,
	confirmDetailsOf,
	currentConfirmPrompt,
	subscribeConfirmPrompt,
	withConfirm,
} from "./confirm-identity";

/*
 * An admin's refused request asks once and is sent again; closing the
 * dialog leaves the refusal, and nothing is sent twice without an answer.
 */

const methods = { authenticator: true, passkey: false };
const refusal = {
	code: STAFF_ERROR_CODES.confirmRequired,
	details: { action: null, methods },
	message: "Confirm it's you first",
};
const realFetch = globalThis.fetch;
let stop: (() => void) | null = null;

/** The dialog: answers every question with `confirmed`. */
const answering = (confirmed: boolean): (string | null)[] => {
	const asked: (string | null)[] = [];
	stop = subscribeConfirmPrompt(() => {
		const prompt = currentConfirmPrompt();
		if (prompt) {
			asked.push(prompt.details.action);
			queueMicrotask(() => prompt.settle(confirmed));
		}
	});
	return asked;
};

/** Refuses the first `times` requests, then says yes. */
const refusing = (times: number): string[] => {
	const sent: string[] = [];
	globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
		sent.push(String(init?.method));
		return Promise.resolve(
			sent.length <= times
				? Response.json({ error: refusal }, { status: 403 })
				: Response.json({ ok: true })
		);
	}) as typeof fetch;
	return sent;
};

afterEach(() => {
	stop?.();
	stop = null;
	globalThis.fetch = realFetch;
});

describe("confirm it's you", () => {
	test("a refused change asks once and is sent again", async () => {
		const asked = answering(true);
		const sent = refusing(1);
		expect(await request<{ ok: boolean }>("POST", "/admin/x")).toEqual({
			ok: true,
		});
		expect(sent).toEqual(["POST", "POST"]);
		expect(asked).toEqual([null]);
	});

	test("closing the dialog keeps the refusal and sends nothing", async () => {
		answering(false);
		const sent = refusing(1);
		const error = await request("POST", "/admin/x").catch(
			(reason: unknown) => reason
		);
		expect(error).toBeInstanceOf(ApiRequestError);
		expect((error as ApiRequestError).code).toBe(refusal.code);
		expect(sent).toHaveLength(1);
	});

	test("a second refusal is not asked again", async () => {
		const asked = answering(true);
		const sent = refusing(2);
		await expect(request("POST", "/admin/x")).rejects.toThrow(refusal.message);
		expect(sent).toHaveLength(2);
		expect(asked).toHaveLength(1);
	});

	test("reads never open the dialog", async () => {
		const asked = answering(true);
		refusing(1);
		await expect(request("GET", "/admin/x")).rejects.toThrow(refusal.message);
		expect(asked).toEqual([]);
	});

	test("the same question is shared, another one waits", async () => {
		const asked: (string | null)[] = [];
		stop = subscribeConfirmPrompt(() => {
			const prompt = currentConfirmPrompt();
			if (prompt) {
				asked.push(prompt.details.action);
			}
		});
		const first = askToConfirm({ action: null, methods });
		const same = askToConfirm({ action: null, methods });
		const other = askToConfirm({ action: "staff.reset:1", methods });
		expect(asked).toEqual([null]);
		currentConfirmPrompt()?.settle(true);
		expect(await Promise.all([first, same])).toEqual([true, true]);
		currentConfirmPrompt()?.settle(false);
		expect(await other).toBe(false);
		expect(asked).toEqual([null, "staff.reset:1"]);
	});

	test("without a page to ask on, the answer is no", async () => {
		expect(await askToConfirm({ action: null, methods })).toBe(false);
	});

	test("a Better Auth call is repeated the same way", async () => {
		answering(true);
		let calls = 0;
		const result = await withConfirm(() => {
			calls += 1;
			return Promise.resolve({ error: calls === 1 ? refusal : null });
		});
		expect(result.error).toBeNull();
		expect(calls).toBe(2);
	});

	test("other errors are not questions", () => {
		expect(confirmDetailsOf({ code: "forbidden" })).toBeNull();
		expect(confirmDetailsOf(null)).toBeNull();
		expect(confirmDetailsOf({ code: refusal.code, details: 1 })).toBeNull();
	});
});
